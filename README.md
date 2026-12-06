# ClearThread

**Offline UFLPA forced-labour ownership & quantity reconciliation triage for SME apparel exporters — built on embedded Relate by Neo4j.**

> **Live Demo:** https://dileepab.github.io/clearthread/ (GitHub Pages via [deploy-pages.yml](.github/workflows/deploy-pages.yml))  
> **Repository:** https://github.com/dileepab/clearthread  
> **Disclaimer:** Triage aid over dated public snapshots. Not a legal determination.

---

## The Problem & Who ClearThread Serves

Under the U.S. **Uyghur Forced Labor Prevention Act (UFLPA)**, U.S. Customs and Border Protection (CBP) detains apparel shipments at the port unless importers prove the full cotton supply chain **with lot-level quantities**. Large brands pay \$50k+/yr for cloud screening seats (Sayari, Kharon, Altana), then push documentation burdens onto **SME apparel exporters** in Sri Lanka, Bangladesh, and Vietnam.

Hidden Xinjiang Production and Construction Corps (XPCC) ownership often sits **3–5 corporate hops away** inside entities registered **outside Xinjiang** (e.g., Shandong FTZ, ≈2,600 km from Ürümqi) with Chinese-only names that spreadsheet lookups miss.

ClearThread screens a purchase order's Bill of Materials (BOM) **100% offline on the user's laptop**:
1. **Check A — Ownership Exposure Trace (Cypher QPP):** Fuzzy-matches invoice suppliers using deterministic TypeScript **pinyin (`pinyin-pro`) + character trigram** scoring (never auto-accusing until the user confirms), then traverses `OWNED_BY` equity chains + 22 documented `:SUBORDINATE_ORGAN_OF {derived: true}` XPCC division bridges via `->{0,7}` quantified path patterns with multiplicative effective stake.
2. **Check B — Quantity Reconciliation (Graph Aggregation):** Compares `required_input_kg = SUM(kg_out) / process_yield` (carded spinning `0.85–0.90`, combed `0.75–0.80`) against declared upstream `MADE_FROM {kg}` inputs to flag commingled or unexplained cotton (**never** called "mass balance", per CBP guidance).

---

## How ClearThread Uses Relate

- **Embedded Single-File Store (`store/clearthread.rl`):** Committed to the repo and inspectable directly with `relate -d store/clearthread.rl`. Powers the CLI (`npx clearthread screen ...`) and read-only MCP surface (`relate serve --database store/clearthread.rl --mcp stdio --read-only`).
- **In-Browser `:memory:` WASM (`@relate/relate-wasm@1.5.0`):** Runs inside a dedicated Web Worker with `@relate/relate-wasm/trap.js` (`isWasmTrap`) recovery.
  - **Honest architecture note:** `.rl` files rely on the Parquet codec, which the WASM build omits (`JSON` codec only). Therefore, the browser seeds the identical graph deterministically from `web/public/seed.json` (verified by `web/public/seed.sha256`) into `:memory:` `RelateDb` in ~0.4 s, while CLI and MCP open `store/clearthread.rl` directly. Both engines execute the exact same Cypher queries (`src/domain/queries.ts`).

### Graph Model

```cypher
// Private BOM layer (synthetic scenarios or user CSV; never leaves the laptop)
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

## Setup & Run (Fresh Clone, Zero API Keys)

**Prerequisites:** Node.js `>= 22`, npm, and the `relate` CLI (`v1.5.0`).

```bash
git clone https://github.com/dileepab/clearthread.git
cd clearthread
npm install
```

### 1. Browser App (60 seconds)
```bash
npm run dev
```
Open the printed local URL:
- Pick **Demo Batch (`po-batch.csv`)** or drop your own BOM CSV.
- Click **Confirm Match** on `Jinan Chuangjin Cotton Co` → watch the **5 real equity hops** (`51% → 100% → 51% → 100% → 100% = 26.01%`) + **1 dashed XPCC organ bridge** animate to XPCC (`DHS UFLPA` + `CBP WRO`).
- Inspect `PO-CT-2042` (**41.2 t** carded yarn ÷ `0.85` = **48.5 t** lint required vs **28.0 t** declared → **20.5 t unexplained cotton**, `EVIDENCE_GAP`) and `PO-CT-2043` (`CLEAR`).
- Click **Show the Cypher** to inspect or execute live read-only Cypher inside the `:memory:` WASM worker.

### 2. CLI Screening + P1 What-If & Markdown Case Export
```bash
# Screen the 3-PO batch (shows NEEDS_REVIEW until confirmed)
npx clearthread screen data/sample-boms/po-batch.csv

