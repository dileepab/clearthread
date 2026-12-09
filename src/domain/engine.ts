import type { Connection } from "@relate/relate";
import type { RelateDb } from "@relate/relate-wasm";
import { BOM_OVERLAY_STATEMENTS, type BomGraphBatch } from "./bom.js";
import { findCandidateEntities } from "./matching.js";
import {
  CHECK_A_CANDIDATES_CYPHER,
  CHECK_A_EXPOSURE_CYPHER,
  CHECK_B_RECONCILE_CYPHER,
  CLEAR_BOM_OVERLAY_CYPHER,
  CONFIRM_MATCH_CYPHER,
  listSourceUrl,
  LIST_POS_CYPHER,
  PO_SUPPLIERS_CYPHER,
  REJECT_MATCH_CYPHER,
  RESET_MATCH_CYPHER,
  TRACE_ENTITY_FULL_PATHS_CYPHER,
} from "./queries.js";
import {
  DEFAULT_YIELD_CONFIG,
  evaluateQuantityReconciliation,
  type RawReconcileRow,
} from "./reconcile.js";
import type {
  BomPathEdge,
  BomPathHop,
  BomPathNode,
  CandidateMatchItem,
  OwnershipHopEdge,
  OwnershipHopNode,
  OwnershipPathMatch,
  PoTriageReport,
  SeedEntity,
  SingleSupplierCandidateResult,
  SingleSupplierScreenResult,
  VerdictTier,
  WhatIfDiffReport,
  YieldConfig,
} from "./types.js";

export interface CypherRunner {
  readonly mode: "node" | "wasm";
  query<T = Record<string, unknown>>(
    cypher: string,
    params?: Record<string, unknown>
  ): T[];
  supportsTransactions: boolean;
  begin?(): void;
  commit?(): void;
  rollback?(): void;
}

export function createNodeRunner(conn: Connection): CypherRunner {
  return {
    mode: "node",
    supportsTransactions: true,
    query<T = Record<string, unknown>>(
      cypher: string,
      params?: Record<string, unknown>
    ): T[] {
      const res = conn.query(cypher, params as never);
      return res.rows as T[];
    },
    begin: () => conn.begin(),
    commit: () => conn.commit(),
    rollback: () => conn.rollback(),
  };
}

export function createWasmRunner(db: RelateDb): CypherRunner {
  return {
    mode: "wasm",
    supportsTransactions: false,
    query<T = Record<string, unknown>>(
      cypher: string,
      params?: Record<string, unknown>
    ): T[] {
      const raw = db.execute(cypher, params ? JSON.stringify(params) : null);
      const parsed = JSON.parse(raw) as {
        error: string | null;
        rows?: T[];
      };
      if (parsed.error) {
        throw new Error(`WASM Cypher error: ${parsed.error}\nQuery: ${cypher}`);
      }
      return parsed.rows ?? [];
    },
  };
}

/** One equity share: one decimal when exact, two when the record is finer (0.509804 -> "50.98%"). */
export function formatEquityPct(pct: number): string {
  const v = pct * 100;
  return `${Math.abs(v - Math.round(v * 10) / 10) < 1e-6 ? v.toFixed(1) : v.toFixed(2)}%`;
}

export function formatEffectiveStake(
  stake: number,
  undisclosedHops: number,
  options: { ascii?: boolean; includeDetail?: boolean } = {}
): string {
  const pct = `${(stake * 100).toFixed(2)}%`;
  if (undisclosedHops > 0) {
    const prefix = options.ascii ? "<= " : "≤ ";
    const detail =
      options.includeDetail !== false
        ? ` (${undisclosedHops} hop${undisclosedHops > 1 ? "s" : ""} undisclosed %)`
        : "";
    return `${prefix}${pct}${detail}`;
  }
  return pct;
}

export interface GroupedExposureRoute {
  routeKey: string;
  primary: OwnershipPathMatch;
  listNames: string[];
  listIds: string[];
  /** Effective date per list, aligned with listNames (lists can have different dates). */
  listDates: string[];
  /** Official source URL per list, aligned with listNames. */
  listUrls: string[];
}

