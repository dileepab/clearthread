# ClearThread

**Offline UFLPA forced-labour ownership & quantity reconciliation triage for SME apparel exporters — built on embedded Relate by Neo4j.**

A Sri Lankan T-shirt exporter buys yarn spun from Chinese cotton. ClearThread shows, on the exporter's own laptop, whether the Xinjiang Production and Construction Corps (XPCC, a state-run paramilitary conglomerate on the U.S. UFLPA Entity List) sits in a supplier's ownership chain, and whether the declared cotton quantities add up.

[![Live Demo](https://img.shields.io/badge/Live_WASM_Demo-clearthread--eta.vercel.app-0f4c5c?style=flat-square)](https://clearthread-eta.vercel.app/)
[![Relate by Neo4j](https://img.shields.io/badge/Relate_by_Neo4j-v1.5.0_%7C_CLI_1.6.0_tested-018bff?style=flat-square)](https://github.com/relatedb/relate)
[![Modes](https://img.shields.io/badge/Modes-.rl_%7C_:memory:_WASM_%7C_Markdown_Vault_%7C_MCP-0f766e?style=flat-square)](#how-it-uses-relate)
[![License: MIT](https://img.shields.io/badge/Code_License-MIT-16a34a?style=flat-square)](LICENSE)

> **Live Zero-Install Browser Demo:** https://clearthread-eta.vercel.app/ (static Vite + `:memory:` Relate WASM Web Worker)  
> **Demo Video (1:38):** https://www.youtube.com/watch?v=zRnnaq9EjKc  
> **Repository:** https://github.com/dileepab/clearthread  
> **Verify Every Claim & Control Benchmark:** [`CLAIMS.md`](CLAIMS.md) · [`controls/RESULTS.md`](controls/RESULTS.md) (`12/12` hand-written control cases, 9 that must be flagged and 3 that must stay clear, pass with identical results on Node `.rl` & WASM `:memory:`)  
> **Disclaimer:** Triage aid over dated public snapshots. Not a legal determination.

![ClearThread — Private BOM joined to a public XPCC exposure path (5 equity hops + 1 derived organ link, 26.01%)](docs/hero-connected-graph.png)

---

## Use case

Under the U.S. **Uyghur Forced Labor Prevention Act (UFLPA)**, goods made wholly or in part in Xinjiang, or by an entity on the UFLPA Entity List, are presumed to be made with forced labour and are barred from import. U.S. Customs and Border Protection (CBP) can detain such shipments, and *"It is the importer's responsibility to know its supply chain"* ([CBP UFLPA FAQ](https://www.cbp.gov/trade/programs-administration/forced-labor/faqs-uflpa-enforcement)). Importers push that tracing work down to their suppliers, including **SME apparel exporters** in Sri Lanka, Bangladesh and Vietnam, who often cannot justify an enterprise screening platform (such as Sayari, Kharon or Altana) and do not want to upload confidential supplier lists to an outside cloud.

Two connected graph problems hide inside every purchase order:
1. **Multi-hop ownership exposure:** an invoice names *"Jinan Chuangjin Cotton Co"*, a company registered in Shandong, ≈2,600 km from Ürümqi. Checking that name against the DHS UFLPA Entity List finds nothing. The exposure shows only in the Chinese corporate registry: the company's direct parent is 新疆生产建设兵团第四师创锦棉业有限公司 ("XPCC 4th Division Chuangjin Cotton"), and the chain continues through 4 more equity hops and 1 derived organ link to XPCC itself. ClearThread follows that chain in the graph and gives an auditor what a name hit cannot: every hop, the effective stake (≈26%), and a source record for each edge.
2. **Lot-level quantity reconciliation:** CBP asks importers to trace every production stage back to the origin of the raw materials. ClearThread adds a quantity cross-check: do the declared upstream lint purchases actually cover the yarn and fabric produced, after spinning waste? (Per-lot **quantity reconciliation**, not a mixed "mass balance" allocation.)

ClearThread screens a purchase order's Bill of Materials (BOM) **100% offline on the user's laptop**:
- **Check A — Connected BOM-to-Ownership Exposure Trace (Cypher QPP):** Fuzzy-matches invoice suppliers using deterministic TypeScript **pinyin (`pinyin-pro`) + character trigram** scoring (never auto-accusing until the user confirms), then joins private BOM tiers (`:PurchaseOrder → :Style → :Component → :Lot → :Supplier`) directly into `:OWNED_BY` equity chains + 22 documented `:SUBORDINATE_ORGAN_OF {derived: true}` XPCC division bridges via `->{0,7}` quantified path patterns with multiplicative effective stake (`reduce()`), reporting rigorous upper bounds (`≤`) whenever an intermediate filing has an undisclosed equity `%`.
- **Check B — Quantity Reconciliation (Graph Aggregation):** Compares `required_input_kg = SUM(kg_out) / process_yield` (carded spinning `0.85–0.90`, combed `0.75–0.80`) against declared upstream `:MADE_FROM {kg}` inputs to flag unexplained cotton gaps.
- **CSV-Free Quick Supplier Screen, Counterfactual What-If & Markdown Vault Export:** Lets analysts look up any Chinese/English/Pinyin company name without a CSV, simulates supplier swaps (CLI: a real Relate `begin()` / `rollback()` transaction in `@relate/relate`; browser: `@relate/relate-wasm@1.5.0` has no transaction API, so the swap deletes and then restores the edge), and exports auditable case folders in Relate's native `--snapshot-format markdown` vault format.

---

## How it uses Relate

- **Mode:** **single file** (`store/clearthread.rl` for CLI, Node.js, and read-only MCP) + **in memory** (`@relate/relate-wasm@1.5.0` in a browser Web Worker) + **directory / markdown vault** (`--export-vault` case exports).
- **Why this mode:**
  - `store/clearthread.rl` (**single file**, committed to Git) packages `3,032` real entities, `2,891` equity relationships, `22` XPCC organ bridges, `246` federal list citations, and the 3-PO demo batch into one self-contained artifact judges can query immediately via `relate -d store/clearthread.rl --read-only` or serve to AI agents via `relate serve --database store/clearthread.rl --mcp stdio --read-only`.
  - `@relate/relate-wasm` (**in memory**, inside a dedicated Web Worker with `isWasmTrap` recovery) runs the exact same Cypher queries client-side with zero backend so an exporter's private CSV BOM never leaves their browser tab. **Honest codec note:** `.rl` files rely on the Parquet snapshot codec, which the WASM build omits (`JSON` codec only); therefore the browser deterministically seeds `:memory:` `RelateDb` from `web/public/seed.json` (its SHA-256 is recorded in `web/public/seed.sha256` and checked by `npm test`).
  - `--snapshot-format markdown` (**directory vault** via `--export-vault`) writes `<Label>/<key>.md` notes with `[[Label/key]]` wikilinks that open natively in both Obsidian and `relate --snapshot-format markdown --markdown-body-properties body -d ./case-vault-out`.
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

**Prerequisites:** Node.js `>= 22` and `npm`; zero API keys. Optional: the `relate` CLI for direct `.rl` / MCP inspection ([install guide](https://relatedb.ai/docs/get-started/install/)). The npm packages are pinned to `1.5.0`; every copy-paste `relate` query below was tested with relate CLI `1.5.0` and `1.6.0`.

> **Pass `--read-only` whenever you open `store/clearthread.rl` with the relate CLI.** relate `1.6.0` upgrades a store in place to a newer snapshot format when it opens it for writing, and the pinned `@relate/relate@1.5.0` (used by `npx clearthread` and `npm test`) cannot read the upgraded file. If that happens, `git checkout store/clearthread.rl` restores it.

### Try in 60 seconds (No Install)
Open **https://clearthread-eta.vercel.app/**:
1. On `PO-CT-2041`, click **Confirm Match** on `Jinan Chuangjin Cotton Co` → watch **one connected graph traversal** join the private BOM (`PO-CT-2041 → STYLE-TEE-01 → LOT-YARN-A1 → LOT-LINT-A1 → SUP-JINAN`) directly into **5 real equity hops** (`51% → 100% → 51% → 100% → 100% = 26.01%`) + **1 dashed XPCC organ bridge** to XPCC (`DHS UFLPA` + `CBP WRO`).
2. Try **Quick Screen Any Supplier (No CSV Required)** at the top: click **Hangzhou Tianhe Cotton** (Zhejiang, ~3,230 km from Ürümqi → 5 equity hops + 1 organ link to XPCC), **Aksu Yongheng Cotton** (2 parallel paths, `≤ 51.26% (1 hop undisclosed %)` upper-bound stake), or **Huyanghe Huafu Hongsheng** (direct DHS UFLPA `LISTED`), or type any Chinese/Pinyin/English supplier name.
3. Click **Simulate Supplier Swap (What-If)** on `PO-CT-2041`, inspect `PO-CT-2042` (**41.2 t** carded yarn ÷ `0.85` = **48.5 t** lint required vs **28.0 t** declared → **20.5 t unexplained cotton**, `EVIDENCE_GAP`) and `PO-CT-2043` (`CLEAR`), or click **Show the Cypher** to run live Cypher against `:memory:` Relate WASM.

### Run Locally from a Fresh Clone
```bash
git clone https://github.com/dileepab/clearthread.git
cd clearthread
npm install
npm run dev
```

### CLI Screening, Single-Supplier Lookup, Transactional What-If & Relate Markdown Vault Export
```bash
# Ad-hoc single-supplier lookup (deduplicates parallel paths & reports <= upper bounds on undisclosed %)
npx clearthread lookup "Aksu Yongheng Cotton Industry"
npx clearthread lookup "Hangzhou Tianhe Cotton"

# Screen the 3-PO batch (stays NEEDS_REVIEW until candidate matches are confirmed)
npx clearthread screen data/sample-boms/po-batch.csv

# Confirm top candidate + run begin()/rollback() What-If swap + export Relate Markdown Vault
npx clearthread screen data/sample-boms/po-batch.csv \
  --confirm-top \
  --what-if "PO-CT-2041:LOT-LINT-A1:Fictional Madurai Clean Ginners (Demo)" \
  --export-vault ./case-vault-out
# (the export replaces ./case-vault-out each time; the folder must be new, empty or an earlier ClearThread vault)

# Query the exported Markdown Vault directly with Relate!
# (relate 1.6.0 upgrades the vault's .relate/ index in place; re-export before opening it with relate 1.5.0)
relate --snapshot-format markdown --markdown-body-properties body -d ./case-vault-out \
  "MATCH (po:PurchaseOrder)-[:HAS_SUPPLIER]->(s:Supplier) RETURN po.name, po.check_a_verdict, s.raw_name"
```

### Direct `relate -d store/clearthread.rl` Queries (Copy-Paste)

**1) Trace Jinan Chuangjin Cotton (Shandong) → XPCC (5 equity hops + 1 derived organ link = `6` hops, ~26.01% stake):**
```bash
relate -d store/clearthread.rl --read-only "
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
relate -d store/clearthread.rl --read-only "
MATCH (po:PurchaseOrder {id: 'PO-CT-2041'})-[:FOR_STYLE|USES|SOURCED_FROM|MADE_FROM|PRODUCED_BY]->{1,6}(s:Supplier)
      -[:CANDIDATE_MATCH {confirmed: true}]->(e:LegalEntity)
MATCH p = (e)-[:OWNED_BY|SUBORDINATE_ORGAN_OF]->{0,7}(top:LegalEntity)-[:LISTED_ON]->(list:List)
RETURN po.id, s.raw_name, e.name, top.name, list.name
"
```

**3) Inspect all 22 derived XPCC division organ bridges:**
```bash
relate -d store/clearthread.rl --read-only "
MATCH (root:LegalEntity)-[b:SUBORDINATE_ORGAN_OF {derived: true}]->(xpcc:LegalEntity {id: 'NK-e6SjbjjwYFKG7edsDJucn4'})
RETURN root.id, root.name, b.basis
ORDER BY root.name
"
```

**4) Search cotton/textile entities in the graph by pinyin (`mian ye`):**
```bash
relate -d store/clearthread.rl --read-only "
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
Example agent MCP session over `store/clearthread.rl`:
- **Prompt:** *"Which cotton companies in `clearthread.rl` trace to XPCC in 4 or more hops, even though neither their name nor their registered address mentions Xinjiang or the XPCC?"*
- **MCP Cypher query** (drops any company whose name or address contains `新疆`, `兵团` or one of the listed Xinjiang place names):
  ```cypher
  MATCH p = (e:LegalEntity)-[:OWNED_BY|SUBORDINATE_ORGAN_OF]->{4,7}(xpcc:LegalEntity {id: 'NK-e6SjbjjwYFKG7edsDJucn4'})
  WHERE e.address <> '' AND (e.name CONTAINS '棉' OR e.sector CONTAINS '棉')
    AND NOT any(x IN ['新疆','兵团','乌鲁木齐','伊宁','伊犁','奎屯','石河子','阿克苏','阿拉尔','喀什','图木舒克','五家渠','北屯','铁门关','双河','可克达拉','昆玉','胡杨河','库尔勒','博乐','昌吉','哈密','吐鲁番','克拉玛依','塔城','阿勒泰','和田','霍城'] WHERE e.address CONTAINS x OR e.name CONTAINS x)
  RETURN e.name AS company, e.address AS registered_address, min(length(p)) AS min_hops
  ORDER BY min_hops DESC, company ASC LIMIT 5
  ```
- **Result** (same on relate `1.5.0` and `1.6.0`): 4 companies, all registered outside Xinjiang under names that give no hint of it — `杭州伊河棉业有限公司` (Hangzhou, 6 total hops), `杭州天河棉花销售有限公司` (Hangzhou, 6), `济南创锦棉业有限公司` (Jinan, Shandong, 6) and `山东永安棉制品有限公司` (Zhangqiu, Shandong, 4).

### Dual-Engine Tests, Control Benchmark & Reproducible Rebuild
```bash
npm run typecheck
npm test                   # Dual-engine Vitest: @relate/relate (.rl) + @relate/relate-wasm (:memory:) + 12-case control benchmark
npm run benchmark:controls # Re-runs the 12 hand-written regression control cases on both engines -> controls/RESULTS.md
npm run build              # Production Vite bundle -> web/dist
npm run build:store        # Rebuilds store/clearthread.rl (same graph; Relate's internal file names differ, so git shows it changed) & web/public/seed.json (byte-identical)
npm run fetch:data         # Refreshes raw DHS, CBP and OpenSanctions C4ADS snapshots into data/raw/ (pulls the latest versions, so counts and results can change)
```

---

## Where the data lives

| Path | Contents |
|---|---|
| `store/clearthread.rl` | Committed single-file Relate graph (`3,032` entities, `2,891` equity edges, `22` XPCC bridges, `246` list edges + pre-seeded 3-PO demo batch) |
| `store/manifest.json` | Build stats (counts, Node load time) & `seed_sha256` |
| `web/public/seed.json` & `seed.sha256` | JSON seed for the browser `:memory:` WASM worker |
| `data/raw/` | Cached primary DHS UFLPA HTML, CBP WRO CSV, and OpenSanctions `c4ads_xinjiang` snapshot + `sources.meta.json` |
| `data/sample-boms/` | 3 synthetic Sri Lankan apparel BOM CSVs (`a-hidden-ownership.csv`, `b-quantity-gap.csv`, `c-clean-control.csv`) + combined `po-batch.csv` |
| `controls/RESULTS.md` | 12 hand-written control cases (9 must-flag, 3 must-clear): `12/12` pass with identical results on both engines |
| `CLAIMS.md` | Claim-by-claim verification ledger mapping every statistic and feature to reproducible commands and primary sources |

---

## Real vs. Synthetic Data, Bridge Disclosure & Licensing

See [DATA_LICENSE.md](DATA_LICENSE.md) for full details. Application code is **MIT** ([LICENSE](LICENSE)); data is governed by its upstream licenses:

| Layer | Real or Synthetic | Source | License |
|---|---|---|---|
| **UFLPA Entity List** | Real | DHS (`dhs.gov/uflpa-entity-list`) | US Government Public Domain |
| **CBP WROs & Findings** | Real (rows with Status `Active` only; see [`CLAIMS.md`](CLAIMS.md) limit 7) | CBP (`cbp.gov`) | US Government Public Domain |
| **Corporate Ownership Graph** | Real | C4ADS *Long Shadows* via OpenSanctions (`20261119132333-cbq`) | **CC BY-NC 4.0** (non-commercial) |
| **22 XPCC Organ Bridges** | Derived from real roots | Roots beginning with `新疆生产建设兵团` connected via `:SUBORDINATE_ORGAN_OF {derived: true}` | **CC BY-NC 4.0** |
| **Exporter POs, Lots & kg** | Synthetic (`synthetic: true`) | Fictional Sri Lankan exporter BOMs (linked only to real published entities) | MIT |

**CBP Dec 2, 2020 XPCC Cotton WRO Scope ([cbp.gov](https://www.cbp.gov/newsroom/national-media-release/cbp-issues-detention-order-cotton-products-made-xinjiang-production)):**
> *"The WRO applies to all cotton and cotton products produced by the XPCC and its subordinate entities as well as any products that are made in whole or in part with or derived from that cotton, such as apparel, garments, and textiles."*

---

## AI use, Relate capabilities and third-party tools

- **AI tools used to build this project:** Google Antigravity and Anthropic Claude (AI coding assistants) helped choose the topic, review the plan, and write code, tests, scripts and documentation. Every result in this README was run and checked locally, and [`CLAIMS.md`](CLAIMS.md) maps each number to a command or source.
- **No AI at runtime:** ClearThread calls no LLM or paid API. Matching is deterministic (pinyin + trigram) and a person confirms every match, so judges need no API key.
- **Demo video:** the narration is a synthetic voice (Microsoft Edge text-to-speech via `edge-tts`, voice `en-US-AndrewNeural`), recorded with Playwright and ffmpeg ([`scripts/record-demo/`](scripts/record-demo/)).
- **Relate capabilities used:** a single-file `.rl` store (`@relate/relate` in Node and the `relate` CLI), in-memory `@relate/relate-wasm` in a Web Worker, a read-only MCP server (`relate serve --mcp stdio --read-only`), markdown vault snapshots (`--snapshot-format markdown`), quantified path patterns with `reduce()`, and explicit transactions (`begin()` / `rollback()`, Node only).
- **Third-party libraries and tools:** pinyin-pro, React, Vite, Vitest, TypeScript, tsx, Playwright, ffmpeg and edge-tts. Data: DHS, CBP and OpenSanctions (C4ADS), as listed above.
