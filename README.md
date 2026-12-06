# ClearThread

**Offline UFLPA forced-labour ownership & quantity reconciliation triage for SME apparel exporters — built on embedded Relate by Neo4j.**

> **Live Zero-Install Browser Demo:** https://clearthread-eta.vercel.app/ (static Vite + `:memory:` Relate WASM Web Worker)  
> **Repository:** https://github.com/dileepab/clearthread  
> **Disclaimer:** Triage aid over dated public snapshots. Not a legal determination.

---

## Use case

Under the U.S. **Uyghur Forced Labor Prevention Act (UFLPA)**, U.S. Customs and Border Protection (CBP) detains apparel shipments at port unless importers prove the full cotton supply chain **with lot-level quantities**. Large brands pay \$50k+/yr for enterprise cloud screening seats (Sayari, Kharon, Altana) and push strict documentation demands onto **SME apparel exporters** in Sri Lanka, Bangladesh, and Vietnam who cannot afford enterprise SaaS or upload confidential supplier BOMs to external clouds.

Two connected graph problems hide inside every purchase order:
1. **Multi-hop ownership exposure:** Xinjiang Production and Construction Corps (XPCC) equity often sits **3–5 corporate hops away** inside subsidiaries registered **outside Xinjiang** (e.g., Shandong FTZ, ≈2,600 km from Ürümqi) with Chinese-only names that flat spreadsheet lookups miss.
2. **Lot-level quantity reconciliation:** Even when named suppliers appear clean, CBP requires proving that declared upstream lint purchases physically account for finished yarn and fabric outputs after spinning waste (**quantity reconciliation**, never mixed "mass balance" allocation).

ClearThread screens a purchase order's Bill of Materials (BOM) **100% offline on the user's laptop**:
- **Check A — Ownership Exposure Trace (Cypher QPP):** Fuzzy-matches invoice suppliers using deterministic TypeScript **pinyin (`pinyin-pro`) + character trigram** scoring (never auto-accusing until the user confirms), then traverses `:OWNED_BY` equity chains + 22 documented `:SUBORDINATE_ORGAN_OF {derived: true}` XPCC division bridges via `->{0,7}` quantified path patterns with multiplicative effective stake (`reduce()`).
- **Check B — Quantity Reconciliation (Graph Aggregation):** Compares `required_input_kg = SUM(kg_out) / process_yield` (carded spinning `0.85–0.90`, combed `0.75–0.80`) against declared upstream `:MADE_FROM {kg}` inputs to flag unexplained cotton gaps.
- **Counterfactual What-If & Markdown Vault Export:** Simulates supplier swaps via Relate `begin() / rollback()` transactions and exports auditable case folders in Relate's native `--snapshot-format markdown` vault format.

---

## How it uses Relate

- **Mode:** **single file** (`store/clearthread.rl` for CLI, Node.js, and read-only MCP) + **in memory** (`@relate/relate-wasm@1.5.0` in a browser Web Worker) + **directory / markdown vault** (`--export-vault` case exports).
- **Why this mode:**
  - `store/clearthread.rl` (**single file**, committed to Git) packages `3,032` real entities, `2,891` equity relationships, `22` XPCC organ bridges, `246` federal list citations, and the 3-PO demo batch into one self-contained artifact judges can query immediately via `relate -d store/clearthread.rl` or serve to AI agents via `relate serve --database store/clearthread.rl --mcp stdio --read-only`.
  - `@relate/relate-wasm` (**in memory**, inside a dedicated Web Worker with `isWasmTrap` recovery) runs the exact same Cypher queries client-side with zero backend so an exporter's private CSV BOM never leaves their browser tab. **Honest codec note:** `.rl` files rely on the Parquet snapshot codec, which the WASM build omits (`JSON` codec only); therefore the browser deterministically seeds `:memory:` `RelateDb` from `web/public/seed.json` (verified by `web/public/seed.sha256`).
  - `--snapshot-format markdown` (**directory vault** via `--export-vault`) writes `<Label>/<key>.md` notes with `[[Label/key]]` wikilinks that open natively in both Obsidian and `relate -d ./case-vault-out`.
- **What the graph models:**