export function groupExposurePaths(
  paths: OwnershipPathMatch[]
): GroupedExposureRoute[] {
  const map = new Map<string, GroupedExposureRoute>();
  for (const p of paths) {
    const routeKey = [
      p.supplier_id,
      p.matched_entity_id,
      ...p.hops.map((h) => `${h.edge.type}:${h.to.id}`),
      p.listed_entity_id,
    ].join("->");
    const existing = map.get(routeKey);
    if (existing) {
      if (!existing.listNames.includes(p.list_name)) {
        existing.listNames.push(p.list_name);
        existing.listDates.push(p.effective_date);
        existing.listUrls.push(p.source_url);
      }
      if (!existing.listIds.includes(p.list_id)) {
        existing.listIds.push(p.list_id);
      }
    } else {
      map.set(routeKey, {
        routeKey,
        primary: p,
        listNames: [p.list_name],
        listIds: [p.list_id],
        listDates: [p.effective_date],
        listUrls: [p.source_url],
      });
    }
  }
  for (const g of map.values()) {
    const byName = g.listNames
      .map((name, i) => ({ name, date: g.listDates[i], url: g.listUrls[i] }))
      .sort((a, b) => b.name.localeCompare(a.name)); // DHS UFLPA before CBP WRO
    g.listNames = byName.map((x) => x.name);
    g.listDates = byName.map((x) => x.date);
    g.listUrls = byName.map((x) => x.url);
    g.listIds.sort((a, b) => b.localeCompare(a));
  }
  return Array.from(map.values());
}

function parseBomNode(item: {
  labels?: string[];
  properties?: Record<string, unknown>;
}): BomPathNode {
  const labels = item.labels ?? [];
  const p = item.properties ?? {};
  const id = String(p.id ?? "");
  if (labels.includes("PurchaseOrder")) {
    const pcs = Number(p.qty_pcs ?? 0);
    return {
      label: "PurchaseOrder",
      id,
      title: id,
      subtitle: `${pcs > 0 ? `${pcs.toLocaleString()} pcs · ` : ""}${String(p.brand ?? "Exporter PO")}`,
    };
  }
  if (labels.includes("Style")) {
    return {
      label: "Style",
      id,
      title: id,
      subtitle: "Garment Style",
    };
  }
  if (labels.includes("Component")) {
    return {
      label: "Component",
      id,
      title: id,
      subtitle: String(p.kind ?? "cotton_component"),
    };
  }
  if (labels.includes("Lot")) {
    const kg = Number(p.kg_out ?? 0);
    const stage = String(p.stage ?? "lot");
    const claim = String(p.origin_claim ?? "");
    return {
      label: "Lot",
      id,
      title: id,
      subtitle: `${kg.toLocaleString()} kg ${stage}${claim ? ` · ${claim}` : ""}`,
    };
  }
  return {
    label: "Supplier",
    id,
    title: String(p.raw_name ?? id),
    subtitle: `BOM Invoice (${String(p.country ?? "").toUpperCase() || "—"})`,
  };
}

function parseBomEdge(item: {
  type?: string;
  properties?: Record<string, unknown>;
}): BomPathEdge {
  const type = String(item.type ?? "LINK");
  const p = item.properties ?? {};
  if (type === "USES" && typeof p.kg_per_pc === "number") {
    return { type, label: `${p.kg_per_pc} kg/pc`, sublabel: "USES" };
  }
  if ((type === "SOURCED_FROM" || type === "MADE_FROM") && typeof p.kg === "number") {
    return { type, label: `${Number(p.kg).toLocaleString()} kg`, sublabel: type };
  }
  if (type === "FOR_STYLE") {
    return { type, label: "STYLE", sublabel: "FOR_STYLE" };
  }
  if (type === "PRODUCED_BY") {
    return { type, label: "SUPPLIER", sublabel: "PRODUCED_BY" };
  }
  return { type, label: type, sublabel: "" };
}

