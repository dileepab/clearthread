# ClearThread — 12-Case Control Benchmark

Regression check of 12 hand-written control cases (including the demo cases), run on **both** embedded Relate engines (`@relate/relate@1.5.0` single-file `.rl` and `@relate/relate-wasm@1.5.0` `:memory:`) over the committed public risk snapshots. It is not an independent or pre-registered benchmark.

- **Dataset Snapshot:** `3,032` LegalEntities · `2,891` `:OWNED_BY` edges · `22` `:SUBORDINATE_ORGAN_OF` bridges · `246` `:LISTED_ON` citations (`DHS UFLPA 2026-12-05`, `CBP WRO 2026-12-05`, `OpenSanctions C4ADS 20261119132333-cbq`)
- **Reproduce Command:** `npm run benchmark:controls` (and `npm test`)
- **Cases:** 12 hand-written cases (9 that must be flagged, 3 that must stay clear), written alongside the build and including the demo cases, so precision and recall here describe this fixed set only.

## Summary Metrics

| Engine | Score | Precision | Recall | False Positives | False Negatives | Dual-Engine Parity | Total Runtime |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Node `@relate/relate` (`.rl`)** | **12/12** | **100%** | **100%** | 0 | 0 | 12/12 exact | 405.84 ms |
| **Browser `@relate/relate-wasm` (`:memory:`)** | **12/12** | **100%** | **100%** | 0 | 0 | 12/12 exact | 295.24 ms |

## Case-by-Case Results

| ID | Category | Test Input | Expected Outcome | Observed Outcome | Node / WASM Time | Status |
| --- | --- | --- | --- | --- | --- | --- |
| `CTRL-01` | Check A · Direct LISTED | Huyanghe Huafu Hongsheng Cotton | `LISTED (0 hops)` | `LISTED (0 hops)` | 85.48 ms / 22.55 ms | **PASS** (Exact) |
| `CTRL-02` | Check A · Direct LISTED | Xinjiang Junggar Cotton and Linen Co | `LISTED (0 hops)` | `LISTED (0 hops)` | 19.39 ms / 18.2 ms | **PASS** (Exact) |
| `CTRL-03` | Check A · Multi-Hop Outside XJ | Jinan Chuangjin Cotton Co (Shandong FTZ) | `XPCC_OWNERSHIP_EXPOSURE (5+1 hops, 26.01%)` | `XPCC_OWNERSHIP_EXPOSURE (5+1 hops, 26.01%)` | 14.81 ms / 12.19 ms | **PASS** (Exact) |
| `CTRL-04` | Check A · Multi-Hop Outside XJ | Hangzhou Tianhe Cotton (Zhejiang) | `XPCC_OWNERSHIP_EXPOSURE (5+1 hops, 26.00%)` | `XPCC_OWNERSHIP_EXPOSURE (5+1 hops, 26.00%)` | 17.52 ms / 14.94 ms | **PASS** (Exact) |
| `CTRL-05` | Check A · Multi-Hop Outside XJ | 杭州天河棉花销售有限公司 (Chinese exact) | `XPCC_OWNERSHIP_EXPOSURE (exact, 5+1 hops)` | `XPCC_OWNERSHIP_EXPOSURE (exact, 5+1 hops)` | 17.06 ms / 10.9 ms | **PASS** (Exact) |
| `CTRL-06` | Check A · Upper-Bound Stake | Aksu Yongheng Cotton Industry | `XPCC_OWNERSHIP_EXPOSURE (2 routes, ≤ 51.26% (1 hop undisclosed %))` | `XPCC_OWNERSHIP_EXPOSURE (2 routes, ≤ 51.26% (1 hop undisclosed %))` | 22.71 ms / 19.34 ms | **PASS** (Exact) |
| `CTRL-07` | Check A · Human-in-the-Loop | PO-CT-2041 (unconfirmed BOM load) | `NEEDS_REVIEW (1 unconfirmed)` | `NEEDS_REVIEW (1 unconfirmed)` | 7.9 ms / 17.09 ms | **PASS** (Exact) |
| `CTRL-08` | Check A · Human-in-the-Loop | PO-CT-2041 (Reject → Undo → Confirm → What-If) | `CLEAR → NEEDS_REVIEW → XPCC_OWNERSHIP_EXPOSURE → What-If CLEAR (rolled_back=true)` | `CLEAR → NEEDS_REVIEW → XPCC_OWNERSHIP_EXPOSURE → What-If CLEAR (rolled_back=true)` | 63.57 ms / 39.82 ms | **PASS** (Exact) |
| `CTRL-09` | Check A · Hard Negative | Fictional South-India Cotton Ginners (Demo) | `CLEAR (0 matches)` | `CLEAR (0 matches)` | 17.06 ms / 17.84 ms | **PASS** (Exact) |
| `CTRL-10` | Check A · Hard Negative | Tirupur Cotton Spinning Mills Pvt Ltd | `CLEAR (0 matches)` | `CLEAR (0 matches)` | 11.83 ms / 11.75 ms | **PASS** (Exact) |
| `CTRL-11` | Check B · Quantity Reconciliation | PO-CT-2042 (41.2 t carded yarn vs 28.0 t declared lint) | `EVIDENCE_GAP (20470.59 kg @ 0.85 → 17777.78 kg @ 0.90)` | `EVIDENCE_GAP (20470.59 kg @ 0.85 → 17777.78 kg @ 0.90)` | 21.88 ms / 18.8 ms | **PASS** (Exact) |
| `CTRL-12` | Check B · Quantity Reconciliation | PO-CT-2043 (1,560 kg combed yarn vs 2,050 kg lint @ 0.78) | `CLEAR / RECONCILED (0 kg gap)` | `CLEAR / RECONCILED (0 kg gap)` | 6.64 ms / 7.44 ms | **PASS** (Exact) |

## Notes

- **CTRL-08** executes real `begin() / rollback()` in Node `@relate/relate` and deterministic ephemeral edge restore in `@relate/relate-wasm`, verifying identical before/after verdicts and clean graph restoration (`rolled_back=true`).
- **CTRL-09 & CTRL-10** check two hand-picked non-Xinjiang names with shared textile words (`Cotton`, `Ginners`, `Spinning Mills`) that must not be flagged. This is no general false-positive guarantee: generic names such as `<Place> Cotton Industry Co` can still surface Xinjiang candidates, which is why a person confirms every match.
- **CTRL-06** verifies that undisclosed corporate equity edges are never silently assumed to be exact 100% stakes — ClearThread reports a mathematical upper bound (`≤ 51.26% (1 hop undisclosed %)`) and deduplicates parallel routes.
