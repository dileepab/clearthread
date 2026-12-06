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
  loadBomBatch,
  runWhatIfSupplierSwap,
  type CypherRunner,
} from "../src/domain/engine.js";
import { findCandidateEntities } from "../src/domain/matching.js";
import { seedWasmDb } from "../src/domain/seed-loader.js";
import type { SeedPayload } from "../src/domain/types.js";
import { exportInvestigationVault } from "../src/domain/vault-export.js";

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

  // Confirm SUP-JINAN match -> Check A traces 5 equity hops + 1 bridge -> XPCC (~26.01%)
  confirmCandidateMatch(runner, "SUP-JINAN", JINAN_CHUANGJIN_ID);
  const afterConfirm = evaluateAllPos(runner);
  const po1After = afterConfirm.find((p) => p.po_id === "PO-CT-2041")!;

  expect(po1After.check_a_verdict).toBe("XPCC_OWNERSHIP_EXPOSURE");
  expect(po1After.unconfirmed_candidates).toHaveLength(0);
  expect(po1After.exposure_paths).toHaveLength(2); // DHS UFLPA + CBP WRO
  for (const pathMatch of po1After.exposure_paths) {
    expect(pathMatch.listed_entity_id).toBe(XPCC_ID);
    expect(pathMatch.equity_hops).toBe(5);
    expect(pathMatch.organ_bridges).toBe(1);
    expect(pathMatch.total_hops).toBe(6);
    expect(pathMatch.effective_stake).toBeCloseTo(0.2601, 4);
    expect(pathMatch.hops).toHaveLength(6);
    expect(pathMatch.hops[5].edge.derived).toBe(true);
  }

  // Configurable carded yield override (0.90) adjusts Check B deterministically
  const adjusted = evaluateAllPos(runner, { carded: 0.9, combed: 0.78, knitting: 0.94 });
  const po2Adj = adjusted.find((p) => p.po_id === "PO-CT-2042")!;
  expect(po2Adj.total_required_input_kg).toBeCloseTo(45777.78, 1);
  expect(po2Adj.total_unexplained_kg).toBeCloseTo(17777.78, 1);

  // P1 What-If supplier swap resolves exposure and restores cleanly
  const diff = runWhatIfSupplierSwap(runner, {
    poId: "PO-CT-2041",
    lotId: "LOT-LINT-A1",
    replacementSupplierName: "Madurai Clean Cotton Ginners",
  });
  expect(diff.before.check_a_verdict).toBe("XPCC_OWNERSHIP_EXPOSURE");
  expect(diff.after.check_a_verdict).toBe("CLEAR");
  expect(diff.rolled_back).toBe(true);

  const postSwap = evaluateAllPos(runner).find((p) => p.po_id === "PO-CT-2041")!;
  expect(postSwap.check_a_verdict).toBe("XPCC_OWNERSHIP_EXPOSURE");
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
      "Colombo Spinners (Pvt) Ltd",
      "Kelaniya Yarn Mills (Pvt) Ltd",
      "Sabarmati Cotton Ginners Pvt Ltd",
      "Kandy Combed Textiles (Pvt) Ltd",
      "Coimbatore Ginning Exports Pvt Ltd",
    ]) {
      expect(findCandidateEntities(cleanName, seed.entities)).toHaveLength(0);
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
      const relateBin = path.join(os.homedir(), ".local", "bin", "relate");
      if (fs.existsSync(relateBin)) {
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

  it("classifies WASM traps separately from ordinary Cypher errors via isWasmTrap", () => {
    expect(isWasmTrap(new WebAssembly.RuntimeError("unreachable"))).toBe(true);
    expect(isWasmTrap(new Error("memory access out of bounds"))).toBe(true);
    expect(isWasmTrap(new Error("syntax error: unexpected token"))).toBe(false);
  });
});
