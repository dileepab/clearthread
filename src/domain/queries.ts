export const XPCC_ENTITY_ID = "NK-e6SjbjjwYFKG7edsDJucn4";
export const XPCC_NAME_PREFIX = "新疆生产建设兵团";
export const CBP_XPCC_WRO_URL =
  "https://www.cbp.gov/newsroom/national-media-release/cbp-issues-detention-order-cotton-products-made-xinjiang-production";

/**
 * Source link to show for one federal listing. The data keeps CBP's CSV exactly as published, but
 * that CSV links the XPCC cotton WRO row (2020-11-30) to CBP's Sept 14, 2020 release, which covers
 * five other WROs and never names XPCC. For that one row we show CBP's Dec 2, 2020 XPCC release.
 */
export function listSourceUrl(listedEntityId: string, listId: string, csvUrl: string): string {
  if (listedEntityId === XPCC_ENTITY_ID && listId === "CBP_WRO") return CBP_XPCC_WRO_URL;
  return csvUrl;
}
export const CBP_XPCC_WRO_QUOTE =
  "The WRO applies to all cotton and cotton products produced by the XPCC and its subordinate entities as well as any products that are made in whole or in part with or derived from that cotton, such as apparel, garments, and textiles.";

export const SCHEMA_STATEMENTS = [
  "CREATE INDEX legal_entity_id FOR (e:LegalEntity) ON (e.id)",
  "CREATE INDEX list_id FOR (l:List) ON (l.id)",
  "CREATE INDEX dataset_meta_id FOR (m:DatasetMeta) ON (m.id)",
] as const;

export const SEED_STATEMENTS = {
  insertMeta: `
    UNWIND $rows AS row
    CREATE (:DatasetMeta {
      id: row.id,
      uflpa_fetched_at: row.uflpa_fetched_at,
      wro_fetched_at: row.wro_fetched_at,
      wro_dataset_updated_at: row.wro_dataset_updated_at,
      c4ads_version: row.c4ads_version,
      c4ads_updated_at: row.c4ads_updated_at,
      entity_count: row.entity_count,
      ownership_edge_count: row.ownership_edge_count,
      organ_bridge_count: row.organ_bridge_count,
      listed_edge_count: row.listed_edge_count
    })
  `,
  insertLists: `
    UNWIND $rows AS row
    CREATE (:List {
      id: row.id,
      name: row.name,
      source_url: row.source_url,
      fetched_at: row.fetched_at,
      license: row.license
    })
  `,
  insertEntities: `
    UNWIND $rows AS row
    CREATE (:LegalEntity {
      id: row.id,
      name: row.name,
      name_en: row.name_en,
      name_pinyin: row.name_pinyin,
      search_name: row.search_name,
      country: row.country,
      address: row.address,
      sector: row.sector,
      source: row.source,
      is_xpcc_root: row.is_xpcc_root
    })
  `,
  insertOwnershipEdges: `
    UNWIND $rows AS row
    MATCH (child:LegalEntity {id: row.child_id})
    MATCH (parent:LegalEntity {id: row.parent_id})
    CREATE (child)-[:OWNED_BY {
      id: row.id,
      pct: row.pct,
      pct_known: row.pct_known,
      source: row.source,
      source_url: row.source_url,
      snapshot_version: row.snapshot_version
    }]->(parent)
  `,
  insertOrganBridges: `
    UNWIND $rows AS row
    MATCH (root:LegalEntity {id: row.root_id})
    MATCH (xpcc:LegalEntity {id: row.xpcc_id})
    CREATE (root)-[:SUBORDINATE_ORGAN_OF {
      derived: true,
      basis: row.basis,
      pct: 1.0,
      source: row.source,
      source_url: row.source_url,
      scope_url: row.scope_url
    }]->(xpcc)
  `,
  insertListedOnEdges: `
    UNWIND $rows AS row
    MATCH (e:LegalEntity {id: row.entity_id})
    MATCH (l:List {id: row.list_id})
    CREATE (e)-[:LISTED_ON {
      program: row.program,
      section: row.section,
      effective_date: row.effective_date,
      source_url: row.source_url,
      fetched_at: row.fetched_at
    }]->(l)
  `,
} as const;

/**
 * Check A QPP query: traces a PurchaseOrder through BOM tiers (1..6 hops)
 * to a confirmed matched LegalEntity, then traverses variable-length ownership
 * and XPCC organ bridges (0..7 hops) to a listed entity.
 */
