import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "@relate/relate";
import initWasm, { RelateDb } from "@relate/relate-wasm";
import { describe, expect, it } from "vitest";
import { runControlBenchmark } from "../src/domain/control-benchmark.js";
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

describe("ClearThread 12-Case Pre-Registered Control Benchmark", () => {
  it("achieves 12/12 pass (100% precision, 100% recall, 0 FP) with exact Node .rl vs WASM :memory: parity", async () => {
    const seed = JSON.parse(fs.readFileSync(SEED_PATH, "utf8")) as SeedPayload;
    const batchCsv = fs.readFileSync(BATCH_CSV_PATH, "utf8");

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearthread-ctrl-test-"));
    const tmpRl = path.join(tmpDir, "clearthread.rl");
    fs.copyFileSync(RL_PATH, tmpRl);

    let nodeSummary;
    try {
      const db = Database.open(tmpRl);
      const conn = db.connect();
      nodeSummary = runControlBenchmark(createNodeRunner(conn), seed, batchCsv);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    const wasmBytes = fs.readFileSync(WASM_PATH);
    await initWasm({ module_or_path: wasmBytes });
    const wdb = new RelateDb();
    let wasmSummary;
    try {
      seedWasmDb(wdb, seed);
      wasmSummary = runControlBenchmark(createWasmRunner(wdb), seed, batchCsv);
    } finally {
      wdb.free();
    }

    expect(nodeSummary.total).toBe(12);
    expect(nodeSummary.passed).toBe(12);
    expect(nodeSummary.falsePositives).toBe(0);
    expect(nodeSummary.falseNegatives).toBe(0);
    expect(nodeSummary.precisionPct).toBe(100);
    expect(nodeSummary.recallPct).toBe(100);

    expect(wasmSummary.total).toBe(12);
    expect(wasmSummary.passed).toBe(12);
    expect(wasmSummary.falsePositives).toBe(0);
    expect(wasmSummary.falseNegatives).toBe(0);

    for (let i = 0; i < nodeSummary.cases.length; i++) {
      expect(wasmSummary.cases[i].actual).toBe(nodeSummary.cases[i].actual);
    }
  });
});
