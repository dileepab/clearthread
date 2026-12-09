import React, { useEffect, useId, useRef, useState } from "react";
import {
  CBP_XPCC_WRO_URL,
  CHECK_A_EXPOSURE_CYPHER,
  CHECK_B_RECONCILE_CYPHER,
  TRACE_ENTITY_EXPOSURE_CYPHER,
  XPCC_ENTITY_ID,
  XPCC_NAME_PREFIX,
} from "../../../src/domain/queries.js";

const MAX_SHOWN_ROWS = 50;
const DEFAULT_QUERY =
  "MATCH (m:DatasetMeta) RETURN m.c4ads_version AS c4ads, m.entity_count AS entities, m.organ_bridge_count AS bridges";
/** The press release CBP's CSV gives for the XPCC WRO row; it covers other WROs, not XPCC. */
const CBP_CSV_SEPT_2020_URL = "dhs-cracks-down-goods-produced-china-s-state-sponsored-forced-labor";

interface CypherDrawerProps {
  open: boolean;
  onClose: () => void;
  activePoId: string;
  /** Check A verdict of the active PO (e.g. NEEDS_REVIEW, CLEAR, XPCC_OWNERSHIP_EXPOSURE). */
  activePoCheckA: string;
  /** Changes whenever the screened data changes (new CSV, confirm/reject, yield change). */
  dataVersion: unknown;
  onRunCypher: (
    cypher: string,
    params?: Record<string, unknown>
  ) => Promise<{
    columns: string[];
    rows: Array<Record<string, unknown>>;
    elapsedMs: number;
  }>;
}

export const CypherDrawer: React.FC<CypherDrawerProps> = ({
  open,
  onClose,
  activePoId,
  activePoCheckA,
  dataVersion,
  onRunCypher,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const textareaId = useId();

  const [queryText, setQueryText] = useState(DEFAULT_QUERY);
  const [result, setResult] = useState<{
    columns: string[];
    rows: Array<Record<string, unknown>>;
    elapsedMs: number;
    /** The statement that produced these rows (the textarea may have changed since). */
    ranQuery: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // A query and its result belong to the PO and data they were run against: start over when
  // the active PO, its verdict or the screened data changes.
  useEffect(() => {
    setQueryText(DEFAULT_QUERY);
    setResult(null);
    setError(null);
  }, [activePoId, activePoCheckA, dataVersion]);

  /** `shown` is the statement put in the textarea (parameters filled in), kept with the result. */
  async function executeQuery(
    cypher: string,
    params?: Record<string, unknown>,
    shown?: string
  ) {
    setRunning(true);
    setError(null);
    setResult(null);
    try {
      const res = await onRunCypher(cypher, params);
      setResult({ ...res, ranQuery: shown ?? cypher });
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="cypher-dialog"
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="cypher-sheet">
        <div className="cypher-header">
          <div>
            <h2 id={titleId}>Show the Cypher — Live :memory: Relate WASM</h2>
            <p className="muted small">
              Inspect or run the exact QPP &amp; Quantity Reconciliation Cypher queries
              inside the browser&rsquo;s <code>RelateDb</code> Web Worker.
            </p>
          </div>
          <form method="dialog">
            <button type="submit" className="btn btn-secondary">
              Close
            </button>
          </form>
        </div>

        <div className="cypher-presets">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              const q = CHECK_A_EXPOSURE_CYPHER.replace("$po", `'${activePoId}'`);
              setQueryText(q);
              void executeQuery(CHECK_A_EXPOSURE_CYPHER, { po: activePoId }, q);
            }}
          >
            Run Check A (QPP Trace)
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              const q = CHECK_B_RECONCILE_CYPHER.replace("$po", `'${activePoId}'`);
              setQueryText(q);
              void executeQuery(CHECK_B_RECONCILE_CYPHER, { po: activePoId }, q);
            }}
          >
            Run Check B (Quantity Reconciliation)
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              const q = TRACE_ENTITY_EXPOSURE_CYPHER.replace(
                "$entityId",
                "'NK-2SNXYZD85AWv2cZMoyTRhW'"
              );
              setQueryText(q);
              void executeQuery(
                TRACE_ENTITY_EXPOSURE_CYPHER,
                { entityId: "NK-2SNXYZD85AWv2cZMoyTRhW" },
                q
              );
            }}
          >
            Direct Jinan → XPCC Trace (5 equity hops + 1 derived link)
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              const q = `MATCH (r:LegalEntity)-[b:SUBORDINATE_ORGAN_OF {derived: true}]->(xpcc:LegalEntity)\nRETURN r.id AS root_id, r.name AS xpcc_division, b.basis AS basis\nLIMIT 25`;
              setQueryText(q);
              void executeQuery(q);
            }}
          >
            Inspect 22 XPCC Organ Bridges
          </button>
        </div>

        <div className="cypher-editor">
          <label htmlFor={textareaId}>Read-only Cypher statement</label>
          <textarea
            id={textareaId}
            rows={8}
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            spellCheck={false}
          />
          <div className="cypher-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={running}
              onClick={() => void executeQuery(queryText)}
            >
              {running ? "Running…" : "Execute Cypher"}
            </button>
          </div>
        </div>

        {error ? (
          <div role="alert" className="alert-error">
            {error}
          </div>
        ) : null}

        {result ? (
          <div className="cypher-results">
            <p className="muted small">
              Returned {result.rows.length} row(s) in {result.elapsedMs.toFixed(1)} ms
              {result.rows.length > MAX_SHOWN_ROWS
                ? ` — showing the first ${MAX_SHOWN_ROWS}`
                : ""}
              {result.rows.length === 0 &&
              result.ranQuery.includes("CANDIDATE_MATCH") &&
              result.ranQuery.includes(`'${activePoId}'`)
                ? activePoCheckA === "NEEDS_REVIEW"
                  ? " — Tip: confirm the candidate supplier match first, or click 'Direct Jinan → XPCC Trace' above."
                  : activePoCheckA === "CLEAR"
                    ? " — no confirmed path from this PO to a listed entity (Check A: CLEAR)."
                    : ""
                : ""}
            </p>
            <pre role="region" aria-label="Cypher JSON results" tabIndex={0}>
              <code>{JSON.stringify(result.rows.slice(0, MAX_SHOWN_ROWS), null, 2)}</code>
            </pre>
            {(() => {
              const json = JSON.stringify(result.rows);
              const mentionsXpcc =
                json.includes(XPCC_ENTITY_ID) ||
                json.includes(`"${XPCC_NAME_PREFIX}"`) ||
                json.includes('"2020-11-30"');
              return json.includes(CBP_CSV_SEPT_2020_URL) && mentionsXpcc ? (
                <p className="muted small">
                  Raw data note: CBP&rsquo;s CSV links the XPCC cotton WRO row to its Sept 14, 2020
                  release, which does not name XPCC. The app&rsquo;s listing cards show the Dec 2,
                  2020 XPCC release instead (
                  <a href={CBP_XPCC_WRO_URL} target="_blank" rel="noopener noreferrer">
                    cbp.gov
                  </a>
                  ; CLAIMS.md limit 8).
                </p>
              ) : null;
            })()}
          </div>
        ) : null}
      </div>
    </dialog>
  );
};
