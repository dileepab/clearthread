import initWasm, { RelateDb } from "@relate/relate-wasm";
import wasmUrl from "@relate/relate-wasm/relate_bg.wasm?url";
import { isWasmTrap } from "@relate/relate-wasm/trap.js";
import { buildBomGraphBatch, parseBomCsv } from "../../../src/domain/bom.js";
import {
  confirmCandidateMatch,
  createWasmRunner,
  evaluateAllPos,
  loadBomBatch,
  rejectCandidateMatch,
  resetCandidateMatch,
  runWhatIfSupplierSwap,
  screenSingleSupplier,
  type CypherRunner,
} from "../../../src/domain/engine.js";
import { DEFAULT_YIELD_CONFIG } from "../../../src/domain/reconcile.js";
import { seedWasmDb } from "../../../src/domain/seed-loader.js";
import type {
  PoTriageReport,
  SeedMeta,
  SeedPayload,
  SingleSupplierScreenResult,
  WhatIfDiffReport,
  YieldConfig,
} from "../../../src/domain/types.js";

export type WorkerRequest =
  | { id: number; type: "init"; seedUrl: string }
  | { id: number; type: "loadBom"; csvText: string; yieldConfig?: YieldConfig }
  | {
      id: number;
      type: "confirmMatch";
      supplierId: string;
      entityId: string;
      yieldConfig?: YieldConfig;
    }
  | {
      id: number;
      type: "rejectMatch";
      supplierId: string;
      entityId: string;
      yieldConfig?: YieldConfig;
    }
  | {
      id: number;
      type: "resetMatch";
      supplierId: string;
      entityId: string;
      yieldConfig?: YieldConfig;
    }
  | { id: number; type: "reEvaluate"; yieldConfig: YieldConfig }
  | { id: number; type: "runCypher"; cypher: string; params?: Record<string, unknown> }
  | {
      id: number;
      type: "whatIf";
      poId: string;
      lotId: string;
      replacementName: string;
      replacementCountry?: string;
      yieldConfig?: YieldConfig;
    }
  | {
      id: number;
      type: "quickScreen";
      query: string;
    };

export type WorkerResponse =
  | {
      id: number;
      ok: true;
      type: "init";
      meta: SeedMeta;
      seedMs: number;
    }
  | {
      id: number;
      ok: true;
      type: "triage";
      reports: PoTriageReport[];
      queryMs: number;
    }
  | {
      id: number;
      ok: true;
      type: "cypher";
      columns: string[];
      rows: Array<Record<string, unknown>>;
      elapsedMs: number;
    }
  | {
      id: number;
      ok: true;
      type: "whatIf";
      diff: WhatIfDiffReport;
    }
  | {
      id: number;
      ok: true;
      type: "quickScreen";
      result: SingleSupplierScreenResult;
    }
  | {
      id: number;
      ok: false;
      error: string;
      wasmTrapped: boolean;
    };

let wasmInitialized = false;
let db: RelateDb | null = null;
let runner: CypherRunner | null = null;
let seedPayload: SeedPayload | null = null;

async function ensureSeeded(seedUrl: string): Promise<{ meta: SeedMeta; seedMs: number }> {
  if (!wasmInitialized) {
    await initWasm({ module_or_path: wasmUrl });
    wasmInitialized = true;
  }
  if (!seedPayload) {
    const res = await fetch(seedUrl);
    if (!res.ok) {
      throw new Error(`Failed to fetch seed JSON (${res.status}) from ${seedUrl}`);
    }
    seedPayload = (await res.json()) as SeedPayload;
  }
  if (db) {
    db.free();
    db = null;
  }
  db = new RelateDb();
  const seedMs = seedWasmDb(db, seedPayload);
  runner = createWasmRunner(db);
  return { meta: seedPayload.meta, seedMs };
}