function parseBomPathItems(rawBomPath: unknown): BomPathHop[] {
  if (!Array.isArray(rawBomPath)) return [];
  const items = rawBomPath as Array<{
    kind: string;
    labels?: string[];
    type?: string;
    properties?: Record<string, unknown>;
  }>;
  const hops: BomPathHop[] = [];
  for (let i = 0; i + 2 < items.length; i += 2) {
    const fromItem = items[i];
    const relItem = items[i + 1];
    const toItem = items[i + 2];
    if (
      fromItem?.kind !== "node" ||
      relItem?.kind !== "relationship" ||
      toItem?.kind !== "node"
    ) {
      continue;
    }
    hops.push({
      from: parseBomNode(fromItem),
      edge: parseBomEdge(relItem),
      to: parseBomNode(toItem),
    });
  }
  return hops;
}

function parseOwnershipPathItems(
  rawPath: unknown
): OwnershipPathMatch["hops"] {
  if (!Array.isArray(rawPath)) return [];
  const items = rawPath as Array<{
    kind: string;
    type?: string;
    properties?: Record<string, unknown>;
  }>;

  const hops: OwnershipPathMatch["hops"] = [];
  for (let i = 0; i + 2 < items.length; i += 2) {
    const fromItem = items[i];
    const relItem = items[i + 1];
    const toItem = items[i + 2];
    if (
      fromItem?.kind !== "node" ||
      relItem?.kind !== "relationship" ||
      toItem?.kind !== "node"
    ) {
      continue;
    }

    const fp = fromItem.properties ?? {};
    const rp = relItem.properties ?? {};
    const tp = toItem.properties ?? {};

    const fromNode: OwnershipHopNode = {
      id: String(fp.id ?? ""),
      name: String(fp.name ?? ""),
      name_en: String(fp.name_en ?? ""),
      name_pinyin: String(fp.name_pinyin ?? ""),
      address: String(fp.address ?? ""),
      is_xpcc_root: Boolean(fp.is_xpcc_root),
    };
    const toNode: OwnershipHopNode = {
      id: String(tp.id ?? ""),
      name: String(tp.name ?? ""),
      name_en: String(tp.name_en ?? ""),
      name_pinyin: String(tp.name_pinyin ?? ""),
      address: String(tp.address ?? ""),
      is_xpcc_root: Boolean(tp.is_xpcc_root),
    };
    const edge: OwnershipHopEdge = {
      type:
        relItem.type === "SUBORDINATE_ORGAN_OF"
          ? "SUBORDINATE_ORGAN_OF"
          : "OWNED_BY",
      from_id: fromNode.id,
      to_id: toNode.id,
      pct: typeof rp.pct === "number" ? rp.pct : null,
      pct_known: rp.pct_known !== false && typeof rp.pct === "number",
      derived: Boolean(rp.derived),
      basis: typeof rp.basis === "string" ? rp.basis : undefined,
      source: String(rp.source ?? ""),
      source_url: String(rp.source_url ?? ""),
      scope_url: typeof rp.scope_url === "string" ? rp.scope_url : undefined,
    };
    hops.push({ from: fromNode, edge, to: toNode });
  }
  return hops;
}