export const CHECK_A_EXPOSURE_CYPHER = `
  MATCH bom_path = (po:PurchaseOrder {id: $po})-[:FOR_STYLE|USES|SOURCED_FROM|MADE_FROM|PRODUCED_BY]->{1,6}(s:Supplier)
  MATCH (s)-[m:CANDIDATE_MATCH {confirmed: true}]->(e:LegalEntity)
  MATCH p = (e)-[:OWNED_BY|SUBORDINATE_ORGAN_OF]->{0,7}(top:LegalEntity)
  MATCH (top)-[l:LISTED_ON]->(list:List)
  RETURN s.id AS supplier_id,
         s.raw_name AS supplier_name,
         m.score AS match_score,
         m.method AS match_method,
         e.id AS matched_entity_id,
         e.name AS matched_entity_name,
         e.name_en AS matched_entity_en,
         e.name_pinyin AS matched_entity_pinyin,
         e.address AS matched_entity_address,
         top.id AS listed_entity_id,
         top.name AS listed_entity_name,
         list.id AS list_id,
         list.name AS list_name,
         l.source_url AS source_url,
         l.effective_date AS effective_date,
         l.fetched_at AS fetched_at,
         reduce(x = 1.0, r IN relationships(p) | x * coalesce(r.pct, 1.0)) AS effective_stake,
         length(p) AS total_hops,
         size([r IN relationships(p) WHERE type(r) = 'OWNED_BY']) AS equity_hops,
         size([r IN relationships(p) WHERE type(r) = 'SUBORDINATE_ORGAN_OF']) AS organ_bridges,
         any(r IN relationships(p) WHERE type(r) = 'OWNED_BY' AND r.pct IS NULL) AS has_unknown_pct,
         size([r IN relationships(p) WHERE type(r) = 'OWNED_BY' AND r.pct IS NULL]) AS undisclosed_hops,
         bom_path,
         p AS ownership_path
  ORDER BY total_hops ASC, effective_stake DESC, list_id ASC
`;

/**
 * Lists unconfirmed candidate matches for a PO so the UI/CLI never auto-accuses
 * and marks the PO as NEEDS_REVIEW until confirmed or rejected.
 */
export const CHECK_A_CANDIDATES_CYPHER = `
  MATCH (po:PurchaseOrder {id: $po})-[:FOR_STYLE|USES|SOURCED_FROM|MADE_FROM|PRODUCED_BY]->{1,6}(s:Supplier)
        -[m:CANDIDATE_MATCH]->(e:LegalEntity)
  WITH DISTINCT s, m, e
  RETURN s.id AS supplier_id,
         s.raw_name AS supplier_name,
         s.country AS supplier_country,
         e.id AS entity_id,
         e.name AS entity_name,
         e.name_en AS entity_name_en,
         e.name_pinyin AS entity_name_pinyin,
         e.address AS entity_address,
         e.source AS entity_source,
         m.score AS score,
         m.method AS method,
         m.confirmed AS confirmed,
         coalesce(m.rejected, false) AS rejected
  ORDER BY m.score DESC, s.id ASC
`;

/**
 * Check B Quantity Reconciliation query: sums declared MADE_FROM input kg against
 * processed lot kg_out for every non-leaf lot in a PurchaseOrder.
 */
export const CHECK_B_RECONCILE_CYPHER = `
  MATCH (po:PurchaseOrder {id: $po})-[:FOR_STYLE|USES|SOURCED_FROM|MADE_FROM]->{1,6}(lot:Lot)
  MATCH (lot)-[:PRODUCED_BY]->(sup:Supplier)
  OPTIONAL MATCH (lot)-[mf:MADE_FROM]->(inLot:Lot)-[:PRODUCED_BY]->(inSup:Supplier)
  WITH DISTINCT lot, sup, mf, inLot, inSup
  WITH lot, sup,
       collect(
         CASE WHEN inLot IS NULL THEN NULL
              ELSE {
                in_lot_id: inLot.id,
                kg: mf.kg,
                origin_claim: inLot.origin_claim,
                supplier_name: inSup.raw_name
              }
         END
       ) AS raw_inputs
  WITH lot, sup, [x IN raw_inputs WHERE x IS NOT NULL] AS inputs
  WHERE lot.stage <> 'lint' OR size(inputs) > 0
  RETURN lot.id AS lot_id,
         lot.stage AS stage,
         lot.process_type AS process_type,
         lot.origin_claim AS origin_claim,
         lot.kg_out AS kg_out,
         sup.id AS supplier_id,
         sup.raw_name AS supplier_name,
         reduce(acc = 0.0, item IN inputs | acc + coalesce(item.kg, 0.0)) AS declared_input_kg,
         inputs
  ORDER BY lot.id ASC
`;

/**
 * Direct entity exposure trace over the public risk graph (for CLI `relate -d` and store inspection).
 */
