import React, { useEffect, useId, useRef, useState } from "react";
import {
  CHECK_A_EXPOSURE_CYPHER,
  CHECK_B_RECONCILE_CYPHER,
  TRACE_ENTITY_EXPOSURE_CYPHER,
} from "../../../src/domain/queries.js";

interface CypherDrawerProps {
  open: boolean;
  onClose: () => void;
  activePoId: string;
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
  onRunCypher,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const textareaId = useId();

  const [queryText, setQueryText] = useState(
    "MATCH (m:DatasetMeta) RETURN m.c4ads_version AS c4ads, m.entity_count AS entities, m.organ_bridge_count AS bridges"
  );
  const [result, setResult] = useState<{
    columns: string[];
    rows: Array<Record<string, unknown>>;
    elapsedMs: number;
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

  async function executeQuery(cypher: string, params?: Record<string, unknown>) {
    setRunning(true);
    setError(null);
    try {
      const res = await onRunCypher(cypher, params);
      setResult(res);
    } catch (err) {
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
              void executeQuery(CHECK_A_EXPOSURE_CYPHER, { po: activePoId });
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
              void executeQuery(CHECK_B_RECONCILE_CYPHER, { po: activePoId });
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
              void executeQuery(TRACE_ENTITY_EXPOSURE_CYPHER, {
                entityId: "NK-2SNXYZD85AWv2cZMoyTRhW",
              });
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
              {result.rows.length === 0 && queryText.includes("CANDIDATE_MATCH")
                ? " — Tip: confirm the candidate supplier match first, or click 'Direct Jinan → XPCC Trace' above."
                : ""}
            </p>
            <pre role="region" aria-label="Cypher JSON results" tabIndex={0}>
              <code>{JSON.stringify(result.rows.slice(0, 15), null, 2)}</code>
            </pre>
          </div>
        ) : null}
      </div>
    </dialog>
  );
};