```cypher
// Private BOM layer (pre-seeded demo batch or user CSV; never leaves the laptop)
(:Shipment {id, dest_market})-[:CONTAINS]->(:PurchaseOrder {id, brand, qty_pcs})
(:PurchaseOrder)-[:FOR_STYLE]->(:Style {id})-[:USES {kg_per_pc}]->(:Component {id, kind})
(:Component)-[:SOURCED_FROM {kg}]->(:Lot {id, stage, process_type, kg_out, origin_claim})
(:Lot)-[:MADE_FROM {kg}]->(:Lot)
(:Lot)-[:PRODUCED_BY]->(:Supplier {id, raw_name, country, synthetic: true})

// Human-in-the-loop matching (never auto-accuses)
(:Supplier)-[:CANDIDATE_MATCH {score, method, confirmed}]->(:LegalEntity)

// Public risk layer (real DHS/CBP/C4ADS snapshots)
(:LegalEntity {id, name, name_en, name_pinyin, search_name, country, address, source})
(:LegalEntity)-[:OWNED_BY {pct, source, source_url}]->(:LegalEntity)
(:LegalEntity)-[:SUBORDINATE_ORGAN_OF {derived: true, basis, pct: 1.0, source_url}]->(:LegalEntity {id: 'NK-e6SjbjjwYFKG7edsDJucn4'})
(:LegalEntity)-[:LISTED_ON {program, section, effective_date, source_url, fetched_at}]->(:List {id: 'DHS_UFLPA' | 'CBP_WRO'})
```

---

## Setup and run

**Prerequisites:** Node.js `>= 22` and `npm` (optional: `relate` CLI `v1.5.0` for direct `.rl` / MCP inspection; zero API keys required).

### Try in 60 seconds (No Install)
Open **https://clearthread-eta.vercel.app/**:
1. On `PO-CT-2041`, click **Confirm Match** on `Jinan Chuangjin Cotton Co` → watch the **5 real equity hops** (`51% → 100% → 51% → 100% → 100% = 26.01%`) + **1 dashed XPCC organ bridge** animate to XPCC (`DHS UFLPA` + `CBP WRO`).
2. Click **Simulate Supplier Swap (What-If)** to test replacing the flagged lint supplier cleanly.
3. Select `PO-CT-2042` (**41.2 t** carded yarn ÷ `0.85` = **48.5 t** lint required vs **28.0 t** declared → **20.5 t unexplained cotton**, `EVIDENCE_GAP`) and `PO-CT-2043` (`CLEAR`), or click **Show the Cypher** to run live Cypher against the in-browser `:memory:` WASM graph.

### Run Locally from a Fresh Clone
```bash
git clone https://github.com/dileepab/clearthread.git
cd clearthread
npm install
npm run dev
```

### CLI Screening, Transactional What-If & Relate Markdown Vault Export
```bash
# Screen the 3-PO batch (stays NEEDS_REVIEW until candidate matches are confirmed)
npx clearthread screen data/sample-boms/po-batch.csv

# Confirm top candidate + run begin()/rollback() What-If swap + export Relate Markdown Vault
npx clearthread screen data/sample-boms/po-batch.csv \
  --confirm-top \
  --what-if "PO-CT-2041:LOT-LINT-A1:Madurai Clean Cotton Ginners" \
  --export-vault ./case-vault-out

# Query the exported Markdown Vault directly with Relate!
relate --snapshot-format markdown --markdown-body-properties body -d ./case-vault-out \
  "MATCH (po:PurchaseOrder)-[:HAS_SUPPLIER]->(s:Supplier) RETURN po.name, po.check_a_verdict, s.raw_name"
```

### Direct `relate -d store/clearthread.rl` Queries (Copy-Paste)

**1) Trace the real 5-hop Jinan Chuangjin Cotton (Shandong) → XPCC chain (`6` total hops, ~26.01% stake):**
```bash
relate -d store/clearthread.rl "
MATCH p = (e:LegalEntity {id: 'NK-2SNXYZD85AWv2cZMoyTRhW'})-[:OWNED_BY|SUBORDINATE_ORGAN_OF]->{0,7}(top:LegalEntity)
MATCH (top)-[:LISTED_ON]->(list:List)
RETURN e.name AS entity, list.name AS list, length(p) AS total_hops,
       reduce(x = 1.0, r IN relationships(p) | x * coalesce(r.pct, 1.0)) AS effective_stake,
       [n IN nodes(p) | n.name] AS chain
ORDER BY total_hops ASC, list ASC
"
```

