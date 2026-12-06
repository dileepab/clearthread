import type { CheckBStatus, LotReconciliationItem, YieldConfig } from "./types.js";

/**
 * Default apparel manufacturing yield factors used for CBP-aligned Quantity Reconciliation
 * (note: never called "mass balance"). Sources: Uster Statistics & textile spinning benchmarks
 * (carded ring-spun waste ~10–15% => 0.85–0.90 yield; combed spinning ~20–25% => 0.75–0.80 yield).
 */
export const DEFAULT_YIELD_CONFIG: YieldConfig = {
  carded: 0.85,
  combed: 0.78,
  knitting: 0.94,
};

export const YIELD_SOURCES: Record<keyof YieldConfig, string> = {
  carded: "Carded spinning yield 0.85 (range 0.85–0.90, ~15% opening/carding waste)",
  combed: "Combed spinning yield 0.78 (range 0.75–0.80, ~22% noil & carding waste)",
  knitting: "Fabric knitting/finishing yield 0.94 (standard ~6% cutting/edge loss)",
};

export function resolveProcessYield(
  processType: string,
  stage: string,
  config: YieldConfig = DEFAULT_YIELD_CONFIG
): { processYield: number; yieldSource: string } {
  const key = processType.toLowerCase();
  if (key === "combed") {
    return { processYield: config.combed, yieldSource: YIELD_SOURCES.combed };
  }
  if (key === "knitting" || stage.toLowerCase() === "fabric") {
    return { processYield: config.knitting, yieldSource: YIELD_SOURCES.knitting };
  }
  return { processYield: config.carded, yieldSource: YIELD_SOURCES.carded };
}

export interface RawReconcileRow {
  lot_id: string;
  stage: string;
  process_type: string;
  origin_claim: string;
  kg_out: number;
  supplier_id: string;
  supplier_name: string;
  declared_input_kg: number;
  inputs: Array<{
    in_lot_id: string;
    kg: number;
    origin_claim: string;
    supplier_name: string;
  }>;
}

/**
 * Computes yield-adjusted quantity reconciliation over Cypher MADE_FROM aggregations.
 */
export function evaluateQuantityReconciliation(
  rows: RawReconcileRow[],
  yieldConfig: YieldConfig = DEFAULT_YIELD_CONFIG
): {
  lots: LotReconciliationItem[];
  totalRequiredInputKg: number;
  totalDeclaredInputKg: number;
  totalUnexplainedKg: number;
  status: CheckBStatus;
} {
  const lots: LotReconciliationItem[] = rows.map((row) => {
    const kgOut = Number(row.kg_out) || 0;
    const declaredInputKg = Number(row.declared_input_kg) || 0;
    const { processYield, yieldSource } = resolveProcessYield(
      row.process_type,
      row.stage,
      yieldConfig
    );
    const requiredInputKg = processYield > 0 ? kgOut / processYield : kgOut;
    const unexplainedKg = Math.max(0, requiredInputKg - declaredInputKg);
    // Allow 0.5 kg floating-point rounding tolerance
    const status: CheckBStatus = unexplainedKg > 0.5 ? "EVIDENCE_GAP" : "RECONCILED";

    return {
      lot_id: row.lot_id,
      stage: row.stage,
      process_type: row.process_type,
      origin_claim: row.origin_claim,
      supplier_id: row.supplier_id,
      supplier_name: row.supplier_name,
      kg_out: Number(kgOut.toFixed(2)),
      process_yield: processYield,
      yield_source: yieldSource,
      required_input_kg: Number(requiredInputKg.toFixed(2)),
      declared_input_kg: Number(declaredInputKg.toFixed(2)),
      unexplained_kg: Number(unexplainedKg.toFixed(2)),
      status,
      inputs: row.inputs ?? [],
    };
  });

  const totalRequiredInputKg = Number(
    lots.reduce((sum, l) => sum + l.required_input_kg, 0).toFixed(2)
  );
  const totalDeclaredInputKg = Number(
    lots.reduce((sum, l) => sum + l.declared_input_kg, 0).toFixed(2)
  );
  const totalUnexplainedKg = Number(
    lots.reduce((sum, l) => sum + l.unexplained_kg, 0).toFixed(2)
  );
  const status: CheckBStatus = lots.some((l) => l.status === "EVIDENCE_GAP")
    ? "EVIDENCE_GAP"
    : "RECONCILED";

  return {
    lots,
    totalRequiredInputKg,
    totalDeclaredInputKg,
    totalUnexplainedKg,
    status,
  };
}
