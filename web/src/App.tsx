import React, { useEffect, useId, useRef, useState } from "react";
import batchCsv from "@samples/po-batch.csv?raw";
import scenarioACsv from "@samples/a-hidden-ownership.csv?raw";
import scenarioBCsv from "@samples/b-quantity-gap.csv?raw";
import scenarioCCsv from "@samples/c-clean-control.csv?raw";
import {
  formatEffectiveStake,
  groupExposurePaths,
} from "../../src/domain/engine.js";
import {
  CBP_XPCC_WRO_QUOTE,
  CBP_XPCC_WRO_URL,
} from "../../src/domain/queries.js";
import { DEFAULT_YIELD_CONFIG } from "../../src/domain/reconcile.js";
import type {
  PoTriageReport,
  SeedMeta,
  WhatIfDiffReport,
  YieldConfig,
} from "../../src/domain/types.js";
import { CypherDrawer } from "./components/CypherDrawer.js";
import { PathGraph } from "./components/PathGraph.js";
import { QuickScreenPanel } from "./components/QuickScreenPanel.js";
import { ReconciliationPanel } from "./components/ReconciliationPanel.js";
import { RelateWorkerClient } from "./worker/client.js";

interface ScenarioPreset {
  id: string;
  label: string;
  subtitle: string;
  filename: string;
  csv: string;
}

const SCENARIOS: ScenarioPreset[] = [
  {
    id: "batch",
    label: "Demo Batch (3 POs)",
    subtitle: "po-batch.csv — Hidden owner + 20.5 t gap + Clean",
    filename: "po-batch.csv",
    csv: batchCsv,
  },
  {
    id: "scenario-a",
    label: "Scenario A: Hidden Ownership",
    subtitle: "Jinan Chuangjin Cotton (Shandong) -> 5 equity hops + 1 derived link -> XPCC",
    filename: "a-hidden-ownership.csv",
    csv: scenarioACsv,
  },
  {
    id: "scenario-b",
    label: "Scenario B: Quantity Gap",
    subtitle: "41.2 t carded yarn vs 28.0 t declared lint",
    filename: "b-quantity-gap.csv",
    csv: scenarioBCsv,
  },
  {
    id: "scenario-c",
    label: "Scenario C: Clean Control",
    subtitle: "Declared non-Xinjiang origin, no XPCC path + reconciled combed yarn",
    filename: "c-clean-control.csv",
    csv: scenarioCCsv,
  },
];

function verdictBadgeClass(verdict: string): string {
  if (verdict === "LISTED" || verdict === "XPCC_OWNERSHIP_EXPOSURE") {
    return "status-badge badge-danger";
  }
  if (verdict === "NEEDS_REVIEW" || verdict === "EVIDENCE_GAP") {
    return "status-badge badge-warn";
  }
  return "status-badge badge-clear";
}

function verdictHumanNote(po: PoTriageReport): string {
  if (po.check_a_verdict === "LISTED") {
    return "Direct UFLPA / CBP WRO entity match confirmed.";
  }
  if (po.check_a_verdict === "XPCC_OWNERSHIP_EXPOSURE") {
    const grouped = groupExposurePaths(po.exposure_paths);
    const primary = grouped[0]?.primary ?? po.exposure_paths[0];
    const stake = primary
      ? formatEffectiveStake(primary.effective_stake, primary.undisclosed_hops)
      : "";
    const pathCountNote =
      grouped.length > 1 ? ` (${grouped.length} parallel routes)` : "";
    return `XPCC ownership exposure traced across ${primary?.equity_hops ?? 0} real equity hops + ${primary?.organ_bridges ?? 0} derived organ bridge${pathCountNote} (effective stake ${primary && primary.undisclosed_hops > 0 ? stake : `= ${stake}`}).`;
  }
  if (po.check_a_verdict === "NEEDS_REVIEW") {
    return "Potential supplier alias found — awaiting your confirmation (never auto-accused).";
  }
  if (po.check_b_status === "EVIDENCE_GAP") {
    return `No ownership match, but ${po.total_unexplained_kg.toLocaleString()} kg of cotton input is unexplained against yield.`;
  }
  return "No UFLPA/XPCC ownership path and declared cotton quantities reconcile.";
}

