import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "@relate/relate";
import initWasm, { RelateDb } from "@relate/relate-wasm";
import { describe, expect, it } from "vitest";
import {
  CHECK_A_EXPOSURE_CYPHER,
  CHECK_B_RECONCILE_CYPHER,
  TRACE_ENTITY_EXPOSURE_CYPHER,
  XPCC_ENTITY_ID,
  XPCC_NAME_PREFIX,
} from "../src/domain/queries.js";
import { seedNodeConnection, seedWasmDb } from "../src/domain/seed-loader.js";
import type { SeedPayload } from "../src/domain/types.js";

const ROOT = process.cwd();
const RL_PATH = path.join(ROOT, "store", "clearthread.rl");
const SEED_PATH = path.join(ROOT, "web", "public", "seed.json");
const SHA_PATH = path.join(ROOT, "web", "public", "seed.sha256");
const SOURCES_META_PATH = path.join(ROOT, "data", "raw", "sources.meta.json");
const WASM_PATH = path.join(
  ROOT,
  "node_modules",
  "@relate",
  "relate-wasm",
  "relate_bg.wasm"
);

const JINAN_CHUANGJIN_ID = "NK-2SNXYZD85AWv2cZMoyTRhW";
const JINCHUAN_GROUP_ID = "NK-U48sXeLrVwdcJPRhoEEqhe";

const SYNTHETIC_BOM_OVERLAY_CYPHER = `
  CREATE (ship:Shipment {id: 'SHIP-LK-001', dest_market: 'US', synthetic: true})
  CREATE (po:PurchaseOrder {id: 'PO-CT-2041', brand: 'DemoBrand', qty_pcs: 2400, synthetic: true})
  CREATE (st:Style {id: 'STYLE-TEE-01', synthetic: true})
  CREATE (comp:Component {id: 'COMP-BODY', kind: 'jersey_cotton', synthetic: true})
  CREATE (yarn:Lot {id: 'LOT-YARN-01', stage: 'yarn', origin_claim: 'Non-Xinjiang', synthetic: true})
  CREATE (lint:Lot {id: 'LOT-LINT-01', stage: 'lint', origin_claim: 'Shandong', synthetic: true})
  CREATE (supConfirm:Supplier {id: 'SUP-JINAN', raw_name: 'Jinan Chuangjin Cotton Co', country: 'cn', synthetic: true})
  CREATE (supUnconfirmed:Supplier {id: 'SUP-UNCONFIRMED', raw_name: 'Unconfirmed Lint Trader', country: 'cn', synthetic: true})
  CREATE (ship)-[:CONTAINS]->(po)
  CREATE (po)-[:FOR_STYLE]->(st)
  CREATE (st)-[:USES {kg_per_pc: 0.25}]->(comp)
  CREATE (comp)-[:SOURCED_FROM {kg: 600}]->(yarn)
  CREATE (yarn)-[:MADE_FROM {kg: 705}]->(lint)
  CREATE (lint)-[:PRODUCED_BY]->(supConfirm)
  CREATE (lint)-[:PRODUCED_BY]->(supUnconfirmed)
  WITH supConfirm, supUnconfirmed
  MATCH (target:LegalEntity {id: $entityId})
  CREATE (supConfirm)-[:CANDIDATE_MATCH {score: 0.96, method: 'pinyin+trigram', confirmed: true}]->(target)
  CREATE (supUnconfirmed)-[:CANDIDATE_MATCH {score: 0.72, method: 'trigram', confirmed: false}]->(target)
`;