export function loadBomBatch(runner: CypherRunner, batch: BomGraphBatch): void {
  const apply = () => {
    runner.query(CLEAR_BOM_OVERLAY_CYPHER);
    if (batch.shipments.length > 0) {
      runner.query(BOM_OVERLAY_STATEMENTS.insertShipments, { rows: batch.shipments });
    }
    if (batch.pos.length > 0) {
      runner.query(BOM_OVERLAY_STATEMENTS.insertPos, { rows: batch.pos });
    }
    if (batch.styles.length > 0) {
      runner.query(BOM_OVERLAY_STATEMENTS.insertStyles, { rows: batch.styles });
    }
    if (batch.components.length > 0) {
      runner.query(BOM_OVERLAY_STATEMENTS.insertComponents, { rows: batch.components });
    }
    if (batch.lots.length > 0) {
      runner.query(BOM_OVERLAY_STATEMENTS.insertLots, { rows: batch.lots });
    }
    if (batch.sourcedFromEdges.length > 0) {
      runner.query(BOM_OVERLAY_STATEMENTS.insertSourcedFrom, {
        rows: batch.sourcedFromEdges,
      });
    }
    if (batch.madeFromEdges.length > 0) {
      runner.query(BOM_OVERLAY_STATEMENTS.insertMadeFrom, {
        rows: batch.madeFromEdges,
      });
    }
    if (batch.suppliers.length > 0) {
      runner.query(BOM_OVERLAY_STATEMENTS.insertSuppliers, { rows: batch.suppliers });
    }
    if (batch.producedByEdges.length > 0) {
      runner.query(BOM_OVERLAY_STATEMENTS.insertProducedBy, {
        rows: batch.producedByEdges,
      });
    }
    if (batch.candidateMatchEdges.length > 0) {
      runner.query(BOM_OVERLAY_STATEMENTS.insertCandidateMatches, {
        rows: batch.candidateMatchEdges,
      });
    }
  };

  if (runner.supportsTransactions && runner.begin && runner.commit && runner.rollback) {
    runner.begin();
    try {
      apply();
      runner.commit();
    } catch (err) {
      runner.rollback();
      throw err;
    }
  } else {
    apply();
  }
}

export function confirmCandidateMatch(
  runner: CypherRunner,
  supplierId: string,
  entityId: string
): void {
  runner.query(CONFIRM_MATCH_CYPHER, { supplierId, entityId });
}

export function rejectCandidateMatch(
  runner: CypherRunner,
  supplierId: string,
  entityId: string
): void {
  runner.query(REJECT_MATCH_CYPHER, { supplierId, entityId });
}

export function resetCandidateMatch(
  runner: CypherRunner,
  supplierId: string,
  entityId: string
): void {
  runner.query(RESET_MATCH_CYPHER, { supplierId, entityId });
}

export function deriveCheckAVerdict(
  exposurePaths: OwnershipPathMatch[],
  unconfirmedCandidates: CandidateMatchItem[]
): VerdictTier {
  if (exposurePaths.some((p) => p.total_hops === 0)) {
    return "LISTED";
  }
  if (exposurePaths.length > 0) {
    return "XPCC_OWNERSHIP_EXPOSURE";
  }
  if (unconfirmedCandidates.length > 0) {
    return "NEEDS_REVIEW";
  }
  return "CLEAR";
}

