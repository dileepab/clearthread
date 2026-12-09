# ClearThread — Claims & Verification Ledger

Every factual, technical, and quantitative claim made in `README.md`, the Devpost page, and the demo video (https://www.youtube.com/watch?v=dKlyqhQEWt8) maps to one reproducible command, code file, or public primary record below.

---

## 1. Real Public Datasets & Graph Counts

| Claim | Verification Link / Reproducible Check |
| --- | --- |
| **3,032 LegalEntities, 2,891 `:OWNED_BY` edges, 22 `:SUBORDINATE_ORGAN_OF` bridges, 246 `:LISTED_ON` citations** | Committed single-file database [`store/clearthread.rl`](store/clearthread.rl) + browser seed [`web/public/seed.json`](web/public/seed.json) (checksum [`web/public/seed.sha256`](web/public/seed.sha256)). Run `relate -d store/clearthread.rl --read-only "MATCH (m:DatasetMeta) RETURN m"` or inspect [`scripts/build-store.ts`](scripts/build-store.ts). |
| **DHS UFLPA Entity List (fetched 2026-12-05)** | Public Domain U.S. government snapshot ingested via [`scripts/fetch-data.ts`](scripts/fetch-data.ts); official source https://www.dhs.gov/uflpa-entity-list. |
| **CBP WRO / Findings (fetched 2026-12-05, data updated 2026-11-10)** | Public Domain U.S. CBP snapshot; XPCC Cotton WRO scope: https://www.cbp.gov/newsroom/national-media-release/cbp-issues-detention-order-cotton-products-made-xinjiang-production. |
| **C4ADS *Long Shadows* corporate ownership via OpenSanctions (`20261119132333-cbq`)** | Licensed **CC BY-NC 4.0** (non-commercial) — full attribution & licensing in [`DATA_LICENSE.md`](DATA_LICENSE.md). Every `:OWNED_BY` and `:SUBORDINATE_ORGAN_OF` hop stores a clickable `source_url` pointing to the OpenSanctions C4ADS record. |
| **37 of the 2,891 ownership filings have no disclosed percentage** | `relate -d store/clearthread.rl --read-only "MATCH ()-[r:OWNED_BY]->() RETURN count(r) AS total, sum(CASE WHEN r.pct IS NULL THEN 1 ELSE 0 END) AS no_pct"` returns `2891, 37`. |
| **C4ADS ownership chains end at 23 roots: XPCC itself plus 22 bodies whose names start with `新疆生产建设兵团` (mostly divisions and their SASACs, plus the XPCC co-op federation, its radio/TV station and a division finance bureau)** | [`scripts/build-store.ts`](scripts/build-store.ts) stops the build unless there are exactly 23 roots (owners that have no owner of their own) and each starts with that prefix. README query 3 lists the 22 bridged roots. |
| **Only 2 list entities share an ID with C4ADS records (XPCC and Xinjiang Junggar Cotton & Linen)** | `relate -d store/clearthread.rl --read-only "MATCH (e)-[:LISTED_ON]->() WHERE NOT e.id STARTS WITH 'dhs-uflpa-' AND NOT e.id STARTS WITH 'cbp-wro-' RETURN DISTINCT e.id, e.name"` returns 2 rows. |

---

## 2. Core Detection, Precision & Dual-Engine Parity Claims

| Claim | Verification Link / Reproducible Check |
| --- | --- |
| **12/12 hand-written control cases (9 must-flag, 3 must-clear) with exact Node `.rl` vs. WASM `:memory:` parity** (the cases were written alongside the build and include the demo cases, so this is a regression check, not a pre-registered test) | Full measured table in [`controls/RESULTS.md`](controls/RESULTS.md). Reproduce via `npm run benchmark:controls` or `npm test` ([`tests/control-benchmark.test.ts`](tests/control-benchmark.test.ts)). |
| **Outside-Xinjiang ownership traces: Jinan Chuangjin Cotton Co (Shandong FTZ) → XPCC (`26.01%`) and Hangzhou Tianhe Cotton Sales (Zhejiang) → XPCC (`26.00%`), each 5 equity hops + 1 derived organ link** | Queryable live at https://clearthread-eta.vercel.app/ (click **Confirm Match** on `PO-CT-2041`) or via CLI: `npx tsx src/cli/index.ts lookup "Jinan Chuangjin Cotton Co"`. Cypher QPP in [`src/domain/queries.ts`](src/domain/queries.ts) (`CHECK_A_EXPOSURE_CYPHER`). Both stakes are in [`controls/RESULTS.md`](controls/RESULTS.md) (`CTRL-03`, `CTRL-04`). |
| **Jinan Chuangjin Cotton Co is not on the DHS UFLPA Entity List by name; its direct parent is 新疆生产建设兵团第四师创锦棉业有限公司 ("XPCC 4th Division Chuangjin Cotton")** | `grep -ic chuangjin data/raw/dhs_uflpa_entity_list.html data/raw/cbp_wro_findings.csv` returns `0` for both files; README query 1 prints the full chain; its first hop is that parent, and it ends with 4 more equity hops and 1 derived organ link (6 hops in all). |
| **Distances: Jinan ≈2,600 km and Hangzhou ≈3,230 km from Ürümqi** | Great-circle (haversine) distance between city centres: Ürümqi 43.8256 N 87.6168 E, Jinan 36.6512 N 117.1201 E (2,612 km), Hangzhou 30.2741 N 120.1551 E (3,228 km). |
| **64% of C4ADS company names have no Latin letters** | 1,792 of 2,795 `Company`/`Organization` records in `data/raw/c4ads_xinjiang.entities.ftm.json` have only names without Latin letters (count every record whose `name` values contain no ASCII letter). |
| **README MCP example: 4 cotton companies whose name and address do not mention Xinjiang or the XPCC still trace to XPCC** | Run the README query with `relate -d store/clearthread.rl --read-only "<query>"`: 4 rows (2 Hangzhou, 2 Shandong) on relate `1.5.0` and `1.6.0`. |
| **Generalizes beyond the demo script (Hangzhou Tianhe Cotton in Zhejiang, Aksu Yongheng parallel routes, Huyanghe direct DHS UFLPA)** | Verified in [`tests/control-benchmark.test.ts`](tests/control-benchmark.test.ts) (`CTRL-01`, `CTRL-04`, `CTRL-05`, `CTRL-06`) and live via the **Quick Screen Any Supplier** panel at https://clearthread-eta.vercel.app/. |
| **Undisclosed equity `%` edges reported as mathematical upper bounds (`≤ 51.26% (1 hop undisclosed %)`)** | Implemented via `undisclosed_hops` in [`src/domain/queries.ts`](src/domain/queries.ts) and `formatEffectiveStake()` in [`src/domain/engine.ts`](src/domain/engine.ts); verified on `Aksu Yongheng Cotton Industry` (`CTRL-06`). |
| **Check B lot-level cotton quantity reconciliation (`PO-CT-2042`: 41.2 t carded yarn needs 48.5 t lint at 0.85 yield vs. 28.0 t declared = `20.5 t` unexplained gap; `0 kg` on `PO-CT-2043`); default yields carded `0.85` (range `0.85–0.90`), combed `0.78` (range `0.75–0.80`)** | Lot quantities in [`data/sample-boms/b-quantity-gap.csv`](data/sample-boms/b-quantity-gap.csv) (`kg_out` 41,200 and 28,000); yields and ranges in [`src/domain/reconcile.ts`](src/domain/reconcile.ts); query `CHECK_B_RECONCILE_CYPHER`; verified at `0.85` carded (`20,470.59 kg` gap), `0.90` carded (`17,777.78 kg` gap), and `0.78` combed (`0 kg` gap) in `CTRL-11` and `CTRL-12`. |

---

## 3. Privacy, Human-in-the-Loop & Relate Modes

| Claim | Verification Link / Reproducible Check |
| --- | --- |
| **100% offline / zero server upload of private exporter BOMs** | Static Vite SPA (`web/dist`) runs `@relate/relate-wasm@1.5.0` inside a dedicated Web Worker ([`web/src/worker/relate.worker.ts`](web/src/worker/relate.worker.ts)) with `isWasmTrap` auto-recovery ([`web/src/worker/client.ts`](web/src/worker/client.ts)). No backend API exists. |
| **Speed: the graph loads into Node in ~0.2 s and into WASM in ~0.4 s; the Check A QPP query takes ~3 ms (Node) and ~10 ms (WASM); each full control case takes 7–40 ms in WASM** | `npx vitest run tests/day0-spike.test.ts` prints `[Day-0 Node Benchmark]` and `[Day-0 WASM Benchmark]` lines (on our Apple-silicon Mac: Node seed 154–166 ms, query 3.0–3.1 ms; WASM seed 377–380 ms, query 9.4–10.3 ms). `store/manifest.json` records the build run's `node_seed_ms`. Per-case times are in [`controls/RESULTS.md`](controls/RESULTS.md). Times vary by machine. |
| **The demo chain for `PO-CT-2041` is 13 cards long** | [`web/src/components/PathGraph.tsx`](web/src/components/PathGraph.tsx): 5 BOM cards (PO, Style & Fabric, yarn lot, lint lot, supplier), the matched company, 6 hops to XPCC, and the federal listing card. |
| **Never auto-accuses suppliers (Human-in-the-Loop `Confirm` / `Reject` / `Undo Reject`)** | Unconfirmed matches hold the PO in `NEEDS_REVIEW` (`CTRL-07`); `Reject` moves the PO to `CLEAR` with undoable restoration (`CTRL-08`, [`src/domain/engine.ts`](src/domain/engine.ts)). |
| **Counterfactual What-If Supplier Swap with clean rollback** | Uses a real `conn.begin() / conn.rollback()` transaction in Node `@relate/relate`; `@relate/relate-wasm@1.5.0` has no transaction API, so the browser deletes and then restores the edge (`runWhatIfSupplierSwap` in [`src/domain/engine.ts`](src/domain/engine.ts)). |
| **Relate Markdown Vault (`--snapshot-format markdown`) & Read-Only MCP (`--mcp stdio --read-only`)** | [`tests/clearthread-dual-engine.test.ts`](tests/clearthread-dual-engine.test.ts) exports a vault and, when the relate CLI is in `~/.local/bin` or on `PATH`, queries it with `relate --snapshot-format markdown --markdown-body-properties body -d <vault>` (without the CLI it prints a skip warning). MCP configuration in [`.mcp.json`](.mcp.json). |

---

## 4. Honest Limits & Scope Caveats

1. **Triage aid, not legal advice:** ClearThread surfaces traceable evidence over dated public snapshots; compliance counsel makes final UFLPA admissibility determinations.
2. **WASM snapshot codec note:** `@relate/relate-wasm@1.5.0` omits the Parquet codec used by `.rl` files (`JSON` codec only), so the browser seeds `:memory:` `RelateDb` deterministically from `web/public/seed.json` (its SHA-256 in `web/public/seed.sha256` is checked by [`tests/day0-spike.test.ts`](tests/day0-spike.test.ts); the browser itself does not check it), while Node CLI and MCP read `store/clearthread.rl` directly.
3. **Derived XPCC organ bridges:** The 22 `:SUBORDINATE_ORGAN_OF {derived: true}` edges linking XPCC administrative divisions (`新疆生产建设兵团...`) to the parent XPCC entity are explicitly labeled `derived: true` in the graph, SVG legend (dashed amber), CLI output, and Markdown Vault exports, citing both the C4ADS OpenSanctions root entity and the CBP Dec 2, 2020 XPCC Cotton WRO.
4. **Synthetic demo BOMs:** Exporter purchase orders in `data/sample-boms/*.csv` use explicitly fictional mill names (`Fictional ... (Demo)`, `synthetic: true`) paired with real public entities for Check A demonstrations.
5. **Public dataset licensing:** ClearThread's code is MIT-licensed; C4ADS *Long Shadows* ownership data is **CC BY-NC 4.0** (non-commercial) — commercial deployment requires a commercial ownership data license (see [`DATA_LICENSE.md`](DATA_LICENSE.md)).
6. **Relate CLI versions:** the npm packages are pinned to `1.5.0`. relate CLI `1.6.0` (released 2026-12-08) gives the same results for every README query with `--read-only`, but without that flag it upgrades `store/clearthread.rl` in place to a snapshot format `@relate/relate@1.5.0` cannot read (`git checkout store/clearthread.rl` restores it). Querying an exported Markdown Vault with relate `1.6.0` likewise upgrades its `.relate/` index, so relate `1.5.0` cannot open that vault until it is exported again.
7. **CBP WRO coverage:** only the 63 rows of CBP's WRO/Findings CSV whose Status is `Active` are loaded (56 `CBP_WRO` citations). The 5 `Partially Modified` rows (Hoshine Silicon, Tangshan Sanyou, Nepal carpets, DRC artisanal gold, Malawi tobacco) and 1 `Inactive-Pending Litigation` row are not, so a CLEAR from ClearThread does not cover those orders. Hoshine's Shanshan subsidiary is on the DHS UFLPA Entity List, so `Hoshine Silicon` is still flagged, but the parent's Chinese name `合盛硅业股份有限公司` returns CLEAR.
8. **XPCC WRO source link:** CBP's CSV links the XPCC cotton WRO row (2020-11-30) to its Sept 14, 2020 press release, which covers five other WROs and does not name XPCC. The data keeps the CSV value as published, so raw Cypher results (the Show the Cypher drawer, `relate -d store/clearthread.rl`) return the Sept 14 link, and the drawer adds a note saying so. The UI's listing cards and the `source_url` field of the CLI's `--json` output show CBP's Dec 2, 2020 XPCC release instead (`listSourceUrl` in [`src/domain/queries.ts`](src/domain/queries.ts)).