describe("ClearThread Day-0 Technical Spike (Node .rl + WASM :memory:)", () => {
  it("verifies committed store/clearthread.rl integrity, 22 XPCC bridges, pinyin aliases, and <1s QPP trace", () => {
    expect(fs.existsSync(RL_PATH)).toBe(true);
    const db = Database.open(RL_PATH, { readOnly: true });
    const conn = db.connect();

    const sourcesMeta = JSON.parse(fs.readFileSync(SOURCES_META_PATH, "utf8")) as {
      c4ads_xinjiang: { version: string };
    };
    const meta = conn.query("MATCH (m:DatasetMeta {id: 'clearthread-meta'}) RETURN m").single()
      .m as { properties: Record<string, unknown> };
    expect(meta.properties.c4ads_version).toBe(sourcesMeta.c4ads_xinjiang.version);
    expect(meta.properties.organ_bridge_count).toBe(22);

    // Ensure official DHS/CBP parsing did not leave malformed trailing parens or false Jinchuan merge
    const officialMalforms = conn.query(
      `MATCH (e:LegalEntity)
       WHERE (e.id STARTS WITH 'dhs-uflpa-' OR e.id STARTS WITH 'cbp-wro-')
         AND (e.name CONTAINS 'Co.)' OR e.name CONTAINS 'Ltd.)')
       RETURN e.id AS id, e.name AS name`
    ).rows;
    expect(officialMalforms).toHaveLength(0);

    const jinchuanListed = conn.query(
      `MATCH (e:LegalEntity {id: $id})-[l:LISTED_ON]->() RETURN count(l) AS c`,
      { id: JINCHUAN_GROUP_ID }
    ).single();
    expect(jinchuanListed.c).toBe(0);

    const bridgeRows = conn.query(
      `MATCH (root:LegalEntity)-[b:SUBORDINATE_ORGAN_OF {derived: true}]->(xpcc:LegalEntity {id: $xpccId})
       RETURN root.id AS root_id, root.name AS root_name`,
      { xpccId: XPCC_ENTITY_ID }
    ).rows;
    expect(bridgeRows).toHaveLength(22);
    for (const row of bridgeRows) {
      expect(String(row.root_name).startsWith(XPCC_NAME_PREFIX)).toBe(true);
    }

    const jinan = conn
      .query(
        "MATCH (e:LegalEntity {id: $id}) RETURN e.name AS name, e.name_pinyin AS pinyin, e.search_name AS search_name",
        { id: JINAN_CHUANGJIN_ID }
      )
      .single();
    expect(jinan.name).toBe("济南创锦棉业有限公司");
    expect(jinan.pinyin).toBe("ji nan chuang jin mian ye you xian gong si");
    expect(String(jinan.search_name)).toContain("ji nan chuang jin");

    const t0 = performance.now();
    const res = conn.query(TRACE_ENTITY_EXPOSURE_CYPHER, { entityId: JINAN_CHUANGJIN_ID });
    const queryMs = performance.now() - t0;

    expect(queryMs).toBeLessThan(1000);
    expect(res.rows.length).toBe(2);

    const uflpaRow = res.rows.find((r) => r.list_id === "DHS_UFLPA");
    const wroRow = res.rows.find((r) => r.list_id === "CBP_WRO");
    expect(uflpaRow).toBeDefined();
    expect(wroRow).toBeDefined();

    for (const row of [uflpaRow!, wroRow!]) {
      expect(row.listed_entity_id).toBe(XPCC_ENTITY_ID);
      expect(row.equity_hops).toBe(5);
      expect(row.organ_bridges).toBe(1);
      expect(row.total_hops).toBe(6);
      expect(row.has_unknown_pct).toBe(false);
      expect(row.effective_stake).toBeCloseTo(0.2601, 4);
    }

    // Verify pre-seeded demo POs inside store/clearthread.rl work out of the box for read-only MCP / CLI
    const preseededPo1 = conn.query(CHECK_A_EXPOSURE_CYPHER, { po: "PO-CT-2041" }).rows;
    expect(preseededPo1).toHaveLength(2);
    const preseededPo2 = conn.query(CHECK_B_RECONCILE_CYPHER, { po: "PO-CT-2042" }).rows;
    expect(preseededPo2).toHaveLength(1);
    expect(Number(preseededPo2[0].kg_out)).toBe(41200);
    expect(Number(preseededPo2[0].declared_input_kg)).toBe(28000);
  });

  it("builds a Node .rl store and resolves the Jinan Chuangjin -> XPCC BOM chain (5 equity + 1 derived hop) in <1s", () => {
    const payload = JSON.parse(fs.readFileSync(SEED_PATH, "utf8")) as SeedPayload;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearthread-node-"));
    const tmpRl = path.join(tmpDir, "clearthread-test.rl");

    try {
      const db = Database.open(tmpRl);
      const conn = db.connect();

      const seedMs = seedNodeConnection(conn, payload);
      db.checkpoint();
      expect(seedMs).toBeLessThan(1000);

      conn.query(SYNTHETIC_BOM_OVERLAY_CYPHER, { entityId: JINAN_CHUANGJIN_ID });

      const t0 = performance.now();
      const result = conn.query(CHECK_A_EXPOSURE_CYPHER, { po: "PO-CT-2041" });
      const queryMs = performance.now() - t0;

      expect(queryMs).toBeLessThan(1000);
      // Only the confirmed supplier matches; unconfirmed match is ignored
      expect(result.rows).toHaveLength(2);
      for (const row of result.rows) {
        expect(row.supplier_id).toBe("SUP-JINAN");
        expect(row.matched_entity_id).toBe(JINAN_CHUANGJIN_ID);
        expect(row.listed_entity_id).toBe(XPCC_ENTITY_ID);
        expect(row.equity_hops).toBe(5);
        expect(row.organ_bridges).toBe(1);
        expect(row.total_hops).toBe(6);
        expect(row.effective_stake).toBeCloseTo(0.2601, 4);
        expect(Array.isArray(row.ownership_path)).toBe(true);

        const pathRels = (row.ownership_path as Array<{
          kind: string;
          type?: string;
          properties?: Record<string, unknown>;
        }>).filter((item) => item.kind === "relationship");
        expect(pathRels).toHaveLength(6);
        expect(
          pathRels.slice(0, 5).map((r) => ({ type: r.type, pct: r.properties?.pct }))
        ).toEqual([
          { type: "OWNED_BY", pct: 0.51 },
          { type: "OWNED_BY", pct: 1 },
          { type: "OWNED_BY", pct: 0.51 },
          { type: "OWNED_BY", pct: 1 },
          { type: "OWNED_BY", pct: 1 },
        ]);
        expect(pathRels[5].type).toBe("SUBORDINATE_ORGAN_OF");
        expect(pathRels[5].properties?.derived).toBe(true);
      }

      console.info(
        `[Day-0 Node Benchmark] seed=${seedMs.toFixed(1)}ms, query=${queryMs.toFixed(1)}ms`
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("seeds @relate/relate-wasm :memory: from seed.json in <1s and resolves the identical Jinan Chuangjin -> XPCC chain (5 equity + 1 derived hop) in <1s", async () => {
    const seedRaw = fs.readFileSync(SEED_PATH, "utf8");
    const expectedSha = fs.readFileSync(SHA_PATH, "utf8").trim().split(/\s+/)[0];
    const actualSha = crypto.createHash("sha256").update(seedRaw).digest("hex");
    expect(actualSha).toBe(expectedSha);

    const payload = JSON.parse(seedRaw) as SeedPayload;
    const wasmBytes = fs.readFileSync(WASM_PATH);
    await initWasm({ module_or_path: wasmBytes });

    const wdb = new RelateDb();
    try {
      const seedMs = seedWasmDb(wdb, payload);
      expect(seedMs).toBeLessThan(1000);

      const overlayRes = JSON.parse(
        wdb.execute(
          SYNTHETIC_BOM_OVERLAY_CYPHER,
          JSON.stringify({ entityId: JINAN_CHUANGJIN_ID })
        )
      ) as { error: string | null };
      expect(overlayRes.error).toBeNull();

      const t0 = performance.now();
      const queryRes = JSON.parse(
        wdb.execute(CHECK_A_EXPOSURE_CYPHER, JSON.stringify({ po: "PO-CT-2041" }))
      ) as {
        error: string | null;
        rows: Array<Record<string, unknown>>;
      };
      const queryMs = performance.now() - t0;

      expect(queryRes.error).toBeNull();
      expect(queryMs).toBeLessThan(1000);
      expect(queryRes.rows).toHaveLength(2);

      for (const row of queryRes.rows) {
        expect(row.supplier_id).toBe("SUP-JINAN");
        expect(row.matched_entity_id).toBe(JINAN_CHUANGJIN_ID);
        expect(row.listed_entity_id).toBe(XPCC_ENTITY_ID);
        expect(row.equity_hops).toBe(5);
        expect(row.organ_bridges).toBe(1);
        expect(row.total_hops).toBe(6);
        expect(Number(row.effective_stake)).toBeCloseTo(0.2601, 4);
      }

      console.info(
        `[Day-0 WASM Benchmark] seed=${seedMs.toFixed(1)}ms, query=${queryMs.toFixed(1)}ms`
      );
    } finally {
      wdb.free();
    }
  });
});