export function evaluatePoTriage(
  runner: CypherRunner,
  poMeta: {
    po_id: string;
    shipment_id: string;
    dest_market: string;
    brand: string;
    qty_pcs: number;
    style_id: string;
  },
  yieldConfig: YieldConfig = DEFAULT_YIELD_CONFIG
): PoTriageReport {
  const exposureRows = runner.query<Record<string, unknown>>(CHECK_A_EXPOSURE_CYPHER, {
    po: poMeta.po_id,
  });
  const exposurePaths: OwnershipPathMatch[] = exposureRows.map((row) => ({
    supplier_id: String(row.supplier_id ?? ""),
    supplier_name: String(row.supplier_name ?? ""),
    matched_entity_id: String(row.matched_entity_id ?? ""),
    matched_entity_name: String(row.matched_entity_name ?? ""),
    matched_entity_en: String(row.matched_entity_en ?? ""),
    matched_entity_pinyin: String(row.matched_entity_pinyin ?? ""),
    matched_entity_address: String(row.matched_entity_address ?? ""),
    listed_entity_id: String(row.listed_entity_id ?? ""),
    listed_entity_name: String(row.listed_entity_name ?? ""),
    list_id: String(row.list_id ?? ""),
    list_name: String(row.list_name ?? ""),
    source_url: listSourceUrl(
      String(row.listed_entity_id ?? ""),
      String(row.list_id ?? ""),
      String(row.source_url ?? "")
    ),
    effective_date: String(row.effective_date ?? ""),
    fetched_at: String(row.fetched_at ?? ""),
    effective_stake: Number(row.effective_stake ?? 1),
    total_hops: Number(row.total_hops ?? 0),
    equity_hops: Number(row.equity_hops ?? 0),
    organ_bridges: Number(row.organ_bridges ?? 0),
    has_unknown_pct: Boolean(row.has_unknown_pct),
    undisclosed_hops: Number(
      row.undisclosed_hops ?? (row.has_unknown_pct ? 1 : 0)
    ),
    match_score: typeof row.match_score === "number" ? row.match_score : undefined,
    match_method: typeof row.match_method === "string" ? row.match_method : undefined,
    bom_hops: parseBomPathItems(row.bom_path),
    hops: parseOwnershipPathItems(row.ownership_path),
  }));

  const candidateRows = runner.query<Record<string, unknown>>(
    CHECK_A_CANDIDATES_CYPHER,
    { po: poMeta.po_id }
  );
  const allCandidates: CandidateMatchItem[] = candidateRows.map((r) => ({
    supplier_id: String(r.supplier_id ?? ""),
    supplier_name: String(r.supplier_name ?? ""),
    supplier_country: String(r.supplier_country ?? ""),
    entity_id: String(r.entity_id ?? ""),
    entity_name: String(r.entity_name ?? ""),
    entity_name_en: String(r.entity_name_en ?? ""),
    entity_name_pinyin: String(r.entity_name_pinyin ?? ""),
    entity_address: String(r.entity_address ?? ""),
    entity_source: String(r.entity_source ?? ""),
    score: Number(r.score ?? 0),
    method: String(r.method ?? ""),
    confirmed: Boolean(r.confirmed),
    rejected: Boolean(r.rejected),
  }));
  const unconfirmedCandidates = allCandidates.filter(
    (c) => !c.confirmed && !c.rejected
  );
  const rejectedCandidates = allCandidates.filter((c) => Boolean(c.rejected));

  const checkAVerdict = deriveCheckAVerdict(exposurePaths, unconfirmedCandidates);

  const reconcileRows = runner.query<RawReconcileRow>(CHECK_B_RECONCILE_CYPHER, {
    po: poMeta.po_id,
  });
  const recon = evaluateQuantityReconciliation(reconcileRows, yieldConfig);

  const supplierRows = runner.query<{
    supplier_id: string;
    supplier_name: string;
    supplier_country: string;
    lot_ids: string[];
    stages: string[];
  }>(PO_SUPPLIERS_CYPHER, { po: poMeta.po_id });

  const overallFlagged =
    checkAVerdict === "LISTED" ||
    checkAVerdict === "XPCC_OWNERSHIP_EXPOSURE" ||
    checkAVerdict === "NEEDS_REVIEW" ||
    recon.status === "EVIDENCE_GAP";

  return {
    ...poMeta,
    check_a_verdict: checkAVerdict,
    check_b_status: recon.status,
    overall_flagged: overallFlagged,
    exposure_paths: exposurePaths,
    unconfirmed_candidates: unconfirmedCandidates,
    rejected_candidates: rejectedCandidates,
    reconciliation_lots: recon.lots,
    total_required_input_kg: recon.totalRequiredInputKg,
    total_declared_input_kg: recon.totalDeclaredInputKg,
    total_unexplained_kg: recon.totalUnexplainedKg,
    suppliers: supplierRows,
  };
}

export function evaluateAllPos(
  runner: CypherRunner,
  yieldConfig: YieldConfig = DEFAULT_YIELD_CONFIG
): PoTriageReport[] {
  const poList = runner.query<{
    po_id: string;
    shipment_id: string;
    dest_market: string;
    brand: string;
    qty_pcs: number;
    style_id: string;
  }>(LIST_POS_CYPHER);

  return poList.map((poMeta) => evaluatePoTriage(runner, poMeta, yieldConfig));
}

/**
 * P1 What-If Supplier Swap:
 * In Node (@relate/relate), runs inside a real `begin()` -> rewire -> re-evaluate -> `rollback()` transaction.
 * In WASM (@relate/relate-wasm), RelateDb 1.5.0 does not expose JS begin/rollback, so we rewire,
 * evaluate, and restore the original PRODUCED_BY edge deterministically (or run in an isolated clone).
 */