**2) Trace pre-seeded demo `PO-CT-2041` end-to-end from PurchaseOrder to XPCC:**
```bash
relate -d store/clearthread.rl "
MATCH (po:PurchaseOrder {id: 'PO-CT-2041'})-[:FOR_STYLE|USES|SOURCED_FROM|MADE_FROM|PRODUCED_BY]->{1,6}(s:Supplier)
      -[:CANDIDATE_MATCH {confirmed: true}]->(e:LegalEntity)
MATCH p = (e)-[:OWNED_BY|SUBORDINATE_ORGAN_OF]->{0,7}(top:LegalEntity)-[:LISTED_ON]->(list:List)
RETURN po.id, s.raw_name, e.name, top.name, list.name
"
```

**3) Inspect all 22 derived XPCC division organ bridges:**
```bash
relate -d store/clearthread.rl "
MATCH (root:LegalEntity)-[b:SUBORDINATE_ORGAN_OF {derived: true}]->(xpcc:LegalEntity {id: 'NK-e6SjbjjwYFKG7edsDJucn4'})
RETURN root.id, root.name, b.basis
ORDER BY root.name
"
```

**4) Search cotton/textile entities in the graph by pinyin (`mian ye`):**
```bash
relate -d store/clearthread.rl "
MATCH (e:LegalEntity)
WHERE e.search_name CONTAINS 'mian ye'
RETURN e.id, e.name, e.name_pinyin, e.address
LIMIT 10
"
```

### MCP Server (`.mcp.json`)
```bash
relate serve --database store/clearthread.rl --mcp stdio --read-only
```

### Dual-Engine Tests & Deterministic Rebuild
```bash
npm run typecheck
npm test            # Dual-engine Vitest: @relate/relate (.rl) + @relate/relate-wasm (:memory: seed.json) + Markdown Vault
npm run build       # Production Vite bundle -> web/dist
npm run build:store # Rebuilds store/clearthread.rl & web/public/seed.json deterministically
npm run fetch:data  # Refreshes raw DHS, CBP, and OpenSanctions C4ADS snapshots into data/raw/
```

---

## Where the data lives

| Path | Contents |
|---|---|
| `store/clearthread.rl` | Committed single-file Relate graph (`3,032` entities, `2,891` equity edges, `22` XPCC bridges, `246` list edges + pre-seeded 3-PO demo batch) |
| `store/manifest.json` | Deterministic build stats & `seed_sha256` verification |
| `web/public/seed.json` & `seed.sha256` | JSON seed for the browser `:memory:` WASM worker |
| `data/raw/` | Cached primary DHS UFLPA HTML, CBP WRO CSV, and OpenSanctions `c4ads_xinjiang` snapshot + `sources.meta.json` |
| `data/sample-boms/` | 3 synthetic Sri Lankan apparel BOM CSVs (`a-hidden-ownership.csv`, `b-quantity-gap.csv`, `c-clean-control.csv`) + combined `po-batch.csv` |

---

## Real vs. Synthetic Data, Bridge Disclosure & Licensing

See [DATA_LICENSE.md](DATA_LICENSE.md) for full details. Application code is **MIT** ([LICENSE](LICENSE)); data is governed by its upstream licenses:

| Layer | Real or Synthetic | Source | License |
|---|---|---|---|
| **UFLPA Entity List** | Real | DHS (`dhs.gov/uflpa-entity-list`) | US Government Public Domain |
| **CBP WROs & Findings** | Real | CBP (`cbp.gov`) | US Government Public Domain |
| **Corporate Ownership Graph** | Real | C4ADS *Long Shadows* via OpenSanctions (`20261119132333-cbq`) | **CC BY-NC 4.0** (non-commercial) |
| **22 XPCC Organ Bridges** | Derived from real roots | Roots beginning with `新疆生产建设兵团` connected via `:SUBORDINATE_ORGAN_OF {derived: true}` | **CC BY-NC 4.0** |
| **Exporter POs, Lots & kg** | Synthetic (`synthetic: true`) | Fictional Sri Lankan exporter BOMs (linked only to real published entities) | MIT |

**CBP Dec 2, 2020 XPCC Cotton WRO Scope ([cbp.gov](https://www.cbp.gov/newsroom/national-media-release/cbp-issues-detention-order-cotton-products-made-xinjiang-production)):**
> *"The WRO applies to all cotton and cotton products produced by the XPCC and its subordinate entities as well as any products that are made in whole or in part with or derived from that cotton, such as apparel, garments, and textiles."*
