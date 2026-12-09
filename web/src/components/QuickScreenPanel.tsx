import React, { useId, useState } from "react";
import {
  formatEffectiveStake,
  groupExposurePaths,
} from "../../../src/domain/engine.js";
import type { SingleSupplierScreenResult } from "../../../src/domain/types.js";
import { PathGraph } from "./PathGraph.js";

interface QuickScreenPanelProps {
  ready: boolean;
  onQuickScreen: (query: string) => Promise<SingleSupplierScreenResult>;
}

const TRY_CHIPS = [
  {
    query: "Hangzhou Tianhe Cotton",
    label: "Hangzhou Tianhe Cotton",
    tag: "Zhejiang (outside XJ) · 5+1 hops",
  },
  {
    query: "Aksu Yongheng Cotton Industry",
    label: "Aksu Yongheng Cotton",
    tag: "≤ 51.26% · 2 paths",
  },
  {
    query: "Huyanghe Huafu Hongsheng Cotton",
    label: "Huyanghe Huafu Hongsheng",
    tag: "Direct DHS UFLPA",
  },
  {
    query: "Jinan Chuangjin Cotton Co",
    label: "Jinan Chuangjin Cotton",
    tag: "Shandong FTZ · 5+1 hops",
  },
  {
    query: "Fictional South-India Cotton Ginners (Demo)",
    label: "Fictional South-India Ginners",
    tag: "Clean Control",
  },
] as const;

function verdictBadgeClass(verdict: string): string {
  if (verdict === "LISTED" || verdict === "XPCC_OWNERSHIP_EXPOSURE") {
    return "status-badge badge-danger";
  }
  return "status-badge badge-clear";
}

