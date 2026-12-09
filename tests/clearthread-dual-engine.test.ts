import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "@relate/relate";
import initWasm, { RelateDb } from "@relate/relate-wasm";
import { isWasmTrap } from "@relate/relate-wasm/trap.js";
import { describe, expect, it } from "vitest";
import { buildBomGraphBatch, parseBomCsv } from "../src/domain/bom.js";
import {
  confirmCandidateMatch,
  createNodeRunner,
  createWasmRunner,
  evaluateAllPos,
  formatEffectiveStake,
  groupExposurePaths,
  loadBomBatch,
  rejectCandidateMatch,
  resetCandidateMatch,
  runWhatIfSupplierSwap,
  screenSingleSupplier,
  type CypherRunner,
} from "../src/domain/engine.js";
import { findCandidateEntities } from "../src/domain/matching.js";
import { CBP_XPCC_WRO_URL } from "../src/domain/queries.js";
import { seedWasmDb } from "../src/domain/seed-loader.js";
import type { SeedPayload } from "../src/domain/types.js";
import { assertSafeVaultDir, exportInvestigationVault } from "../src/domain/vault-export.js";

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

const JINAN_CHUANGJIN_ID = "NK-2SNXYZD85AWv2cZMoyTRhW";
const XPCC_ID = "NK-e6SjbjjwYFKG7edsDJucn4";
const JUNGGAR_COTTON_ID = "NK-fhHBFoAPMcUYgUiPQFua66";