# Screen with confirmed top candidate + P1 What-If (begin/rollback) + Markdown vault export
npx clearthread screen data/sample-boms/po-batch.csv \
  --confirm-top \
  --what-if "PO-CT-2041:LOT-LINT-A1:Madurai Clean Cotton Ginners" \
  --export-vault ./case-vault-out
```

### 3. Direct `relate -d store/clearthread.rl` Queries (Copy-Paste)

**1) Trace the real 5-hop Jinan Chuangjin Cotton (Shandong) → XPCC chain (~26.01% stake):**
```bash
relate -d store/clearthread.rl "
MATCH p = (e:LegalEntity {id: 'NK-2SNXYZD85AWv2cZMoyTRhW'})-[:OWNED_BY|SUBORDINATE_ORGAN_OF]->{0,7}(top:LegalEntity)-[l:LISTED_ON]->(list:List)
RETURN e.name AS entity, list.name AS list, length(p) AS total_hops,
       reduce(x = 1.0, r IN relationships(p) | x * coalesce(r.pct, 1.0)) AS effective_stake,
       [n IN nodes(p) | n.name] AS chain
ORDER BY total_hops ASC
"
```

**2) Inspect all 22 derived XPCC division organ bridges:**
```bash
relate -d store/clearthread.rl "
MATCH (root:LegalEntity)-[b:SUBORDINATE_ORGAN_OF {derived: true}]->(xpcc:LegalEntity {id: 'NK-e6SjbjjwYFKG7edsDJucn4'})
RETURN root.id, root.name, b.basis
ORDER BY root.name
"
```

**3) Search cotton/textile entities in the graph by pinyin (`mian ye`):**
```bash
relate -d store/clearthread.rl "
MATCH (e:LegalEntity)
WHERE e.search_name CONTAINS 'mian ye'
RETURN e.id, e.name, e.name_pinyin, e.address
LIMIT 10
"
```

### 4. MCP Server (`.mcp.json`)
```bash
relate serve --database store/clearthread.rl --mcp stdio --read-only
```

### 5. Dual-Engine Tests & Deterministic Rebuild
```bash
npm run typecheck
npm test            # Dual-engine Vitest: @relate/relate (.rl) + @relate/relate-wasm (:memory: seed.json)
npm run build       # Production Vite bundle -> web/dist
npm run build:store # Rebuilds store/clearthread.rl & web/public/seed.json deterministically
npm run fetch:data  # Refreshes raw DHS, CBP, and OpenSanctions C4ADS snapshots into data/raw/
```

---

## Where the Data Lives

| Path | Contents |
|---|---|
| `store/clearthread.rl` | Committed single-file Relate graph (`3,032` entities, `2,891` equity edges, `22` XPCC bridges, `246` list edges) |
| `store/manifest.json` | Deterministic build stats & `seed_sha256` verification |
| `web/public/seed.json` & `seed.sha256` | JSON seed for the browser `:memory:` WASM worker |
| `data/raw/` | Cached primary DHS UFLPA HTML, CBP WRO CSV, and OpenSanctions `c4ads_xinjiang` snapshot + `sources.meta.json` |
| `data/sample-boms/` | 3 synthetic Sri Lankan apparel BOM CSVs (`a-hidden-ownership.csv`, `b-quantity-gap.csv`, `c-clean-control.csv`) + combined `po-batch.csv` |

---

## Real vs. Synthetic Data, Bridge Disclosure & Licensing

See [DATA_LICENSE.md](DATA_LICENSE.md) for full details. Application code is **MIT**; data is governed by its upstream licenses:

| Layer | Real or Synthetic | Source | License |
|---|---|---|---|
| **UFLPA Entity List** | Real | DHS (`dhs.gov/uflpa-entity-list`) | US Government Public Domain |
| **CBP WROs & Findings** | Real | CBP (`cbp.gov`) | US Government Public Domain |
| **Corporate Ownership Graph** | Real | C4ADS *Long Shadows* via OpenSanctions (`20261119132333-cbq`) | **CC BY-NC 4.0** (non-commercial) |
| **22 XPCC Organ Bridges** | Derived from real roots | Roots beginning with `新疆生产建设兵团` connected via `:SUBORDINATE_ORGAN_OF {derived: true}` | **CC BY-NC 4.0** |
| **Exporter POs, Lots & kg** | Synthetic (`synthetic: true`) | Fictional Sri Lankan exporter BOMs (linked only to real published entities) | MIT |

**CBP Dec 2, 2020 XPCC Cotton WRO Scope ([cbp.gov](https://www.cbp.gov/newsroom/national-media-release/cbp-issues-detention-order-cotton-products-made-xinjiang-production)):**
> *"The WRO applies to all cotton and cotton products produced by the XPCC and its subordinate entities as well as any products that are made in whole or in part with or derived from that cotton, such as apparel, garments, and textiles."*
