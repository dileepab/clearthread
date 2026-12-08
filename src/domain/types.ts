export interface SeedMeta {
  id: string;
  uflpa_fetched_at: string;
  wro_fetched_at: string;
  wro_dataset_updated_at: string;
  c4ads_version: string;
  c4ads_updated_at: string;
  entity_count: number;
  ownership_edge_count: number;
  organ_bridge_count: number;
  listed_edge_count: number;
}

export interface SeedList {
  id: string;
  name: string;
  source_url: string;
  fetched_at: string;
  license: string;
}

export interface SeedEntity {
  id: string;
  name: string;
  name_en: string;
  name_pinyin: string;
  search_name: string;
  country: string;
  address: string;
  sector: string;
  source: string;
  is_xpcc_root: boolean;
}

export interface SeedOwnershipEdge {
  id: string;
  child_id: string;
  parent_id: string;
  pct: number | null;
  pct_known: boolean;
  source: string;
  source_url: string;
  snapshot_version: string;
}

export interface SeedOrganBridge {
  id: string;
  root_id: string;
  xpcc_id: string;
  basis: string;
  source: string;
  source_url: string;
  scope_url: string;
}

export interface SeedListedOnEdge {
  entity_id: string;
  list_id: string;
  program: string;
  section: string;
  effective_date: string;
  source_url: string;
  fetched_at: string;
}

export interface SeedPayload {
  meta: SeedMeta;
  lists: SeedList[];
  entities: SeedEntity[];
  ownershipEdges: SeedOwnershipEdge[];
  organBridges: SeedOrganBridge[];
  listedOnEdges: SeedListedOnEdge[];
}

export type VerdictTier =
  | "LISTED"
  | "XPCC_OWNERSHIP_EXPOSURE"
  | "NEEDS_REVIEW"
  | "CLEAR";

export type CheckBStatus = "EVIDENCE_GAP" | "RECONCILED";

export type ProcessType = "carded" | "combed" | "knitting" | "ginning";

export interface YieldConfig {
  carded: number;
  combed: number;
  knitting: number;
}

export interface BomCsvRow {
  shipment_id: string;
  dest_market: string;
  po_id: string;
  brand: string;
  qty_pcs: number;
  style_id: string;
  component_id: string;
  component_kind: string;
  lot_id: string;
  stage: "fabric" | "yarn" | "lint";
  process_type: ProcessType;
  feeds_lot_id: string;
  kg_out: number;
  kg_supplied: number;
  origin_claim: string;
  supplier_id: string;
  supplier_name: string;
  supplier_country: string;
}

export interface CandidateMatchItem {
  supplier_id: string;
  supplier_name: string;
  supplier_country: string;
  entity_id: string;
  entity_name: string;
  entity_name_en: string;
  entity_name_pinyin: string;
  entity_address: string;
  entity_source: string;
  score: number;
  method: string;
  confirmed: boolean;
  rejected?: boolean;
}

export interface OwnershipHopNode {
  id: string;
  name: string;
  name_en: string;
  name_pinyin: string;
  address: string;
  is_xpcc_root: boolean;
}

export interface OwnershipHopEdge {
  type: "OWNED_BY" | "SUBORDINATE_ORGAN_OF";
  from_id: string;
  to_id: string;
  pct: number | null;
  pct_known: boolean;
  derived: boolean;
  basis?: string;
  source: string;
  source_url: string;
  scope_url?: string;
}

export interface BomPathNode {
  label: "PurchaseOrder" | "Style" | "Component" | "Lot" | "Supplier";
  id: string;
  title: string;
  subtitle: string;
}

export interface BomPathEdge {
  type: string;
  label: string;
  sublabel: string;
}

export interface BomPathHop {
  from: BomPathNode;
  edge: BomPathEdge;
  to: BomPathNode;
}

export interface OwnershipPathMatch {
  supplier_id: string;
  supplier_name: string;
  matched_entity_id: string;
  matched_entity_name: string;
  matched_entity_en: string;
  matched_entity_pinyin: string;
  matched_entity_address: string;
  listed_entity_id: string;
  listed_entity_name: string;
  list_id: string;
  list_name: string;
  source_url: string;
  effective_date: string;
  fetched_at: string;
  effective_stake: number;
  total_hops: number;
  equity_hops: number;
  organ_bridges: number;
  has_unknown_pct: boolean;
  undisclosed_hops: number;
  match_score?: number;
  match_method?: string;
  bom_hops?: BomPathHop[];
  hops: Array<{
    from: OwnershipHopNode;
    edge: OwnershipHopEdge;
    to: OwnershipHopNode;
  }>;
}

export interface LotReconciliationItem {
  lot_id: string;
  stage: string;
  process_type: string;
  origin_claim: string;
  supplier_id: string;
  supplier_name: string;
  kg_out: number;
  process_yield: number;
  yield_source: string;
  required_input_kg: number;
  declared_input_kg: number;
  unexplained_kg: number;
  status: CheckBStatus;
  inputs: Array<{
    in_lot_id: string;
    kg: number;
    origin_claim: string;
    supplier_name: string;
  }>;
}

export interface PoTriageReport {
  po_id: string;
  shipment_id: string;
  dest_market: string;
  brand: string;
  qty_pcs: number;
  style_id: string;
  check_a_verdict: VerdictTier;
  check_b_status: CheckBStatus;
  overall_flagged: boolean;
  exposure_paths: OwnershipPathMatch[];
  unconfirmed_candidates: CandidateMatchItem[];
  rejected_candidates: CandidateMatchItem[];
  reconciliation_lots: LotReconciliationItem[];
  total_required_input_kg: number;
  total_declared_input_kg: number;
  total_unexplained_kg: number;
  suppliers: Array<{
    supplier_id: string;
    supplier_name: string;
    supplier_country: string;
    lot_ids: string[];
    stages: string[];
  }>;
}

export interface WhatIfDiffReport {
  lot_id: string;
  original_supplier_name: string;
  replacement_supplier_name: string;
  replacement_country: string;
  before: {
    check_a_verdict: VerdictTier;
    check_b_status: CheckBStatus;
    effective_stake: number | null;
    undisclosed_hops: number;
    unexplained_kg: number;
  };
  after: {
    check_a_verdict: VerdictTier;
    check_b_status: CheckBStatus;
    effective_stake: number | null;
    undisclosed_hops: number;
    unexplained_kg: number;
  };
  rolled_back: boolean;
  transaction_mode: "relate-begin-rollback" | "wasm-ephemeral-clone";
}

export interface SingleSupplierCandidateResult {
  entity_id: string;
  entity_name: string;
  entity_name_en: string;
  entity_name_pinyin: string;
  entity_address: string;
  entity_source: string;
  score: number;
  method: string;
  verdict: "LISTED" | "XPCC_OWNERSHIP_EXPOSURE" | "CLEAR";
  exposure_paths: OwnershipPathMatch[];
}

export interface SingleSupplierScreenResult {
  query: string;
  elapsed_ms: number;
  candidates: SingleSupplierCandidateResult[];
}