function assertBatchScenarios(
  runner: CypherRunner,
  seed: SeedPayload,
  batchCsv: string
): void {
  const rows = parseBomCsv(batchCsv);
  const initialBatch = buildBomGraphBatch(rows, seed.entities);
  loadBomBatch(runner, initialBatch);

  const beforeConfirm = evaluateAllPos(runner);
  expect(beforeConfirm).toHaveLength(3);

  const po1Before = beforeConfirm.find((p) => p.po_id === "PO-CT-2041")!;
  const po2 = beforeConfirm.find((p) => p.po_id === "PO-CT-2042")!;
  const po3 = beforeConfirm.find((p) => p.po_id === "PO-CT-2043")!;

  // Never auto-accuses before user confirmation
  expect(po1Before.check_a_verdict).toBe("NEEDS_REVIEW");
  expect(po1Before.unconfirmed_candidates).toHaveLength(1);
  expect(po1Before.unconfirmed_candidates[0].entity_id).toBe(JINAN_CHUANGJIN_ID);
  expect(po1Before.unconfirmed_candidates[0].score).toBeGreaterThanOrEqual(0.9);
  expect(po1Before.check_b_status).toBe("RECONCILED");

  // Scenario B: 41,200 kg carded yarn / 0.85 = 48,470.59 kg vs 28,000 kg -> 20,470.59 kg gap
  expect(po2.check_a_verdict).toBe("CLEAR");
  expect(po2.check_b_status).toBe("EVIDENCE_GAP");
  expect(po2.total_required_input_kg).toBeCloseTo(48470.59, 1);
  expect(po2.total_declared_input_kg).toBeCloseTo(28000, 1);
  expect(po2.total_unexplained_kg).toBeCloseTo(20470.59, 1);

  // Scenario C: 1,560 kg combed yarn / 0.78 = 2,000 kg vs 2,050 kg -> RECONCILED & CLEAR
  expect(po3.check_a_verdict).toBe("CLEAR");
  expect(po3.check_b_status).toBe("RECONCILED");
  expect(po3.total_required_input_kg).toBeCloseTo(2000, 1);
  expect(po3.total_unexplained_kg).toBe(0);

  // Rejecting a candidate moves PO to CLEAR while preserving undoable rejected_candidates;
  // resetting restores NEEDS_REVIEW without reloading the BOM
  rejectCandidateMatch(runner, "SUP-JINAN", JINAN_CHUANGJIN_ID);
  const afterReject = evaluateAllPos(runner).find((p) => p.po_id === "PO-CT-2041")!;
  expect(afterReject.check_a_verdict).toBe("CLEAR");
  expect(afterReject.unconfirmed_candidates).toHaveLength(0);
  expect(afterReject.rejected_candidates).toHaveLength(1);
  expect(afterReject.rejected_candidates[0].entity_id).toBe(JINAN_CHUANGJIN_ID);

  resetCandidateMatch(runner, "SUP-JINAN", JINAN_CHUANGJIN_ID);
  const afterReset = evaluateAllPos(runner).find((p) => p.po_id === "PO-CT-2041")!;
  expect(afterReset.check_a_verdict).toBe("NEEDS_REVIEW");
  expect(afterReset.unconfirmed_candidates).toHaveLength(1);
  expect(afterReset.rejected_candidates).toHaveLength(0);

  // Confirm SUP-JINAN match -> Check A traces 5 equity hops + 1 bridge -> XPCC (~26.01%)
  confirmCandidateMatch(runner, "SUP-JINAN", JINAN_CHUANGJIN_ID);
  const afterConfirm = evaluateAllPos(runner);
  const po1After = afterConfirm.find((p) => p.po_id === "PO-CT-2041")!;

  expect(po1After.check_a_verdict).toBe("XPCC_OWNERSHIP_EXPOSURE");
  expect(po1After.unconfirmed_candidates).toHaveLength(0);
  expect(po1After.exposure_paths).toHaveLength(2); // DHS UFLPA + CBP WRO
  const groupedJinan = groupExposurePaths(po1After.exposure_paths);
  expect(groupedJinan).toHaveLength(1);
  expect(groupedJinan[0].listNames).toEqual(["DHS UFLPA", "CBP WRO"]);

  for (const pathMatch of po1After.exposure_paths) {
    expect(pathMatch.listed_entity_id).toBe(XPCC_ID);
    expect(pathMatch.equity_hops).toBe(5);
    expect(pathMatch.organ_bridges).toBe(1);
    expect(pathMatch.total_hops).toBe(6);
    expect(pathMatch.effective_stake).toBeCloseTo(0.2601, 4);
    expect(pathMatch.undisclosed_hops).toBe(0);
    expect(
      formatEffectiveStake(pathMatch.effective_stake, pathMatch.undisclosed_hops)
    ).toBe("26.01%");
    // Full private BOM prefix traversal (PO -> Style -> Component -> Yarn Lot -> Lint Lot -> Supplier)
    expect(pathMatch.bom_hops).toHaveLength(5);
    expect(pathMatch.bom_hops?.[0].from.label).toBe("PurchaseOrder");
    expect(pathMatch.bom_hops?.[4].to.label).toBe("Supplier");
    expect(pathMatch.hops).toHaveLength(6);
    expect(pathMatch.hops[5].edge.derived).toBe(true);
    expect(pathMatch.hops[5].edge.source_url).toContain("opensanctions.org/entities/NK-");
    expect(pathMatch.hops[5].edge.scope_url).toBe(CBP_XPCC_WRO_URL);
    // CBP's CSV links the XPCC WRO row to a Sept 2020 release that never names XPCC.
    expect(pathMatch.source_url).toBe(
      pathMatch.list_id === "CBP_WRO" ? CBP_XPCC_WRO_URL : "https://www.dhs.gov/uflpa-entity-list"
    );
  }

  // Configurable carded yield override (0.90) adjusts Check B deterministically
  const adjusted = evaluateAllPos(runner, { carded: 0.9, combed: 0.78, knitting: 0.94 });
  const po2Adj = adjusted.find((p) => p.po_id === "PO-CT-2042")!;
  expect(po2Adj.total_required_input_kg).toBeCloseTo(45777.78, 1);
  expect(po2Adj.total_unexplained_kg).toBeCloseTo(17777.78, 1);

  // What-If supplier swap resolves exposure and restores cleanly
  const diff = runWhatIfSupplierSwap(runner, {
    poId: "PO-CT-2041",
    lotId: "LOT-LINT-A1",
    replacementSupplierName: "Fictional Madurai Clean Ginners (Demo)",
  });
  expect(diff.before.check_a_verdict).toBe("XPCC_OWNERSHIP_EXPOSURE");
  expect(diff.after.check_a_verdict).toBe("CLEAR");
  expect(diff.rolled_back).toBe(true);

  const postSwap = evaluateAllPos(runner).find((p) => p.po_id === "PO-CT-2041")!;
  expect(postSwap.check_a_verdict).toBe("XPCC_OWNERSHIP_EXPOSURE");
}