export const QuickScreenPanel: React.FC<QuickScreenPanelProps> = ({
  ready,
  onQuickScreen,
}) => {
  const titleId = useId();
  const inputId = useId();
  const hintId = useId();

  const [queryText, setQueryText] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<SingleSupplierScreenResult | null>(null);
  const [selectedCandIdx, setSelectedCandIdx] = useState(0);
  const [selectedHopIdx, setSelectedHopIdx] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function executeLookup(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed || !ready) return;
    setLoading(true);
    setErrorMsg(null);
    setSelectedCandIdx(0);
    setSelectedHopIdx(null);
    try {
      const res = await onQuickScreen(trimmed);
      setResult(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  const activeCandidate =
    result && result.candidates.length > 0
      ? result.candidates[Math.min(selectedCandIdx, result.candidates.length - 1)]
      : null;

  return (
    <section className="panel quick-screen-panel" aria-labelledby={titleId}>
      <div className="panel-header">
        <div>
          <h3 id={titleId}>Quick Screen Any Supplier (No CSV Required)</h3>
          <p id={hintId} className="muted">
            Type any English, romanized Pinyin, or Chinese company name (or entity ID)
            to query all 3,032 real DHS / CBP / C4ADS entities locally in{" "}
            <code>:memory:</code> Relate WASM.
          </p>
        </div>
        {result ? (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setResult(null);
              setQueryText("");
              setSelectedHopIdx(null);
            }}
          >
            Close Lookup
          </button>
        ) : null}
      </div>

      <search>
        <form
          action="#"
          method="get"
          aria-labelledby={titleId}
          className="quick-search-form"
          onSubmit={(e) => {
            e.preventDefault();
            void executeLookup(queryText);
          }}
        >
          <div className="quick-search-field">
            <label htmlFor={inputId} className="quick-search-label">
              Supplier name (English, Pinyin, Chinese, or Entity ID)
            </label>
            <div className="quick-search-row">
              <input
                id={inputId}
                name="q"
                type="search"
                value={queryText}
                onChange={(e) => {
                  setQueryText(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                placeholder="e.g. Hangzhou Tianhe Cotton, 杭州天河棉花, Aksu Yongheng..."
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="search"
                aria-describedby={hintId}
                disabled={!ready}
              />
              <button
                type="submit"
                className="btn btn-primary"
                disabled={!ready || loading}
              >
                {loading ? "Screening…" : "Screen Supplier"}
              </button>
            </div>
          </div>
        </form>
      </search>

      <div className="try-chips" role="group" aria-label="Try real public entities">
        <span className="try-chips-label">Try live examples:</span>
        {TRY_CHIPS.map((chip) => {
          const isCurrent = result?.query === chip.query;
          return (
            <button
              key={chip.query}
              type="button"
              className={`try-chip ${isCurrent ? "try-chip-active" : ""}`}
              disabled={!ready}
              onClick={() => {
                setQueryText(chip.query);
                void executeLookup(chip.query);
              }}
            >
              <span className="try-chip-name">{chip.label}</span>
              <span className="try-chip-tag">{chip.tag}</span>
            </button>
          );
        })}
      </div>

      {errorMsg ? (
        <div role="alert" className="alert-error">
          {errorMsg}
        </div>
      ) : null}

      {result ? (
        <div className="quick-results" role="status" aria-live="polite">
          <div className="quick-results-meta">
            <span>
              Query: <strong>&ldquo;{result.query}&rdquo;</strong> ·{" "}
              {result.candidates.length} candidate entity match
              {result.candidates.length === 1 ? "" : "es"} in{" "}
              <strong>{result.elapsed_ms.toFixed(1)} ms</strong>
            </span>
            <span className="muted small">
              Exploratory graph lookup — does not modify your active Purchase Order BOM.
            </span>
          </div>

          {result.candidates.length === 0 ? (
            <div className="quick-clear-card">
              <span className="status-badge badge-clear">CLEAR</span>
              <span>
                No matching entity found in DHS UFLPA, active CBP WROs, or C4ADS{" "}
                <em>Long Shadows</em> above similarity threshold.
              </span>
            </div>
          ) : (
            <>
              <ul className="candidate-list">
                {result.candidates.map((cand, idx) => {
                  const isSelected =
                    activeCandidate?.entity_id === cand.entity_id;
                  const grouped = groupExposurePaths(cand.exposure_paths);
                  const primaryPath = grouped[0]?.primary;
                  const stakeInfo = primaryPath
                    ? formatEffectiveStake(
                        primaryPath.effective_stake,
                        primaryPath.undisclosed_hops
                      )
                    : null;
                  return (
                    <li
                      key={cand.entity_id}
                      className={`candidate-card ${
                        isSelected ? "candidate-card-selected" : ""
                      }`}
                    >
                      <div>
                        <div className="candidate-title">
                          <strong>{cand.entity_name}</strong>
                          {cand.entity_name_en &&
                          cand.entity_name_en !== cand.entity_name
                            ? ` (${cand.entity_name_en})`
                            : ""}
                        </div>
                        <div className="muted small">
                          Match: <strong>{(cand.score * 100).toFixed(1)}%</strong> (
                          {cand.method}) · Pinyin:{" "}
                          <code>{cand.entity_name_pinyin || "—"}</code> · ID:{" "}
                          <code>{cand.entity_id}</code>
                        </div>
                        {cand.entity_address ? (
                          <div className="muted small">
                            Registered address: {cand.entity_address}
                          </div>
                        ) : null}
                        {primaryPath ? (
                          <div className="small quick-path-summary">
                            {cand.verdict === "LISTED" ? (
                              <>
                                Direct listing on{" "}
                                <strong>{grouped[0].listNames.join(" + ")}</strong>
                              </>
                            ) : (
                              <>
                                <strong>
                                  {grouped.length} ownership path
                                  {grouped.length > 1 ? "s" : ""}
                                </strong>{" "}
                                ({primaryPath.equity_hops} equity hops +{" "}
                                {primaryPath.organ_bridges} organ bridge) →{" "}
                                <strong>{primaryPath.listed_entity_name}</strong> ·
                                Effective stake{" "}
                                <strong>
                                  {primaryPath.undisclosed_hops > 0
                                    ? stakeInfo
                                    : `= ${stakeInfo}`}
                                </strong>
                              </>
                            )}
                          </div>
                        ) : null}
                      </div>

                      <div className="candidate-actions">
                        <span className={verdictBadgeClass(cand.verdict)}>
                          {cand.verdict}
                        </span>
                        {result.candidates.length > 1 &&
                        cand.exposure_paths.length > 0 ? (
                          <button
                            type="button"
                            className={`btn ${
                              isSelected ? "btn-primary" : "btn-secondary"
                            }`}
                            aria-pressed={isSelected}
                            onClick={() => {
                              setSelectedCandIdx(idx);
                              setSelectedHopIdx(null);
                            }}
                          >
                            {isSelected ? "Viewing Graph" : "Inspect Graph"}
                          </button>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>

              {activeCandidate && activeCandidate.exposure_paths.length > 0 ? (
                <PathGraph
                  paths={activeCandidate.exposure_paths}
                  selectedHopIdx={selectedHopIdx}
                  onSelectHop={setSelectedHopIdx}
                  mode="quick-screen"
                />
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </section>
  );
};