function requireReady(): { db: RelateDb; runner: CypherRunner; seed: SeedPayload } {
  if (!db || !runner || !seedPayload) {
    throw new Error("Relate WASM database has not been initialized yet");
  }
  return { db, runner, seed: seedPayload };
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    if (req.type === "init") {
      const { meta, seedMs } = await ensureSeeded(req.seedUrl);
      const reply: WorkerResponse = {
        id: req.id,
        ok: true,
        type: "init",
        meta,
        seedMs,
      };
      self.postMessage(reply);
      return;
    }

    const state = requireReady();

    if (req.type === "loadBom") {
      const rows = parseBomCsv(req.csvText);
      const batch = buildBomGraphBatch(rows, state.seed.entities);
      const t0 = performance.now();
      loadBomBatch(state.runner, batch);
      const reports = evaluateAllPos(
        state.runner,
        req.yieldConfig ?? DEFAULT_YIELD_CONFIG
      );
      const reply: WorkerResponse = {
        id: req.id,
        ok: true,
        type: "triage",
        reports,
        queryMs: performance.now() - t0,
      };
      self.postMessage(reply);
      return;
    }

    if (req.type === "confirmMatch") {
      const t0 = performance.now();
      confirmCandidateMatch(state.runner, req.supplierId, req.entityId);
      const reports = evaluateAllPos(
        state.runner,
        req.yieldConfig ?? DEFAULT_YIELD_CONFIG
      );
      const reply: WorkerResponse = {
        id: req.id,
        ok: true,
        type: "triage",
        reports,
        queryMs: performance.now() - t0,
      };
      self.postMessage(reply);
      return;
    }

    if (req.type === "rejectMatch") {
      const t0 = performance.now();
      rejectCandidateMatch(state.runner, req.supplierId, req.entityId);
      const reports = evaluateAllPos(
        state.runner,
        req.yieldConfig ?? DEFAULT_YIELD_CONFIG
      );
      const reply: WorkerResponse = {
        id: req.id,
        ok: true,
        type: "triage",
        reports,
        queryMs: performance.now() - t0,
      };
      self.postMessage(reply);
      return;
    }

    if (req.type === "resetMatch") {
      const t0 = performance.now();
      resetCandidateMatch(state.runner, req.supplierId, req.entityId);
      const reports = evaluateAllPos(
        state.runner,
        req.yieldConfig ?? DEFAULT_YIELD_CONFIG
      );
      const reply: WorkerResponse = {
        id: req.id,
        ok: true,
        type: "triage",
        reports,
        queryMs: performance.now() - t0,
      };
      self.postMessage(reply);
      return;
    }

    if (req.type === "reEvaluate") {
      const t0 = performance.now();
      const reports = evaluateAllPos(state.runner, req.yieldConfig);
      const reply: WorkerResponse = {
        id: req.id,
        ok: true,
        type: "triage",
        reports,
        queryMs: performance.now() - t0,
      };
      self.postMessage(reply);
      return;
    }

    if (req.type === "runCypher") {
      const trimmed = req.cypher.trim();
      if (/\b(CREATE|MERGE|DELETE|DETACH|SET|REMOVE|DROP)\b/i.test(trimmed)) {
        throw new Error("Cypher drawer runs read-only queries against the loaded graph.");
      }
      const t0 = performance.now();
      const raw = state.db.execute(
        trimmed,
        req.params ? JSON.stringify(req.params) : null
      );
      const parsed = JSON.parse(raw) as {
        error: string | null;
        columns?: string[];
        rows?: Array<Record<string, unknown>>;
      };
      if (parsed.error) {
        throw new Error(parsed.error);
      }
      const reply: WorkerResponse = {
        id: req.id,
        ok: true,
        type: "cypher",
        columns: parsed.columns ?? [],
        rows: parsed.rows ?? [],
        elapsedMs: performance.now() - t0,
      };
      self.postMessage(reply);
      return;
    }

    if (req.type === "whatIf") {
      const diff = runWhatIfSupplierSwap(state.runner, {
        poId: req.poId,
        lotId: req.lotId,
        replacementSupplierName: req.replacementName,
        replacementCountry: req.replacementCountry,
        yieldConfig: req.yieldConfig,
      });
      const reply: WorkerResponse = {
        id: req.id,
        ok: true,
        type: "whatIf",
        diff,
      };
      self.postMessage(reply);
      return;
    }

    if (req.type === "quickScreen") {
      const result = screenSingleSupplier(
        state.runner,
        state.seed.entities,
        req.query
      );
      const reply: WorkerResponse = {
        id: req.id,
        ok: true,
        type: "quickScreen",
        result,
      };
      self.postMessage(reply);
      return;
    }
  } catch (err) {
    const trapped = isWasmTrap(err);
    if (trapped && db) {
      try {
        db.free();
      } catch {
        // Ignore cleanup failure on trapped WASM instance
      }
      db = null;
      runner = null;
    }
    const reply: WorkerResponse = {
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      wasmTrapped: trapped,
    };
    self.postMessage(reply);
  }
};
