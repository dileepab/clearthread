# ClearThread — Claims & Verification Ledger

Every factual, technical, and quantitative claim made in `README.md`, the Devpost page, and the demo video maps to one reproducible command, code file, or public primary record below.

---

## 1. Real Public Datasets & Graph Counts

| Claim | Verification Link / Reproducible Check |
| --- | --- |
| **3,032 LegalEntities, 2,891 `:OWNED_BY` edges, 22 `:SUBORDINATE_ORGAN_OF` bridges, 246 `:LISTED_ON` citations** | Committed single-file database [`store/clearthread.rl`](store/clearthread.rl) + browser seed [`web/public/seed.json`](web/public/seed.json) (checksum [`web/public/seed.sha256`](web/public/seed.sha256)). Run `relate -d store/clearthread.rl "MATCH (m:DatasetMeta) RETURN m"` or inspect [`scripts/build-store.ts`](scripts/build-store.ts). |
| **DHS UFLPA Entity List (fetched 2026-12-05)** | Public Domain U.S. government snapshot ingested via [`scripts/fetch-data.ts`](scripts/fetch-data.ts); official source https://www.dhs.gov/uflpa-entity-list. |
| **CBP WRO / Findings (fetched 2026-12-05, data updated 2026-11-10)** | Public Domain U.S. CBP snapshot; XPCC Cotton WRO scope: https://www.cbp.gov/newsroom/national-media-release/cbp-issues-detention-order-cotton-products-made-xinjiang-production. |
| **C4ADS *Long Shadows* corporate ownership via OpenSanctions (`20261119132333-cbq`)** | Licensed **CC BY-NC 4.0** (non-commercial) — full attribution & licensing in [`DATA_LICENSE.md`](DATA_LICENSE.md). Every `:OWNED_BY` and `:SUBORDINATE_ORGAN_OF` hop stores a clickable `source_url` pointing to the OpenSanctions C4ADS record. |

---

## 2. Core Detection, Precision & Dual-Engine Parity Claims

| Claim | Verification Link / Reproducible Check |
| --- | --- |
| **12/12 Control Benchmark (`100%` precision, `100%` recall, `0` false positives) with exact Node `.rl` vs. WASM `:memory:` parity** | Full measured table in [`controls/RESULTS.md`](controls/RESULTS.md). Reproduce via `npm run benchmark:controls` or `npm test` ([`tests/control-benchmark.test.ts`](tests/control-benchmark.test.ts)). |
| **5-hop outside-Xinjiang ownership trace: Jinan Chuangjin Cotton Co (Shandong FTZ) → XPCC (`26.01%`)** | Queryable live at https://clearthread-eta.vercel.app/ (click **Confirm Match** on `PO-CT-2041`) or via CLI: `npx tsx src/cli/index.ts lookup "Jinan Chuangjin Cotton Co"`. Cypher QPP in [`src/domain/queries.ts`](src/domain/queries.ts) (`CHECK_A_EXPOSURE_CYPHER`). |
| **Generalizes beyond the demo script (Hangzhou Tianhe Cotton in Zhejiang, Aksu Yongheng parallel routes, Huyanghe direct DHS UFLPA)** | Verified in [`tests/control-benchmark.test.ts`](tests/control-benchmark.test.ts) (`CTRL-01`, `CTRL-04`, `CTRL-05`, `CTRL-06`) and live via the **Quick Screen Any Supplier** panel at https://clearthread-eta.vercel.app/. |
| **Undisclosed equity `%` edges reported as mathematical upper bounds (`≤ 51.26% (1 hop undisclosed %)`)** | Implemented via `undisclosed_hops` in [`src/domain/queries.ts`](src/domain/queries.ts) and `formatEffectiveStake()` in [`src/domain/engine.ts`](src/domain/engine.ts); verified on `Aksu Yongheng Cotton Industry` (`CTRL-06`). |
| **Check B lot-level cotton quantity reconciliation (`20.5 t` unexplained gap on `PO-CT-2042`, `0 kg` on `PO-CT-2043`)** | Implemented in [`src/domain/reconcile.ts`](src/domain/reconcile.ts) and `CHECK_B_RECONCILE_CYPHER`; verified at `0.85` carded (`20,470.59 kg` gap), `0.90` carded (`17,777.78 kg` gap), and `0.78` combed (`0 kg` gap) in `CTRL-11` and `CTRL-12`. |

---

## 3. Privacy, Human-in-the-Loop & Relate Modes

| Claim | Verification Link / Reproducible Check |
| --- | --- |
| **100% offline / zero server upload of private exporter BOMs** | Static Vite SPA (`web/dist`) runs `@relate/relate-wasm@1.5.0` inside a dedicated Web Worker ([`web/src/worker/relate.worker.ts`](web/src/worker/relate.worker.ts)) with `isWasmTrap` auto-recovery ([`web/src/worker/client.ts`](web/src/worker/client.ts)). No backend API exists. |
| **Never auto-accuses suppliers (Human-in-the-Loop `Confirm` / `Reject` / `Undo Reject`)** | Unconfirmed matches hold the PO in `NEEDS_REVIEW` (`CTRL-07`); `Reject` moves the PO to `CLEAR` with undoable restoration (`CTRL-08`, [`src/domain/engine.ts`](src/domain/engine.ts)). |
| **Counterfactual What-If Supplier Swap with clean rollback** | Uses `conn.begin() / conn.rollback()` in Node `@relate/relate` and deterministic ephemeral edge restore in `@relate/relate-wasm` (`runWhatIfSupplierSwap` in [`src/domain/engine.ts`](src/domain/engine.ts)). |
| **Relate Markdown Vault (`--snapshot-format markdown`) & Read-Only MCP (`--mcp stdio --read-only`)** | Exported vaults verified by running `relate --snapshot-format markdown --markdown-body-properties body -d <vault>` inside [`tests/clearthread-dual-engine.test.ts`](tests/clearthread-dual-engine.test.ts). MCP configuration in [`.mcp.json`](.mcp.json). |

---

## 4. Honest Limits & Scope Caveats

1. **Triage aid, not legal advice:** ClearThread surfaces traceable evidence over dated public snapshots; compliance counsel makes final UFLPA admissibility determinations.
2. **WASM snapshot codec note:** `@relate/relate-wasm@1.5.0` omits the Parquet codec used by `.rl` files (`JSON` codec only), so the browser seeds `:memory:` `RelateDb` deterministically from `web/public/seed.json` (verified against `web/public/seed.sha256`), while Node CLI and MCP read `store/clearthread.rl` directly.
3. **Derived XPCC organ bridges:** The 22 `:SUBORDINATE_ORGAN_OF {derived: true}` edges linking XPCC administrative divisions (`新疆生产建设兵团...`) to the parent XPCC entity are explicitly labeled `derived: true` in the graph, SVG legend (dashed amber), CLI output, and Markdown Vault exports, citing both the C4ADS OpenSanctions root entity and the CBP Dec 2, 2020 XPCC Cotton WRO.
4. **Synthetic demo BOMs:** Exporter purchase orders in `data/sample-boms/*.csv` use explicitly fictional mill names (`Fictional ... (Demo)`, `synthetic: true`) paired with real public entities for Check A demonstrations.
5. **Public dataset licensing:** ClearThread's code is MIT-licensed; C4ADS *Long Shadows* ownership data is **CC BY-NC 4.0** (non-commercial) — commercial deployment requires a commercial ownership data license (see [`DATA_LICENSE.md`](DATA_LICENSE.md)).