export function runWhatIfSupplierSwap(
  runner: CypherRunner,
  params: {
    poId: string;
    lotId: string;
    replacementSupplierName: string;
    replacementCountry?: string;
    yieldConfig?: YieldConfig;
  }
): WhatIfDiffReport {
  const poRow = runner
    .query<{
      po_id: string;
      shipment_id: string;
      dest_market: string;
      brand: string;
      qty_pcs: number;
      style_id: string;
    }>(LIST_POS_CYPHER)
    .find((p) => p.po_id === params.poId);

  if (!poRow) {
    throw new Error(`PurchaseOrder ${params.poId} not found in store`);
  }

  const beforeReport = evaluatePoTriage(runner, poRow, params.yieldConfig);
  const origLotSup = runner
    .query<{ id: string; name: string }>(
      `MATCH (l:Lot {id: $lotId})-[:PRODUCED_BY]->(s:Supplier) RETURN s.id AS id, s.raw_name AS name`,
      { lotId: params.lotId }
    )
    .at(0);

  if (!origLotSup) {
    throw new Error(`Lot ${params.lotId} has no PRODUCED_BY supplier`);
  }

  const altSupplierId = `SUP-WHATIF-${params.lotId}`;
  const replacementCountry = (params.replacementCountry ?? "lk").toLowerCase();

  const rewireCypher = `
    MATCH (l:Lot {id: $lotId})-[pb:PRODUCED_BY]->(oldSup:Supplier {id: $oldSupId})
    DELETE pb
    CREATE (alt:Supplier {
      id: $altId,
      raw_name: $altName,
      country: $altCountry,
      synthetic: true
    })
    CREATE (l)-[:PRODUCED_BY]->(alt)
  `;

  const restoreCypher = `
    MATCH (l:Lot {id: $lotId})-[pb:PRODUCED_BY]->(alt:Supplier {id: $altId})
    MATCH (oldSup:Supplier {id: $oldSupId})
    DELETE pb
    DELETE alt
    CREATE (l)-[:PRODUCED_BY]->(oldSup)
  `;

  let afterReport: PoTriageReport;
  let rolledBack = false;
  let transactionMode: WhatIfDiffReport["transaction_mode"] = "wasm-ephemeral-clone";

  if (runner.supportsTransactions && runner.begin && runner.rollback) {
    transactionMode = "relate-begin-rollback";
    runner.begin();
    try {
      runner.query(rewireCypher, {
        lotId: params.lotId,
        oldSupId: origLotSup.id,
        altId: altSupplierId,
        altName: params.replacementSupplierName,
        altCountry: replacementCountry,
      });
      afterReport = evaluatePoTriage(runner, poRow, params.yieldConfig);
    } finally {
      runner.rollback();
      rolledBack = true;
    }
  } else {
    runner.query(rewireCypher, {
      lotId: params.lotId,
      oldSupId: origLotSup.id,
      altId: altSupplierId,
      altName: params.replacementSupplierName,
      altCountry: replacementCountry,
    });
    try {
      afterReport = evaluatePoTriage(runner, poRow, params.yieldConfig);
    } finally {
      runner.query(restoreCypher, {
        lotId: params.lotId,
        oldSupId: origLotSup.id,
        altId: altSupplierId,
      });
      rolledBack = true;
    }
  }

  return {
    lot_id: params.lotId,
    original_supplier_name: origLotSup.name,
    replacement_supplier_name: params.replacementSupplierName,
    replacement_country: replacementCountry,
    before: {
      check_a_verdict: beforeReport.check_a_verdict,
      check_b_status: beforeReport.check_b_status,
      effective_stake: beforeReport.exposure_paths[0]?.effective_stake ?? null,
      undisclosed_hops: beforeReport.exposure_paths[0]?.undisclosed_hops ?? 0,
      unexplained_kg: beforeReport.total_unexplained_kg,
    },
    after: {
      check_a_verdict: afterReport.check_a_verdict,
      check_b_status: afterReport.check_b_status,
      effective_stake: afterReport.exposure_paths[0]?.effective_stake ?? null,
      undisclosed_hops: afterReport.exposure_paths[0]?.undisclosed_hops ?? 0,
      unexplained_kg: afterReport.total_unexplained_kg,
    },
    rolled_back: rolledBack,
    transaction_mode: transactionMode,
  };
}