export const TRACE_ENTITY_EXPOSURE_CYPHER = `
  MATCH p = (e:LegalEntity {id: $entityId})-[:OWNED_BY|SUBORDINATE_ORGAN_OF]->{0,7}(top:LegalEntity)
  MATCH (top)-[l:LISTED_ON]->(list:List)
  RETURN e.id AS entity_id,
         e.name AS entity_name,
         e.name_pinyin AS entity_pinyin,
         top.id AS listed_entity_id,
         top.name AS listed_entity_name,
         list.id AS list_id,
         list.name AS list_name,
         l.source_url AS source_url,
         reduce(x = 1.0, r IN relationships(p) | x * coalesce(r.pct, 1.0)) AS effective_stake,
         length(p) AS total_hops,
         size([r IN relationships(p) WHERE type(r) = 'OWNED_BY']) AS equity_hops,
         size([r IN relationships(p) WHERE type(r) = 'SUBORDINATE_ORGAN_OF']) AS organ_bridges,
         any(r IN relationships(p) WHERE type(r) = 'OWNED_BY' AND r.pct IS NULL) AS has_unknown_pct,
         size([r IN relationships(p) WHERE type(r) = 'OWNED_BY' AND r.pct IS NULL]) AS undisclosed_hops,
         [n IN nodes(p) | n.name] AS chain
  ORDER BY total_hops ASC, list_id ASC
`;

/**
 * Full path variant of direct entity exposure trace for Quick Supplier Screen graph rendering.
 */
export const TRACE_ENTITY_FULL_PATHS_CYPHER = `
  MATCH p = (e:LegalEntity {id: $entityId})-[:OWNED_BY|SUBORDINATE_ORGAN_OF]->{0,7}(top:LegalEntity)
  MATCH (top)-[l:LISTED_ON]->(list:List)
  RETURN e.id AS matched_entity_id,
         e.name AS matched_entity_name,
         e.name_en AS matched_entity_en,
         e.name_pinyin AS matched_entity_pinyin,
         e.address AS matched_entity_address,
         top.id AS listed_entity_id,
         top.name AS listed_entity_name,
         list.id AS list_id,
         list.name AS list_name,
         l.source_url AS source_url,
         l.effective_date AS effective_date,
         l.fetched_at AS fetched_at,
         reduce(x = 1.0, r IN relationships(p) | x * coalesce(r.pct, 1.0)) AS effective_stake,
         length(p) AS total_hops,
         size([r IN relationships(p) WHERE type(r) = 'OWNED_BY']) AS equity_hops,
         size([r IN relationships(p) WHERE type(r) = 'SUBORDINATE_ORGAN_OF']) AS organ_bridges,
         any(r IN relationships(p) WHERE type(r) = 'OWNED_BY' AND r.pct IS NULL) AS has_unknown_pct,
         size([r IN relationships(p) WHERE type(r) = 'OWNED_BY' AND r.pct IS NULL]) AS undisclosed_hops,
         p AS ownership_path
  ORDER BY total_hops ASC, effective_stake DESC, list_id ASC
`;

export const CLEAR_BOM_OVERLAY_CYPHER = `
  MATCH (n)
  WHERE n:Shipment OR n:PurchaseOrder OR n:Style OR n:Component OR n:Lot OR n:Supplier
  DETACH DELETE n
`;

export const CONFIRM_MATCH_CYPHER = `
  MATCH (s:Supplier {id: $supplierId})-[m:CANDIDATE_MATCH]->(e:LegalEntity {id: $entityId})
  SET m.confirmed = true, m.rejected = false
`;

export const REJECT_MATCH_CYPHER = `
  MATCH (s:Supplier {id: $supplierId})-[m:CANDIDATE_MATCH]->(e:LegalEntity {id: $entityId})
  SET m.confirmed = false, m.rejected = true
`;

export const RESET_MATCH_CYPHER = `
  MATCH (s:Supplier {id: $supplierId})-[m:CANDIDATE_MATCH]->(e:LegalEntity {id: $entityId})
  SET m.confirmed = false, m.rejected = false
`;

export const LIST_POS_CYPHER = `
  MATCH (ship:Shipment)-[:CONTAINS]->(po:PurchaseOrder)-[:FOR_STYLE]->(st:Style)
  RETURN po.id AS po_id,
         ship.id AS shipment_id,
         ship.dest_market AS dest_market,
         po.brand AS brand,
         po.qty_pcs AS qty_pcs,
         st.id AS style_id
  ORDER BY po.id ASC
`;

export const PO_SUPPLIERS_CYPHER = `
  MATCH (po:PurchaseOrder {id: $po})-[:FOR_STYLE|USES|SOURCED_FROM|MADE_FROM]->{1,6}(lot:Lot)-[:PRODUCED_BY]->(s:Supplier)
  WITH DISTINCT s, collect(DISTINCT lot.id) AS lot_ids, collect(DISTINCT lot.stage) AS stages
  RETURN s.id AS supplier_id,
         s.raw_name AS supplier_name,
         s.country AS supplier_country,
         lot_ids,
         stages
  ORDER BY s.id ASC
`;
