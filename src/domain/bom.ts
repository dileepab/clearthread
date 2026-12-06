import { findCandidateEntities } from "./matching.js";
import type { BomCsvRow, ProcessType, SeedEntity } from "./types.js";

const REQUIRED_COLUMNS = [
  "shipment_id",
  "dest_market",
  "po_id",
  "brand",
  "qty_pcs",
  "style_id",
  "component_id",
  "component_kind",
  "lot_id",
  "stage",
  "process_type",
  "feeds_lot_id",
  "kg_out",
  "kg_supplied",
  "origin_claim",
  "supplier_id",
  "supplier_name",
  "supplier_country",
] as const;

function parseCsvMatrix(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    if (ch === '"') {
      if (inQuotes && csvText[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      row.push(cur);
      cur = "";
    } else if ((ch === "\n" || ch === "\r") && !inQuotes) {
      if (ch === "\r" && csvText[i + 1] === "\n") i++;
      row.push(cur);
      if (row.some((c) => c.trim().length > 0)) {
        rows.push(row);
      }
      row = [];
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.length > 0 || row.length > 0) {
    row.push(cur);
    if (row.some((c) => c.trim().length > 0)) {
      rows.push(row);
    }
  }
  return rows;
}

function normalizeStage(value: string): "fabric" | "yarn" | "lint" {
  const v = value.trim().toLowerCase();
  if (v === "fabric" || v === "yarn" || v === "lint") return v;
  throw new Error(`Invalid BOM lot stage "${value}"; expected fabric, yarn, or lint`);
}

function normalizeProcessType(value: string, stage: "fabric" | "yarn" | "lint"): ProcessType {
  const v = value.trim().toLowerCase();
  if (v === "carded" || v === "combed" || v === "knitting" || v === "ginning") {
    return v;
  }
  if (stage === "fabric") return "knitting";
  if (stage === "lint") return "ginning";
  return "carded";
}

export function parseBomCsv(csvText: string): BomCsvRow[] {
  const matrix = parseCsvMatrix(csvText.trim());
  if (matrix.length < 2) {
    throw new Error("BOM CSV must include a header row and at least one data row");
  }

  const headers = matrix[0].map((h) => h.trim());
  const colIndex = new Map<string, number>();
  headers.forEach((h, idx) => colIndex.set(h, idx));

  for (const req of REQUIRED_COLUMNS) {
    if (!colIndex.has(req)) {
      throw new Error(`BOM CSV missing required column "${req}"`);
    }
  }

  const get = (cols: string[], name: string) =>
    (cols[colIndex.get(name)!] ?? "").trim();

  const rows: BomCsvRow[] = [];
  for (let i = 1; i < matrix.length; i++) {
    const cols = matrix[i];
    const stage = normalizeStage(get(cols, "stage"));
    const qtyPcs = Number(get(cols, "qty_pcs"));
    const kgOut = Number(get(cols, "kg_out"));
    const kgSupplied = Number(get(cols, "kg_supplied"));
    if (!Number.isFinite(qtyPcs) || qtyPcs <= 0) {
      throw new Error(`Row ${i + 1}: invalid qty_pcs "${get(cols, "qty_pcs")}"`);
    }
    if (!Number.isFinite(kgOut) || kgOut < 0) {
      throw new Error(`Row ${i + 1}: invalid kg_out "${get(cols, "kg_out")}"`);
    }
    if (!Number.isFinite(kgSupplied) || kgSupplied < 0) {
      throw new Error(`Row ${i + 1}: invalid kg_supplied "${get(cols, "kg_supplied")}"`);
    }

    rows.push({
      shipment_id: get(cols, "shipment_id"),
      dest_market: get(cols, "dest_market"),
      po_id: get(cols, "po_id"),
      brand: get(cols, "brand"),
      qty_pcs: qtyPcs,
      style_id: get(cols, "style_id"),
      component_id: get(cols, "component_id"),
      component_kind: get(cols, "component_kind"),
      lot_id: get(cols, "lot_id"),
      stage,
      process_type: normalizeProcessType(get(cols, "process_type"), stage),
      feeds_lot_id: get(cols, "feeds_lot_id"),
      kg_out: kgOut,
      kg_supplied: kgSupplied,
      origin_claim: get(cols, "origin_claim"),
      supplier_id: get(cols, "supplier_id"),
      supplier_name: get(cols, "supplier_name"),
      supplier_country: get(cols, "supplier_country").toLowerCase(),
    });
  }
  return rows;
}

export interface BomGraphBatch {
  shipments: Array<{ id: string; dest_market: string }>;
  pos: Array<{ id: string; shipment_id: string; brand: string; qty_pcs: number }>;
  styles: Array<{ id: string; po_id: string }>;
  components: Array<{
    id: string;
    style_id: string;
    kind: string;
    kg_per_pc: number;
  }>;
  lots: Array<{
    id: string;
    stage: string;
    process_type: string;
    kg_out: number;
    origin_claim: string;
  }>;
  sourcedFromEdges: Array<{
    component_id: string;
    lot_id: string;
    kg: number;
  }>;
  madeFromEdges: Array<{
    downstream_lot_id: string;
    upstream_lot_id: string;
    kg: number;
  }>;
  suppliers: Array<{
    id: string;
    raw_name: string;
    country: string;
  }>;
  producedByEdges: Array<{
    lot_id: string;
    supplier_id: string;
  }>;
  candidateMatchEdges: Array<{
    supplier_id: string;
    entity_id: string;
    score: number;
    method: string;
    confirmed: boolean;
  }>;
}

/**
 * Compiles parsed BOM rows + candidate matches against public entities
 * into deterministic UNWIND batches ready for Node or WASM Relate ingestion.
 */
export function buildBomGraphBatch(
  rows: BomCsvRow[],
  entities: SeedEntity[],
  options: {
    confirmAll?: boolean;
    confirmedPairs?: Array<{ supplierId: string; entityId: string }>;
    matchThreshold?: number;
  } = {}
): BomGraphBatch {
  const shipmentsMap = new Map<string, { id: string; dest_market: string }>();
  const posMap = new Map<
    string,
    { id: string; shipment_id: string; brand: string; qty_pcs: number }
  >();
  const stylesMap = new Map<string, { id: string; po_id: string }>();
  const componentsMap = new Map<
    string,
    { id: string; style_id: string; kind: string; kg_per_pc: number; total_kg: number; qty_pcs: number }
  >();
  const lotsMap = new Map<
    string,
    { id: string; stage: string; process_type: string; kg_out: number; origin_claim: string }
  >();
  const sourcedFromEdges: Array<{ component_id: string; lot_id: string; kg: number }> = [];
  const madeFromEdges: Array<{
    downstream_lot_id: string;
    upstream_lot_id: string;
    kg: number;
  }> = [];
  const suppliersMap = new Map<string, { id: string; raw_name: string; country: string }>();
  const producedBySeen = new Set<string>();
  const producedByEdges: Array<{ lot_id: string; supplier_id: string }> = [];

  for (const r of rows) {
    if (!shipmentsMap.has(r.shipment_id)) {
      shipmentsMap.set(r.shipment_id, { id: r.shipment_id, dest_market: r.dest_market });
    }
    if (!posMap.has(r.po_id)) {
      posMap.set(r.po_id, {
        id: r.po_id,
        shipment_id: r.shipment_id,
        brand: r.brand,
        qty_pcs: r.qty_pcs,
      });
    }
    const styleKey = `${r.po_id}::${r.style_id}`;
    if (!stylesMap.has(styleKey)) {
      stylesMap.set(styleKey, { id: r.style_id, po_id: r.po_id });
    }
    if (!componentsMap.has(r.component_id)) {
      componentsMap.set(r.component_id, {
        id: r.component_id,
        style_id: r.style_id,
        kind: r.component_kind,
        kg_per_pc: 0,
        total_kg: 0,
        qty_pcs: r.qty_pcs,
      });
    }
    if (!lotsMap.has(r.lot_id)) {
      lotsMap.set(r.lot_id, {
        id: r.lot_id,
        stage: r.stage,
        process_type: r.process_type,
        kg_out: r.kg_out,
        origin_claim: r.origin_claim,
      });
    }
    if (!r.feeds_lot_id) {
      sourcedFromEdges.push({
        component_id: r.component_id,
        lot_id: r.lot_id,
        kg: r.kg_supplied,
      });
      const comp = componentsMap.get(r.component_id)!;
      comp.total_kg += r.kg_supplied;
      comp.kg_per_pc = Number((comp.total_kg / comp.qty_pcs).toFixed(4));
    } else {
      madeFromEdges.push({
        downstream_lot_id: r.feeds_lot_id,
        upstream_lot_id: r.lot_id,
        kg: r.kg_supplied,
      });
    }
    if (!suppliersMap.has(r.supplier_id)) {
      suppliersMap.set(r.supplier_id, {
        id: r.supplier_id,
        raw_name: r.supplier_name,
        country: r.supplier_country,
      });
    }
    const pbKey = `${r.lot_id}::${r.supplier_id}`;
    if (!producedBySeen.has(pbKey)) {
      producedBySeen.add(pbKey);
      producedByEdges.push({ lot_id: r.lot_id, supplier_id: r.supplier_id });
    }
  }

  const confirmedSet = new Set(
    (options.confirmedPairs ?? []).map((p) => `${p.supplierId}::${p.entityId}`)
  );

  const candidateMatchEdges: Array<{
    supplier_id: string;
    entity_id: string;
    score: number;
    method: string;
    confirmed: boolean;
  }> = [];

  for (const sup of suppliersMap.values()) {
    const candidates = findCandidateEntities(sup.raw_name, entities, {
      threshold: options.matchThreshold,
      limit: 3,
    });
    candidates.forEach((cand, index) => {
      const explicitConfirmed = confirmedSet.has(`${sup.id}::${cand.entity.id}`);
      const autoTopConfirmed = Boolean(options.confirmAll) && index === 0;
      candidateMatchEdges.push({
        supplier_id: sup.id,
        entity_id: cand.entity.id,
        score: cand.score,
        method: cand.method,
        confirmed: explicitConfirmed || autoTopConfirmed,
      });
    });
  }

  return {
    shipments: Array.from(shipmentsMap.values()),
    pos: Array.from(posMap.values()),
    styles: Array.from(stylesMap.values()),
    components: Array.from(componentsMap.values()).map(({ id, style_id, kind, kg_per_pc }) => ({
      id,
      style_id,
      kind,
      kg_per_pc,
    })),
    lots: Array.from(lotsMap.values()),
    sourcedFromEdges,
    madeFromEdges,
    suppliers: Array.from(suppliersMap.values()),
    producedByEdges,
    candidateMatchEdges,
  };
}

export const BOM_OVERLAY_STATEMENTS = {
  insertShipments: `
    UNWIND $rows AS row
    CREATE (:Shipment {id: row.id, dest_market: row.dest_market, synthetic: true})
  `,
  insertPos: `
    UNWIND $rows AS row
    MATCH (s:Shipment {id: row.shipment_id})
    CREATE (po:PurchaseOrder {id: row.id, brand: row.brand, qty_pcs: row.qty_pcs, synthetic: true})
    CREATE (s)-[:CONTAINS]->(po)
  `,
  insertStyles: `
    UNWIND $rows AS row
    MATCH (po:PurchaseOrder {id: row.po_id})
    CREATE (st:Style {id: row.id, synthetic: true})
    CREATE (po)-[:FOR_STYLE]->(st)
  `,
  insertComponents: `
    UNWIND $rows AS row
    MATCH (st:Style {id: row.style_id})
    CREATE (c:Component {id: row.id, kind: row.kind, synthetic: true})
    CREATE (st)-[:USES {kg_per_pc: row.kg_per_pc}]->(c)
  `,
  insertLots: `
    UNWIND $rows AS row
    CREATE (:Lot {
      id: row.id,
      stage: row.stage,
      process_type: row.process_type,
      kg_out: row.kg_out,
      origin_claim: row.origin_claim,
      synthetic: true
    })
  `,
  insertSourcedFrom: `
    UNWIND $rows AS row
    MATCH (c:Component {id: row.component_id})
    MATCH (l:Lot {id: row.lot_id})
    CREATE (c)-[:SOURCED_FROM {kg: row.kg}]->(l)
  `,
  insertMadeFrom: `
    UNWIND $rows AS row
    MATCH (downstream:Lot {id: row.downstream_lot_id})
    MATCH (upstream:Lot {id: row.upstream_lot_id})
    CREATE (downstream)-[:MADE_FROM {kg: row.kg}]->(upstream)
  `,
  insertSuppliers: `
    UNWIND $rows AS row
    CREATE (:Supplier {id: row.id, raw_name: row.raw_name, country: row.country, synthetic: true})
  `,
  insertProducedBy: `
    UNWIND $rows AS row
    MATCH (l:Lot {id: row.lot_id})
    MATCH (s:Supplier {id: row.supplier_id})
    CREATE (l)-[:PRODUCED_BY]->(s)
  `,
  insertCandidateMatches: `
    UNWIND $rows AS row
    MATCH (s:Supplier {id: row.supplier_id})
    MATCH (e:LegalEntity {id: row.entity_id})
    CREATE (s)-[:CANDIDATE_MATCH {
      score: row.score,
      method: row.method,
      confirmed: row.confirmed,
      rejected: false
    }]->(e)
  `,
} as const;
