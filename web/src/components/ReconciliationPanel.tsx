import React, { useEffect, useId, useState } from "react";
import type { LotReconciliationItem, YieldConfig } from "../../../src/domain/types.js";

interface ReconciliationPanelProps {
  lots: LotReconciliationItem[];
  yieldConfig: YieldConfig;
  onYieldChange: (next: YieldConfig) => void;
}

export const ReconciliationPanel: React.FC<ReconciliationPanelProps> = ({
  lots,
  yieldConfig,
  onYieldChange,
}) => {
  const cardedId = useId();
  const combedId = useId();
  const titleId = useId();

  const [cardedDraft, setCardedDraft] = useState(() => String(yieldConfig.carded));
  const [combedDraft, setCombedDraft] = useState(() => String(yieldConfig.combed));

  useEffect(() => {
    const parsed = Number(cardedDraft);
    if (!Number.isFinite(parsed) || Math.abs(parsed - yieldConfig.carded) > 1e-6) {
      setCardedDraft(String(yieldConfig.carded));
    }
  }, [yieldConfig.carded]);

  useEffect(() => {
    const parsed = Number(combedDraft);
    if (!Number.isFinite(parsed) || Math.abs(parsed - yieldConfig.combed) > 1e-6) {
      setCombedDraft(String(yieldConfig.combed));
    }
  }, [yieldConfig.combed]);

  function handleDraftChange(
    key: "carded" | "combed",
    raw: string,
    setDraft: (v: string) => void
  ) {
    setDraft(raw);
    const trimmed = raw.trim();
    if (!trimmed) return;
    const val = Number(trimmed);
    if (Number.isFinite(val) && val >= 0.5 && val <= 1) {
      onYieldChange({ ...yieldConfig, [key]: val });
    }
  }

  function handleDraftBlur(
    key: "carded" | "combed",
    raw: string,
    setDraft: (v: string) => void
  ) {
    const trimmed = raw.trim();
    const val = Number(trimmed);
    if (!trimmed || !Number.isFinite(val)) {
      setDraft(String(yieldConfig[key]));
      return;
    }
    const clamped = Number(Math.min(1, Math.max(0.5, val)).toFixed(2));
    setDraft(String(clamped));
    if (Math.abs(clamped - yieldConfig[key]) > 1e-6) {
      onYieldChange({ ...yieldConfig, [key]: clamped });
    }
  }

  return (
    <section className="panel" aria-labelledby={titleId}>
      <div className="panel-header">
        <div>
          <h3 id={titleId}>Check B — Lot Quantity Reconciliation (Input vs. Output)</h3>
          <p className="muted">
            Compares <code>required_input_kg = kg_out ÷ process_yield</code> against
            declared upstream <code>MADE_FROM &#123;kg&#125;</code> inputs. CBP asks
            importers to trace every production stage back to the origin of the raw
            materials; this per-lot quantity cross-check is ClearThread&rsquo;s own addition
            (never a mixed &ldquo;mass balance&rdquo; allocation).
          </p>
        </div>
      </div>

      <div className="yield-controls">
        <div className="field">
          <label htmlFor={cardedId}>Carded yarn spinning yield (0.85–0.90)</label>
          <input
            id={cardedId}
            type="number"
            min={0.5}
            max={1}
            step={0.01}
            value={cardedDraft}
            onChange={(e) => handleDraftChange("carded", e.target.value, setCardedDraft)}
            onBlur={(e) => handleDraftBlur("carded", e.target.value, setCardedDraft)}
          />
        </div>
        <div className="field">
          <label htmlFor={combedId}>Combed yarn spinning yield (0.75–0.80)</label>
          <input
            id={combedId}
            type="number"
            min={0.5}
            max={1}
            step={0.01}
            value={combedDraft}
            onChange={(e) => handleDraftChange("combed", e.target.value, setCombedDraft)}
            onBlur={(e) => handleDraftBlur("combed", e.target.value, setCombedDraft)}
          />
        </div>
      </div>

      {lots.length === 0 ? (
        <p className="muted">No downstream spinning/weaving lots in this purchase order.</p>
      ) : (
        <div className="table-wrapper">
          <table className="data-table">
            <caption>
              Yield-adjusted cotton quantity reconciliation per processed lot
            </caption>
            <thead>
              <tr>
                <th scope="col">Lot &amp; Supplier</th>
                <th scope="col">Origin Claim</th>
                <th scope="col">Output (kg)</th>
                <th scope="col">Yield</th>
                <th scope="col">Required Input (kg)</th>
                <th scope="col">Declared Input (kg)</th>
                <th scope="col">Unexplained Gap</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {lots.map((lot) => {
                const declaredPct =
                  lot.required_input_kg > 0
                    ? Math.min(100, (lot.declared_input_kg / lot.required_input_kg) * 100)
                    : 100;
                return (
                  <tr key={lot.lot_id}>
                    <th scope="row">
                      <div>
                        <strong>{lot.lot_id}</strong> ({lot.stage}/{lot.process_type})
                      </div>
                      <div className="muted small">{lot.supplier_name}</div>
                    </th>
                    <td data-label="Origin Claim">{lot.origin_claim}</td>
                    <td data-label="Output (kg)">{lot.kg_out.toLocaleString()}</td>
                    <td data-label="Yield">{lot.process_yield.toFixed(2)}</td>
                    <td data-label="Required Input (kg)">
                      {lot.required_input_kg.toLocaleString()}
                    </td>
                    <td data-label="Declared Input (kg)">
                      {lot.declared_input_kg.toLocaleString()}
                    </td>
                    <td data-label="Unexplained Gap">
                      <strong>{lot.unexplained_kg.toLocaleString()} kg</strong>
                      <div
                        className="reconcile-bar"
                        aria-hidden="true"
                        title={`${declaredPct.toFixed(1)}% accounted`}
                      >
                        <div
                          className={`reconcile-fill ${
                            lot.status === "EVIDENCE_GAP" ? "fill-gap" : "fill-ok"
                          }`}
                          style={{ width: `${declaredPct}%` }}
                        />
                      </div>
                    </td>
                    <td data-label="Status">
                      <span
                        className={`status-badge ${
                          lot.status === "EVIDENCE_GAP" ? "badge-gap" : "badge-clear"
                        }`}
                      >
                        {lot.status}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