export const App: React.FC = () => {
  const clientRef = useRef<RelateWorkerClient | null>(null);
  const fileInputId = useId();

  const [meta, setMeta] = useState<SeedMeta | null>(null);
  const [seedMs, setSeedMs] = useState<number | null>(null);
  const [queryMs, setQueryMs] = useState<number | null>(null);
  const [activeScenarioId, setActiveScenarioId] = useState<string>("batch");
  const [customFilename, setCustomFilename] = useState<string | null>(null);
  const [reports, setReports] = useState<PoTriageReport[]>([]);
  const [selectedPoId, setSelectedPoId] = useState<string>("");
  const [yieldConfig, setYieldConfig] = useState<YieldConfig>(DEFAULT_YIELD_CONFIG);
  const [selectedHopIdx, setSelectedHopIdx] = useState<number | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [whatIfDiff, setWhatIfDiff] = useState<WhatIfDiffReport | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>(
    "Seeding in-memory Relate WASM graph..."
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const client = new RelateWorkerClient();
    clientRef.current = client;
    client.onRecovery = (reason) => {
      setStatusMessage(`Recovered Relate WASM worker after trap: ${reason}`);
    };

    (async () => {
      try {
        const resolvedSeedUrl = new URL("./seed.json", window.location.href).href;
        const initRes = await client.init(resolvedSeedUrl);
        setMeta(initRes.meta);
        setSeedMs(initRes.seedMs);
        setStatusMessage(
          `Seeded ${initRes.meta.entity_count.toLocaleString()} entities + ${initRes.meta.ownership_edge_count.toLocaleString()} equity edges in ${initRes.seedMs.toFixed(0)} ms (100% local in-browser).`
        );

        const triage = await client.loadBom(SCENARIOS[0].csv, DEFAULT_YIELD_CONFIG);
        setReports(triage.reports);
        setQueryMs(triage.queryMs);
        setSelectedPoId(triage.reports[0]?.po_id ?? "");
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    })();

    return () => {
      client.dispose();
    };
  }, []);

  async function loadCsvText(csvText: string, scenarioId: string, filename?: string) {
    const client = clientRef.current;
    if (!client) return;
    setErrorMsg(null);
    setWhatIfDiff(null);
    setSelectedHopIdx(null);
    try {
      const triage = await client.loadBom(csvText, yieldConfig);
      setActiveScenarioId(scenarioId);
      setCustomFilename(filename ?? null);
      setReports(triage.reports);
      setQueryMs(triage.queryMs);
      setSelectedPoId(triage.reports[0]?.po_id ?? "");
      setStatusMessage(
        `Screened ${triage.reports.length} purchase order(s) locally in ${triage.queryMs.toFixed(1)} ms.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleConfirmMatch(supplierId: string, entityId: string) {
    const client = clientRef.current;
    if (!client) return;
    setErrorMsg(null);
    setWhatIfDiff(null);
    try {
      const triage = await client.confirmMatch(supplierId, entityId, yieldConfig);
      setReports(triage.reports);
      setQueryMs(triage.queryMs);
      setStatusMessage(`Match confirmed (${supplierId} -> ${entityId}) in ${triage.queryMs.toFixed(1)} ms.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleRejectMatch(supplierId: string, entityId: string) {
    const client = clientRef.current;
    if (!client) return;
    setErrorMsg(null);
    setWhatIfDiff(null);
    try {
      const triage = await client.rejectMatch(supplierId, entityId, yieldConfig);
      setReports(triage.reports);
      setQueryMs(triage.queryMs);
      setStatusMessage(`Match rejected (${supplierId}); not counted toward verdict.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleResetMatch(supplierId: string, entityId: string) {
    const client = clientRef.current;
    if (!client) return;
    setErrorMsg(null);
    setWhatIfDiff(null);
    try {
      const triage = await client.resetMatch(supplierId, entityId, yieldConfig);
      setReports(triage.reports);
      setQueryMs(triage.queryMs);
      setStatusMessage(
        `Restored candidate match for ${supplierId} back to NEEDS_REVIEW.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleYieldChange(next: YieldConfig) {
    setYieldConfig(next);
    const client = clientRef.current;
    if (!client || reports.length === 0) return;
    try {
      const triage = await client.reEvaluate(next);
      setReports(triage.reports);
      setQueryMs(triage.queryMs);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleWhatIf(po: PoTriageReport) {
    const client = clientRef.current;
    if (!client) return;
    const exposedSupplierId = po.exposure_paths[0]?.supplier_id;
    const targetSupplier = po.suppliers.find((s) => s.supplier_id === exposedSupplierId);
    const targetLotId = targetSupplier?.lot_ids[0];
    if (!targetLotId) return;

    setErrorMsg(null);
    try {
      const diff = await client.runWhatIf({
        poId: po.po_id,
        lotId: targetLotId,
        replacementName: "Fictional Madurai Clean Ginners (Demo)",
        replacementCountry: "in",
        yieldConfig,
      });
      setWhatIfDiff(diff);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }

  function handleDownloadActiveCsv() {
    const preset = SCENARIOS.find((s) => s.id === activeScenarioId) ?? SCENARIOS[0];
    const blob = new Blob([preset.csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = preset.filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  const activePo = reports.find((r) => r.po_id === selectedPoId) ?? reports[0] ?? null;

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">
        Skip to triage results
      </a>

      <header className="app-header">
        <div className="header-brand">
          <h1>ClearThread</h1>
          <p className="tagline">
            Offline UFLPA Ownership &amp; Quantity Reconciliation Triage for Apparel Exporters
          </p>
        </div>

        <div className="header-actions">
          <div className="engine-pill" aria-live="polite">
            {seedMs !== null
              ? `Relate WASM :memory: • Seed ${seedMs.toFixed(0)} ms${queryMs !== null ? ` • Query ${queryMs.toFixed(1)} ms` : ""}`
              : "Initializing Relate WASM…"}
          </div>
          <button
            type="button"
            className="btn btn-primary"
            aria-haspopup="dialog"
            onClick={() => setDrawerOpen(true)}
            disabled={!meta}
          >
            Show the Cypher
          </button>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="app-main">
        {/* Input bar: Scenarios + CSV Dropzone */}
        <section className="panel input-panel" aria-label="Load BOM scenario or CSV">
          <div className="scenario-grid" role="group" aria-label="Sample Sri Lankan BOM scenarios">
            {SCENARIOS.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`scenario-card ${activeScenarioId === s.id ? "scenario-active" : ""}`}
                aria-pressed={activeScenarioId === s.id}
                onClick={() => void loadCsvText(s.csv, s.id)}
                disabled={!meta}
              >
                <span className="scenario-title">{s.label}</span>
                <span className="scenario-sub">{s.subtitle}</span>
              </button>
            ))}
          </div>

          <div
            className={`dropzone ${dragging ? "dropzone-active" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const file = e.dataTransfer.files[0];
              if (file) {
                void file.text().then((text) => loadCsvText(text, "custom", file.name));
              }
            }}
          >
            <div>
              <strong>Drop your exporter BOM CSV here</strong>{" "}
              <span className="muted">
                (your supplier list stays 100% on your laptop — zero server upload)
              </span>
              {customFilename ? (
                <div className="small">Loaded file: <code>{customFilename}</code></div>
              ) : null}
            </div>
            <div className="dropzone-actions">
              <label htmlFor={fileInputId} className="btn btn-secondary file-label">
                Choose CSV
              </label>
              <input
                id={fileInputId}
                type="file"
                accept=".csv,text/csv"
                className="visually-hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    void file.text().then((text) => loadCsvText(text, "custom", file.name));
                  }
                }}
              />
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleDownloadActiveCsv}
              >
                Download Sample CSV
              </button>
            </div>
          </div>

          <p className="status-line" role="status" aria-live="polite">
            {statusMessage}
          </p>
          {errorMsg ? (
            <div role="alert" className="alert-error">
              {errorMsg}
            </div>
          ) : null}
        </section>

        {/* Quick Screen Any Supplier (No CSV required) */}
        <QuickScreenPanel
          ready={Boolean(meta)}
          onQuickScreen={(query) => {
            const client = clientRef.current;
            if (!client) throw new Error("Relate WASM worker not ready");
            return client.quickScreen(query);
          }}
        />

        {/* PO Selector / Summary Strip */}
        {reports.length > 0 ? (
          <section aria-label="Purchase order triage verdicts" className="po-strip">
            {reports.map((po) => {
              const selected = activePo?.po_id === po.po_id;
              return (
                <button
                  key={po.po_id}
                  type="button"
                  className={`po-tab ${selected ? "po-tab-selected" : ""}`}
                  aria-pressed={selected}
                  onClick={() => {
                    setSelectedPoId(po.po_id);
                    setSelectedHopIdx(null);
                    setWhatIfDiff(null);
                  }}
                >
                  <div className="po-tab-top">
                    <strong>{po.po_id}</strong>
                    <span className="muted small">{po.qty_pcs.toLocaleString()} pcs</span>
                  </div>
                  <div className="po-tab-badges">
                    <span className={verdictBadgeClass(po.check_a_verdict)}>
                      A: {po.check_a_verdict}
                    </span>
                    <span className={verdictBadgeClass(po.check_b_status)}>
                      B: {po.check_b_status}
                    </span>
                  </div>
                </button>
              );
            })}
          </section>
        ) : null}

        {/* Active PO Detail */}
        {activePo ? (
          <>
            <section className="panel verdict-card" aria-label={`Verdict for ${activePo.po_id}`}>
              <div className="verdict-top">
                <div>
                  <h2>
                    {activePo.po_id} — {activePo.brand} ({activePo.shipment_id} →{" "}
                    {activePo.dest_market})
                  </h2>
                  <p>{verdictHumanNote(activePo)}</p>
                </div>
                <div className="verdict-badges">
                  <span className={verdictBadgeClass(activePo.check_a_verdict)}>
                    Check A: {activePo.check_a_verdict}
                  </span>
                  <span className={verdictBadgeClass(activePo.check_b_status)}>
                    Check B: {activePo.check_b_status}
                  </span>
                </div>
              </div>

              {meta ? (
                <div className="freshness-strip">
                  <span>
                    <strong>Snapshots:</strong> DHS UFLPA ({meta.uflpa_fetched_at}) · CBP
                    WRO ({meta.wro_fetched_at}, data {meta.wro_dataset_updated_at}) ·
                    OpenSanctions C4ADS ({meta.c4ads_version})
                  </span>
                  <span>Triage aid — not a legal determination.</span>
                </div>
              ) : null}
            </section>

            {/* Candidate Matches (Never auto-accuses) */}
            {activePo.unconfirmed_candidates.length > 0 ? (
              <section className="panel confirm-panel" aria-label="Candidate entity matches requiring confirmation">
                <h3>Confirm Supplier Match (Human-in-the-Loop)</h3>
                <p className="muted">
                  ClearThread never auto-accuses a supplier. Unconfirmed fuzzy/pinyin
                  matches keep the PO in <code>NEEDS_REVIEW</code> until you verify the
                  legal entity below.
                </p>
                <ul className="candidate-list">
                  {activePo.unconfirmed_candidates.map((cand) => (
                    <li key={`${cand.supplier_id}-${cand.entity_id}`} className="candidate-card">
                      <div>
                        <div className="candidate-title">
                          <strong>{cand.supplier_name}</strong> ({cand.supplier_country.toUpperCase()})
                          {" ~> "}
                          <strong>{cand.entity_name}</strong>
                        </div>
                        <div className="muted small">
                          Pinyin: <code>{cand.entity_name_pinyin || "—"}</code> · Score:{" "}
                          <strong>{(cand.score * 100).toFixed(1)}%</strong> ({cand.method}) ·
                          ID: <code>{cand.entity_id}</code>
                        </div>
                        {cand.entity_address ? (
                          <div className="muted small">Address: {cand.entity_address}</div>
                        ) : null}
                      </div>
                      <div className="candidate-actions">
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() =>
                            void handleConfirmMatch(cand.supplier_id, cand.entity_id)
                          }
                        >
                          Confirm Match
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() =>
                            void handleRejectMatch(cand.supplier_id, cand.entity_id)
                          }
                        >
                          Reject
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {/* Rejected Candidate Matches (Undoable without reloading CSV) */}
            {activePo.rejected_candidates.length > 0 ? (
              <section
                aria-label="Rejected candidate matches"
                style={{ display: "grid", gap: "0.5rem" }}
              >
                {activePo.rejected_candidates.map((cand) => (
                  <div
                    key={`rejected-${cand.supplier_id}-${cand.entity_id}`}
                    className="rejected-bar"
                  >
                    <span>
                      Rejected candidate match:{" "}
                      <strong>{cand.supplier_name}</strong> {"~>"}{" "}
                      <strong>{cand.entity_name}</strong> (
                      {(cand.score * 100).toFixed(1)}% ·{" "}
                      <code>{cand.entity_id}</code>)
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() =>
                        void handleResetMatch(cand.supplier_id, cand.entity_id)
                      }
                    >
                      Undo Reject
                    </button>
                  </div>
                ))}
              </section>
            ) : null}

            {/* Animated Ownership Path Graph + Evidence */}
            {activePo.exposure_paths.length > 0 ? (
              <>
                <PathGraph
                  paths={activePo.exposure_paths}
                  selectedHopIdx={selectedHopIdx}
                  onSelectHop={setSelectedHopIdx}
                />

                <section className="panel evidence-panel" aria-label="Source provenance and legal evidence">
                  <div className="panel-header">
                    <div>
                      <h3>Evidence &amp; Source Provenance</h3>
                      <p className="muted">
                        Every ownership hop links to its primary OpenSanctions / C4ADS record;
                        XPCC division bridges cite CBP&rsquo;s Dec 2, 2020 XPCC Cotton WRO scope.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => void handleWhatIf(activePo)}
                    >
                      Simulate Supplier Swap (What-If)
                    </button>
                  </div>

                  {whatIfDiff ? (
                    <div className="whatif-card" role="region" aria-label="What-If supplier swap simulation">
                      <strong>
                        What-If Supplier Swap ({whatIfDiff.lot_id}: &ldquo;
                        {whatIfDiff.original_supplier_name}&rdquo; → &ldquo;
                        {whatIfDiff.replacement_supplier_name}&rdquo;)
                      </strong>
                      <div className="whatif-grid">
                        <div>
                          Before: <code>{whatIfDiff.before.check_a_verdict}</code> (stake{" "}
                          {whatIfDiff.before.effective_stake !== null
                            ? whatIfDiff.before.undisclosed_hops > 0
                              ? formatEffectiveStake(
                                  whatIfDiff.before.effective_stake,
                                  whatIfDiff.before.undisclosed_hops
                                )
                              : `= ${formatEffectiveStake(
                                  whatIfDiff.before.effective_stake,
                                  0
                                )}`
                            : "—"}
                          )
                        </div>
                        <div>
                          After swap: <code>{whatIfDiff.after.check_a_verdict}</code> · Graph
                          restored cleanly (<code>rolled_back={String(whatIfDiff.rolled_back)}</code>
                          ; browser uses ephemeral restore while Node CLI executes{" "}
                          <code>begin() / rollback()</code>).
                        </div>
                      </div>
                    </div>
                  ) : null}

                  <figure className="cbp-quote">
                    <blockquote cite={CBP_XPCC_WRO_URL}>
                      <p>&ldquo;{CBP_XPCC_WRO_QUOTE}&rdquo;</p>
                    </blockquote>
                    <figcaption>
                      Source:{" "}
                      <a
                        href={CBP_XPCC_WRO_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        U.S. CBP Dec 2, 2020 XPCC Cotton Withhold Release Order
                      </a>
                    </figcaption>
                  </figure>
                </section>
              </>
            ) : null}

            {/* Check B Quantity Reconciliation */}
            <ReconciliationPanel
              lots={activePo.reconciliation_lots}
              yieldConfig={yieldConfig}
              onYieldChange={(next) => void handleYieldChange(next)}
            />
          </>
        ) : null}
      </main>

      <footer className="app-footer">
        <p>
          <strong>Data &amp; Licensing:</strong> DHS UFLPA Entity List &amp; CBP WRO/Findings
          (Status &ldquo;Active&rdquo; rows only; US Government Public Domain, fetched {meta?.uflpa_fetched_at ?? "2026-12-05"}).
          Ownership network from C4ADS <em>Long Shadows</em> via OpenSanctions (
          <code>{meta?.c4ads_version ?? "20261119132333-cbq"}</code>, <strong>CC BY-NC 4.0</strong>{" "}
          non-commercial; 22 derived <code>:SUBORDINATE_ORGAN_OF</code> bridges to XPCC).
          Exporter BOM scenarios are synthetic (<code>synthetic: true</code>).
        </p>
        <p>
          <strong>WASM Architecture Note:</strong> Browser screening loads the identical graph
          from <code>seed.json</code> into <code>:memory:</code> Relate inside a dedicated Web
          Worker (with <code>isWasmTrap</code> recovery), because <code>.rl</code> files use
          the Parquet codec omitted from the WASM build. CLI and MCP use{" "}
          <code>store/clearthread.rl</code> directly. <strong>Disclaimer:</strong> Triage aid
          over dated public snapshots. Not a legal determination.
        </p>
      </footer>

      <CypherDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        activePoId={activePo?.po_id ?? "PO-CT-2041"}
        activePoCheckA={activePo?.check_a_verdict ?? ""}
        dataVersion={reports}
        onRunCypher={(cypher, params) => {
          const client = clientRef.current;
          if (!client) throw new Error("Worker not ready");
          return client.runCypher(cypher, params);
        }}
      />
    </div>
  );
};
