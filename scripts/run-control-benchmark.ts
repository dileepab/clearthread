import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "@relate/relate";
import initWasm, { RelateDb } from "@relate/relate-wasm";
import {
  runControlBenchmark,
  type ControlBenchmarkSummary,
} from "../src/domain/control-benchmark.js";
import { createNodeRunner, createWasmRunner } from "../src/domain/engine.js";
import { seedWasmDb } from "../src/domain/seed-loader.js";
import type { SeedPayload } from "../src/domain/types.js";

const ROOT = process.cwd();
const RL_PATH = path.join(ROOT, "store", "clearthread.rl");
const SEED_PATH = path.join(ROOT, "web", "public", "seed.json");
const BATCH_CSV_PATH = path.join(ROOT, "data", "sample-boms", "po-batch.csv");
const WASM_PATH = path.join(
  ROOT,
  "node_modules",
  "@relate",
  "relate-wasm",
  "relate_bg.wasm"
);
const RESULTS_PATH = path.join(ROOT, "controls", "RESULTS.md");

function renderMarkdown(
  nodeRes: ControlBenchmarkSummary,
  wasmRes: ControlBenchmarkSummary,
  seed: SeedPayload
): string {
  const parityCount = nodeRes.cases.filter(
    (c, i) => c.passed && wasmRes.cases[i]?.passed && c.actual === wasmRes.cases[i]?.actual
  ).length;

  const rows = nodeRes.cases.map((nc, i) => {
    const wc = wasmRes.cases[i];
    const status = nc.passed && wc.passed ? "PASS" : "FAIL";
    const parity = nc.actual === wc.actual ? "Exact" : "Diff";
    return `| \`${nc.id}\` | ${nc.category} | ${nc.input} | \`${nc.expected}\` | \`${nc.actual}\` | ${nc.elapsedMs} ms / ${wc.elapsedMs} ms | **${status}** (${parity}) |`;
  });

  return [
    "# ClearThread — 12-Case Control Benchmark",
    "",
    "Regression check of 12 hand-written control cases (including the demo cases), run on **both** embedded Relate engines (`@relate/relate@1.5.0` single-file `.rl` and `@relate/relate-wasm@1.5.0` `:memory:`) over the committed public risk snapshots. It is not an independent or pre-registered benchmark.",
    "",
    `- **Dataset Snapshot:** \`${seed.meta.entity_count.toLocaleString()}\` LegalEntities · \`${seed.meta.ownership_edge_count.toLocaleString()}\` \`:OWNED_BY\` edges · \`${seed.meta.organ_bridge_count}\` \`:SUBORDINATE_ORGAN_OF\` bridges · \`${seed.meta.listed_edge_count}\` \`:LISTED_ON\` citations (\`DHS UFLPA ${seed.meta.uflpa_fetched_at}\`, \`CBP WRO ${seed.meta.wro_fetched_at}\`, \`OpenSanctions C4ADS ${seed.meta.c4ads_version}\`)`,
    `- **Reproduce Command:** \`npm run benchmark:controls\` (and \`npm test\`)`,
    "- **Cases:** 12 hand-written cases (9 that must be flagged, 3 that must stay clear), written alongside the build and including the demo cases, so precision and recall here describe this fixed set only.",
    "",
    "## Summary Metrics",
    "",
    "| Engine | Score | Precision | Recall | False Positives | False Negatives | Dual-Engine Parity | Total Runtime |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    `| **Node \`@relate/relate\` (\`.rl\`)** | **${nodeRes.passed}/${nodeRes.total}** | **${nodeRes.precisionPct}%** | **${nodeRes.recallPct}%** | ${nodeRes.falsePositives} | ${nodeRes.falseNegatives} | ${parityCount}/${nodeRes.total} exact | ${nodeRes.totalMs} ms |`,
    `| **Browser \`@relate/relate-wasm\` (\`:memory:\`)** | **${wasmRes.passed}/${wasmRes.total}** | **${wasmRes.precisionPct}%** | **${wasmRes.recallPct}%** | ${wasmRes.falsePositives} | ${wasmRes.falseNegatives} | ${parityCount}/${wasmRes.total} exact | ${wasmRes.totalMs} ms |`,
    "",
    "## Case-by-Case Results",
    "",
    "| ID | Category | Test Input | Expected Outcome | Observed Outcome | Node / WASM Time | Status |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
    "",
    "## Notes",
    "",
    "- **CTRL-08** executes real `begin() / rollback()` in Node `@relate/relate` and deterministic ephemeral edge restore in `@relate/relate-wasm`, verifying identical before/after verdicts and clean graph restoration (`rolled_back=true`).",
    "- **CTRL-09 & CTRL-10** check two hand-picked non-Xinjiang names with shared textile words (`Cotton`, `Ginners`, `Spinning Mills`) that must not be flagged. This is no general false-positive guarantee: generic names such as `<Place> Cotton Industry Co` can still surface Xinjiang candidates, which is why a person confirms every match.",
    "- **CTRL-06** verifies that undisclosed corporate equity edges are never silently assumed to be exact 100% stakes — ClearThread reports a mathematical upper bound (`≤ 51.26% (1 hop undisclosed %)`) and deduplicates parallel routes.",
    "",
  ].join("\n");
}

async function main(): Promise<void> {
  const seed = JSON.parse(fs.readFileSync(SEED_PATH, "utf8")) as SeedPayload;
  const batchCsv = fs.readFileSync(BATCH_CSV_PATH, "utf8");

  // 1. Run against a temporary copy of store/clearthread.rl in Node @relate/relate
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearthread-ctrl-"));
  const tmpRl = path.join(tmpDir, "clearthread.rl");
  fs.copyFileSync(RL_PATH, tmpRl);

  let nodeRes: ControlBenchmarkSummary;
  try {
    const db = Database.open(tmpRl);
    const conn = db.connect();
    nodeRes = runControlBenchmark(createNodeRunner(conn), seed, batchCsv);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 2. Run against :memory: @relate/relate-wasm
  const wasmBytes = fs.readFileSync(WASM_PATH);
  await initWasm({ module_or_path: wasmBytes });
  const wdb = new RelateDb();
  let wasmRes: ControlBenchmarkSummary;
  try {
    seedWasmDb(wdb, seed);
    wasmRes = runControlBenchmark(createWasmRunner(wdb), seed, batchCsv);
  } finally {
    wdb.free();
  }

  fs.mkdirSync(path.dirname(RESULTS_PATH), { recursive: true });
  fs.writeFileSync(RESULTS_PATH, renderMarkdown(nodeRes, wasmRes, seed), "utf8");

  console.log(
    `[Control Benchmark] Node: ${nodeRes.passed}/${nodeRes.total} (${nodeRes.totalMs} ms) | WASM: ${wasmRes.passed}/${wasmRes.total} (${wasmRes.totalMs} ms) -> wrote controls/RESULTS.md`
  );

  if (nodeRes.failed > 0 || wasmRes.failed > 0) {
    process.exitCode = 1;
  }
}

await main();
