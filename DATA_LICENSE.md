# ClearThread Data Sources & Licensing

ClearThread's code is licensed under **MIT** (see `package.json`), which applies **only to the application source code** and does **not** relicense third-party public datasets.

## Dataset Provenance & Licenses

| Dataset | Publisher / Primary Source | Local Cache | License | Attribution / Notes |
|---|---|---|---|---|
| **UFLPA Entity List** | U.S. Department of Homeland Security (`https://www.dhs.gov/uflpa-entity-list`) | `data/raw/dhs_uflpa_entity_list.html` | **US Government Public Domain** (17 U.S.C. § 105) | Fetched directly from DHS official HTML tables (`Section 2(d)(2)(B)(i)`, `(ii)`, `(v)`). |
| **CBP Withhold Release Orders & Findings** | U.S. Customs and Border Protection (`https://www.cbp.gov/document/stats/withhold-release-orders-findings`) | `data/raw/cbp_wro_findings.csv` | **US Government Public Domain** (17 U.S.C. § 105) | Official CSV `withhold-release-orders-findings-fy27-2026-11-10.csv` from CBP Public Data Portal. Only rows with Status `Active` (63 of 69) are loaded. CBP's CSV links the XPCC row to its Sept 14, 2020 release. The data keeps that value; ClearThread's listing cards and CLI `--json` output show the Dec 2, 2020 XPCC release instead (see `CLAIMS.md` limit 8). Includes the Dec 2, 2020 XPCC Cotton WRO ([cbp.gov](https://www.cbp.gov/newsroom/national-media-release/cbp-issues-detention-order-cotton-products-made-xinjiang-production)): *"The WRO applies to all cotton and cotton products produced by the XPCC and its subordinate entities as well as any products that are made in whole or in part with or derived from that cotton, such as apparel, garments, and textiles."* |
| **C4ADS Long Shadows (Xinjiang Ownership Graph)** | C4ADS via OpenSanctions (`https://www.opensanctions.org/datasets/c4ads_xinjiang/`) | `data/raw/c4ads_xinjiang.entities.ftm.json`, `data/raw/c4ads_xinjiang.index.json` | **CC BY-NC 4.0 (Non-Commercial)** | Attribution: C4ADS *Long Shadows* dataset via OpenSanctions (`version: 20261119132333-cbq`). Commercial deployment after the hackathon requires a commercial OpenSanctions/C4ADS license or rebuilding from primary public records. |
| **Derived XPCC Organ Bridge Edges (22 edges)** | ClearThread build script (`scripts/build-store.ts`) | Generated into `store/clearthread.rl` and `web/public/seed.json` | **CC BY-NC 4.0** (derived from C4ADS roots) | Connects the 22 C4ADS root organizations whose names strictly begin with `新疆生产建设兵团` (XPCC divisions, division SASACs, co-op, radio/TV) to the canonical XPCC node (`NK-e6SjbjjwYFKG7edsDJucn4`) via `:SUBORDINATE_ORGAN_OF {derived: true}`. |
| **Synthetic Exporter BOM Scenarios** | ClearThread (`synthetic: true`) | Sample BOM fixtures | **MIT** | Exporter names, POs, garment styles, lots, and kilogram flows are synthetic. Synthetic suppliers link only to real entities published in the sources above. |

## Disclaimer

ClearThread is an offline pre-shipment **triage aid** over dated public snapshots. An `XPCC_OWNERSHIP_EXPOSURE` flag indicates a path of C4ADS *Long Shadows* equity links ending at an XPCC-prefixed root, joined to XPCC by one ClearThread-derived organ link (an explicit assumption, `derived: true`). It is **not** a legal determination or an assertion that an unlisted subsidiary is directly named on the UFLPA Entity List.