function findRelateCli(): string | null {
  const defaultBin = path.join(os.homedir(), ".local", "bin", "relate");
  if (fs.existsSync(defaultBin)) return defaultBin;
  try {
    execFileSync("relate", ["--version"], { stdio: "ignore" });
    return "relate";
  } catch {
    return null;
  }
}

describe("ClearThread Dual-Engine P0 + P1 Suite", () => {
  it("scores cross-script pinyin+trigram supplier matches accurately without false positives", () => {
    const seed = JSON.parse(fs.readFileSync(SEED_PATH, "utf8")) as SeedPayload;

    const jinanHits = findCandidateEntities("Jinan Chuangjin Cotton Co", seed.entities);
    expect(jinanHits[0].entity.id).toBe(JINAN_CHUANGJIN_ID);
    expect(jinanHits[0].method).toBe("pinyin+trigram");
    expect(jinanHits[0].score).toBeGreaterThanOrEqual(0.9);

    const junggarHits = findCandidateEntities(
      "Xinjiang Junggar Cotton and Linen Co",
      seed.entities
    );
    expect(junggarHits[0].entity.id).toBe(JUNGGAR_COTTON_ID);
    expect(junggarHits[0].method).toBe("exact");
    expect(junggarHits[0].score).toBe(1);

    for (const cleanName of [
      "Fictional Lanka Spinners (Demo)",
      "Fictional Kelani Yarn Mill (Demo)",
      "Fictional West-Coast Ginners (Demo)",
      "Fictional Hill-Country Combed Mill (Demo)",
      "Fictional South-India Cotton Ginners (Demo)",
      "Fictional Madurai Clean Ginners (Demo)",
    ]) {
      expect(findCandidateEntities(cleanName, seed.entities)).toHaveLength(0);
    }
  });

  it("refuses to export a vault into a folder it would wrongly delete", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearthread-vault-guard-"));
    try {
      const other = path.join(tmpDir, "notes");
      fs.mkdirSync(other);
      fs.writeFileSync(path.join(other, "keep.txt"), "user file");
      expect(() => assertSafeVaultDir(other)).toThrow(/not empty/);
      expect(() => assertSafeVaultDir(process.cwd())).toThrow(/Refusing/);
      expect(() => assertSafeVaultDir(path.dirname(process.cwd()))).toThrow(/Refusing/);
      expect(() => assertSafeVaultDir(os.homedir())).toThrow(/Refusing/);
      // Other spellings of the current folder: letter case (case-insensitive macOS volumes only).
      const upper = process.cwd().toUpperCase();
      if (upper !== process.cwd() && fs.existsSync(upper)) {
        expect(() => assertSafeVaultDir(upper)).toThrow(/Refusing/);
      }
      const linkToCwd = path.join(tmpDir, "link-to-cwd");
      fs.symlinkSync(process.cwd(), linkToCwd);
      expect(() => assertSafeVaultDir(linkToCwd)).toThrow(/Refusing/);
      expect(() => assertSafeVaultDir(path.join(tmpDir, "new-vault"))).not.toThrow();
      const earlier = path.join(tmpDir, "old-vault");
      fs.mkdirSync(earlier);
      fs.writeFileSync(path.join(earlier, "README.md"), '---\ncase_tool: "ClearThread"\n---\n');
      expect(() => assertSafeVaultDir(earlier)).not.toThrow();
      // relate drops the quotes when it writes to a vault; that is still an earlier vault.
      const rewritten = path.join(tmpDir, "rewritten-vault");
      fs.mkdirSync(rewritten);
      fs.writeFileSync(path.join(rewritten, "README.md"), "---\ncase_tool: ClearThread\n---\n");
      expect(() => assertSafeVaultDir(rewritten)).not.toThrow();
      const finderOnly = path.join(tmpDir, "finder-only");
      fs.mkdirSync(finderOnly);
      fs.writeFileSync(path.join(finderOnly, ".DS_Store"), "");
      expect(() => assertSafeVaultDir(finderOnly)).not.toThrow();
      expect(fs.readFileSync(path.join(other, "keep.txt"), "utf8")).toBe("user file");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("evaluates all scenarios, Check A, Check B, and P1 What-If + Vault Export in Node @relate/relate (.rl)", () => {
    const seed = JSON.parse(fs.readFileSync(SEED_PATH, "utf8")) as SeedPayload;
    const batchCsv = fs.readFileSync(BATCH_CSV_PATH, "utf8");
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearthread-suite-node-"));
    const tmpRl = path.join(tmpDir, "test.rl");
    const vaultDir = path.join(tmpDir, "vault");
    fs.copyFileSync(RL_PATH, tmpRl);

    try {
      const db = Database.open(tmpRl);
      const conn = db.connect();
      const runner = createNodeRunner(conn);

      assertBatchScenarios(runner, seed, batchCsv);

      // Direct LISTED verdict tier check (0 equity hops)
      const listedCsv = [
        "shipment_id,dest_market,po_id,brand,qty_pcs,style_id,component_id,component_kind,lot_id,stage,process_type,feeds_lot_id,kg_out,kg_supplied,origin_claim,supplier_id,supplier_name,supplier_country",
        "SHIP-LK-9,US,PO-LISTED-01,TestBrand,1000,ST-9,CP-9,cotton,LOT-9,lint,ginning,,500,500,Xinjiang,SUP-JUNGGAR,Xinjiang Junggar Cotton and Linen Co,cn",
      ].join("\n");
      const listedBatch = buildBomGraphBatch(parseBomCsv(listedCsv), seed.entities, {
        confirmAll: true,
      });
      loadBomBatch(runner, listedBatch);
      const listedReport = evaluateAllPos(runner)[0];
      expect(listedReport.check_a_verdict).toBe("LISTED");
      expect(listedReport.exposure_paths[0].total_hops).toBe(0);

      // P1 Relate Markdown Vault export (structured <Label>/<key>.md + queryable by `relate` CLI)
      loadBomBatch(
        runner,
        buildBomGraphBatch(parseBomCsv(batchCsv), seed.entities, { confirmAll: true })
      );
      const reports = evaluateAllPos(runner);
      const vault = exportInvestigationVault(vaultDir, reports, seed.meta);
      expect(vault.filesWritten).toContain("README.md");
      expect(vault.filesWritten).toContain("PurchaseOrder/PO-CT-2041.md");
      expect(vault.filesWritten).toContain("LegalEntity/NK-2SNXYZD85AWv2cZMoyTRhW.md");
      expect(
        fs.readFileSync(path.join(vaultDir, "PurchaseOrder", "PO-CT-2041.md"), "utf8")
      ).toContain("XPCC_OWNERSHIP_EXPOSURE");

      // Verify `relate` CLI opens the exported Markdown Vault cleanly and traverses relationships
      const relateBin = findRelateCli();
      if (!relateBin) {
        console.warn(
          "[vault check] relate CLI not found in ~/.local/bin or on PATH; skipped the CLI query of the exported vault."
        );
      } else {
        const rawOut = execFileSync(
          relateBin,
          [
            "--json",
            "--snapshot-format",
            "markdown",
            "--markdown-body-properties",
            "body",
            "-d",
            vaultDir,
            "MATCH (po:PurchaseOrder {name: 'PO-CT-2041'})-[:HAS_SUPPLIER]->(s:Supplier {name: 'SUP-JINAN'})-[:CONFIRMED_MATCH]->(e:LegalEntity) RETURN po.check_a_verdict AS verdict, e.display_name AS zh_name",
          ],
          { encoding: "utf8" }
        );
        const parsedVault = JSON.parse(rawOut) as {
          data: Array<{ verdict: string; zh_name: string }>;
        };
        expect(parsedVault.data.length).toBeGreaterThanOrEqual(1);
        expect(parsedVault.data[0].verdict).toBe("XPCC_OWNERSHIP_EXPOSURE");
        expect(parsedVault.data[0].zh_name).toBe("济南创锦棉业有限公司");
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("evaluates identical Check A, Check B, and What-If queries in @relate/relate-wasm (:memory:)", async () => {
    const seed = JSON.parse(fs.readFileSync(SEED_PATH, "utf8")) as SeedPayload;
    const batchCsv = fs.readFileSync(BATCH_CSV_PATH, "utf8");
    const wasmBytes = fs.readFileSync(WASM_PATH);
    await initWasm({ module_or_path: wasmBytes });

    const wdb = new RelateDb();
    try {
      const seedMs = seedWasmDb(wdb, seed);
      expect(seedMs).toBeLessThan(1000);
      const runner = createWasmRunner(wdb);
      assertBatchScenarios(runner, seed, batchCsv);
    } finally {
      wdb.free();
    }
  });

  it("formats undisclosed equity hops as upper bounds (<=) and deduplicates parallel paths in Quick Supplier Screen", async () => {
    const seed = JSON.parse(fs.readFileSync(SEED_PATH, "utf8")) as SeedPayload;
    const wasmBytes = fs.readFileSync(WASM_PATH);
    await initWasm({ module_or_path: wasmBytes });

    const wdb = new RelateDb();
    try {
      seedWasmDb(wdb, seed);
      const runner = createWasmRunner(wdb);

      // 1. Aksu Yongheng: 2 distinct paths x 2 lists = 4 raw rows -> 2 grouped routes, 1 undisclosed hop -> <= 51.26%
      const aksu = screenSingleSupplier(runner, seed.entities, "Aksu Yongheng Cotton Industry");
      expect(aksu.candidates.length).toBeGreaterThanOrEqual(1);
      const topAksu = aksu.candidates[0];
      expect(topAksu.verdict).toBe("XPCC_OWNERSHIP_EXPOSURE");
      expect(topAksu.exposure_paths).toHaveLength(4);
      const groupedAksu = groupExposurePaths(topAksu.exposure_paths);
      expect(groupedAksu).toHaveLength(2);
      expect(groupedAksu[0].primary.has_unknown_pct).toBe(true);
      expect(groupedAksu[0].primary.undisclosed_hops).toBe(1);
      expect(
        formatEffectiveStake(
          groupedAksu[0].primary.effective_stake,
          groupedAksu[0].primary.undisclosed_hops
        )
      ).toBe("≤ 51.26% (1 hop undisclosed %)");

      // 2. Hangzhou Tianhe Cotton (Zhejiang, outside Xinjiang): 5 equity hops + 1 bridge -> 26.00%
      const hangzhou = screenSingleSupplier(runner, seed.entities, "Hangzhou Tianhe Cotton");
      expect(hangzhou.candidates[0].entity_name).toBe("杭州天河棉花销售有限公司");
      expect(hangzhou.candidates[0].verdict).toBe("XPCC_OWNERSHIP_EXPOSURE");
      expect(hangzhou.candidates[0].exposure_paths[0].equity_hops).toBe(5);
      expect(hangzhou.candidates[0].exposure_paths[0].undisclosed_hops).toBe(0);

      // 3. Direct UFLPA listed entity
      const direct = screenSingleSupplier(
        runner,
        seed.entities,
        "Huyanghe Huafu Hongsheng Cotton"
      );
      expect(direct.candidates[0].verdict).toBe("LISTED");
      expect(direct.candidates[0].exposure_paths[0].total_hops).toBe(0);
    } finally {
      wdb.free();
    }
  });

  it("classifies WASM traps separately from ordinary Cypher errors via isWasmTrap", () => {
    expect(isWasmTrap(new WebAssembly.RuntimeError("unreachable"))).toBe(true);
    expect(isWasmTrap(new Error("memory access out of bounds"))).toBe(true);
    expect(isWasmTrap(new Error("syntax error: unexpected token"))).toBe(false);
  });
});