/**
 * Screens an ad-hoc supplier name or entity ID directly against the public Relate graph
 * without requiring a CSV upload or mutating the loaded BOM overlay.
 */
export function screenSingleSupplier(
  runner: CypherRunner,
  entities: SeedEntity[],
  rawQuery: string,
  options: { threshold?: number; limit?: number } = {}
): SingleSupplierScreenResult {
  const t0 = performance.now();
  const trimmed = rawQuery.trim();
  if (!trimmed) {
    return { query: "", elapsed_ms: 0, candidates: [] };
  }

  const exactById = entities.find(
    (e) => e.id.toLowerCase() === trimmed.toLowerCase()
  );
  const fuzzyHits = findCandidateEntities(trimmed, entities, {
    threshold: options.threshold,
    limit: options.limit ?? 3,
  });

  const merged = exactById
    ? [
        { entity: exactById, score: 1.0, method: "entity_id" },
        ...fuzzyHits.filter((h) => h.entity.id !== exactById.id),
      ].slice(0, options.limit ?? 3)
    : fuzzyHits;

  const candidates: SingleSupplierCandidateResult[] = merged.map((hit) => {
    const rows = runner.query<Record<string, unknown>>(
      TRACE_ENTITY_FULL_PATHS_CYPHER,
      { entityId: hit.entity.id }
    );
    const exposurePaths: OwnershipPathMatch[] = rows.map((row) => ({
      supplier_id: "QUICK-SCREEN",
      supplier_name: trimmed,
      matched_entity_id: String(row.matched_entity_id ?? hit.entity.id),
      matched_entity_name: String(row.matched_entity_name ?? hit.entity.name),
      matched_entity_en: String(row.matched_entity_en ?? hit.entity.name_en),
      matched_entity_pinyin: String(
        row.matched_entity_pinyin ?? hit.entity.name_pinyin
      ),
      matched_entity_address: String(
        row.matched_entity_address ?? hit.entity.address
      ),
      listed_entity_id: String(row.listed_entity_id ?? ""),
      listed_entity_name: String(row.listed_entity_name ?? ""),
      list_id: String(row.list_id ?? ""),
      list_name: String(row.list_name ?? ""),
      source_url: listSourceUrl(
        String(row.listed_entity_id ?? ""),
        String(row.list_id ?? ""),
        String(row.source_url ?? "")
      ),
      effective_date: String(row.effective_date ?? ""),
      fetched_at: String(row.fetched_at ?? ""),
      effective_stake: Number(row.effective_stake ?? 1),
      total_hops: Number(row.total_hops ?? 0),
      equity_hops: Number(row.equity_hops ?? 0),
      organ_bridges: Number(row.organ_bridges ?? 0),
      has_unknown_pct: Boolean(row.has_unknown_pct),
      undisclosed_hops: Number(
        row.undisclosed_hops ?? (row.has_unknown_pct ? 1 : 0)
      ),
      match_score: hit.score,
      match_method: hit.method,
      bom_hops: [],
      hops: parseOwnershipPathItems(row.ownership_path),
    }));

    const verdict: SingleSupplierCandidateResult["verdict"] = exposurePaths.some(
      (p) => p.total_hops === 0
    )
      ? "LISTED"
      : exposurePaths.length > 0
        ? "XPCC_OWNERSHIP_EXPOSURE"
        : "CLEAR";

    return {
      entity_id: hit.entity.id,
      entity_name: hit.entity.name,
      entity_name_en: hit.entity.name_en,
      entity_name_pinyin: hit.entity.name_pinyin,
      entity_address: hit.entity.address,
      entity_source: hit.entity.source,
      score: hit.score,
      method: hit.method,
      verdict,
      exposure_paths: exposurePaths,
    };
  });

  return {
    query: trimmed,
    elapsed_ms: Number((performance.now() - t0).toFixed(2)),
    candidates,
  };
}
