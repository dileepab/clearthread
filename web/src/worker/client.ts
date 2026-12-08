import { isWasmTrap } from "@relate/relate-wasm/trap.js";
import type {
  PoTriageReport,
  SeedMeta,
  SingleSupplierScreenResult,
  WhatIfDiffReport,
  YieldConfig,
} from "../../../src/domain/types.js";
import type { WorkerRequest, WorkerResponse } from "./relate.worker.js";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;

type WorkerPayload = DistributiveOmit<WorkerRequest, "id">;

interface PendingRequest {
  resolve: (value: WorkerResponse) => void;
  reject: (err: Error) => void;
}

/**
 * Typed RPC client around the :memory: Relate WASM Web Worker.
 * Automatically detects WebAssembly traps via `@relate/relate-wasm/trap.js` (`isWasmTrap`),
 * respawns a clean worker, re-seeds `seed.json`, and replays the last BOM session.
 */
export class RelateWorkerClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, PendingRequest>();
  private lastSeedUrl: string | null = null;
  private lastBomCsv: string | null = null;
  private lastYieldConfig: YieldConfig | undefined;
  private confirmedDecisions: Array<{ supplierId: string; entityId: string }> = [];
  private rejectedDecisions: Array<{ supplierId: string; entityId: string }> = [];
  public onRecovery?: (reason: string) => void;

  constructor() {
    this.worker = this.spawnWorker();
  }

  private spawnWorker(): Worker {
    const w = new Worker(new URL("./relate.worker.ts", import.meta.url), {
      type: "module",
    });
    w.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      entry.resolve(msg);
    };
    w.onerror = (event: ErrorEvent) => {
      const err = new Error(event.message || "Relate WASM worker crashed");
      for (const [, entry] of this.pending) {
        entry.reject(err);
      }
      this.pending.clear();
    };
    return w;
  }

  private post(payload: WorkerPayload): Promise<WorkerResponse> {
    const id = this.nextId++;
    const { promise, resolve, reject } = Promise.withResolvers<WorkerResponse>();
    this.pending.set(id, { resolve, reject });
    this.worker.postMessage({ ...payload, id } as WorkerRequest);
    return promise;
  }

  private async sendWithTrapRecovery(
    payload: WorkerPayload
  ): Promise<Extract<WorkerResponse, { ok: true }>> {
    try {
      const res = await this.post(payload);
      if (res.ok) return res;
      if (!res.wasmTrapped) {
        throw new Error(res.error);
      }
      await this.recoverWorker(res.error);
      const retry = await this.post(payload);
      if (!retry.ok) {
        throw new Error(retry.error);
      }
      return retry;
    } catch (err) {
      if (isWasmTrap(err)) {
        await this.recoverWorker(err instanceof Error ? err.message : String(err));
        const retry = await this.post(payload);
        if (!retry.ok) {
          throw new Error(retry.error);
        }
        return retry;
      }
      throw err instanceof Error ? err : new Error(String(err));
    }
  }

  private async recoverWorker(reason: string): Promise<void> {
    this.worker.terminate();
    this.pending.clear();
    this.worker = this.spawnWorker();
    this.onRecovery?.(reason);

    if (this.lastSeedUrl) {
      const initRes = await this.post({ type: "init", seedUrl: this.lastSeedUrl });
      if (!initRes.ok) {
        throw new Error(`Worker recovery init failed: ${initRes.error}`);
      }
    }
    if (this.lastBomCsv) {
      const loadRes = await this.post({
        type: "loadBom",
        csvText: this.lastBomCsv,
        yieldConfig: this.lastYieldConfig,
      });
      if (!loadRes.ok) {
        throw new Error(`Worker recovery BOM replay failed: ${loadRes.error}`);
      }
      for (const c of this.confirmedDecisions) {
        await this.post({
          type: "confirmMatch",
          supplierId: c.supplierId,
          entityId: c.entityId,
          yieldConfig: this.lastYieldConfig,
        });
      }
      for (const r of this.rejectedDecisions) {
        await this.post({
          type: "rejectMatch",
          supplierId: r.supplierId,
          entityId: r.entityId,
          yieldConfig: this.lastYieldConfig,
        });
      }
    }
  }

  async init(seedUrl: string): Promise<{ meta: SeedMeta; seedMs: number }> {
    this.lastSeedUrl = seedUrl;
    const res = await this.sendWithTrapRecovery({ type: "init", seedUrl });
    if (res.type !== "init") throw new Error("Unexpected worker response");
    return { meta: res.meta, seedMs: res.seedMs };
  }

  async loadBom(
    csvText: string,
    yieldConfig?: YieldConfig
  ): Promise<{ reports: PoTriageReport[]; queryMs: number }> {
    this.lastBomCsv = csvText;
    this.lastYieldConfig = yieldConfig ? structuredClone(yieldConfig) : undefined;
    this.confirmedDecisions = [];
    this.rejectedDecisions = [];
    const res = await this.sendWithTrapRecovery({
      type: "loadBom",
      csvText,
      yieldConfig,
    });
    if (res.type !== "triage") throw new Error("Unexpected worker response");
    return { reports: res.reports, queryMs: res.queryMs };
  }

  async confirmMatch(
    supplierId: string,
    entityId: string,
    yieldConfig?: YieldConfig
  ): Promise<{ reports: PoTriageReport[]; queryMs: number }> {
    this.rejectedDecisions = this.rejectedDecisions.filter(
      (d) => !(d.supplierId === supplierId && d.entityId === entityId)
    );
    if (
      !this.confirmedDecisions.some(
        (d) => d.supplierId === supplierId && d.entityId === entityId
      )
    ) {
      this.confirmedDecisions.push({ supplierId, entityId });
    }
    const res = await this.sendWithTrapRecovery({
      type: "confirmMatch",
      supplierId,
      entityId,
      yieldConfig,
    });
    if (res.type !== "triage") throw new Error("Unexpected worker response");
    return { reports: res.reports, queryMs: res.queryMs };
  }

  async rejectMatch(
    supplierId: string,
    entityId: string,
    yieldConfig?: YieldConfig
  ): Promise<{ reports: PoTriageReport[]; queryMs: number }> {
    this.confirmedDecisions = this.confirmedDecisions.filter(
      (d) => !(d.supplierId === supplierId && d.entityId === entityId)
    );
    if (
      !this.rejectedDecisions.some(
        (d) => d.supplierId === supplierId && d.entityId === entityId
      )
    ) {
      this.rejectedDecisions.push({ supplierId, entityId });
    }
    const res = await this.sendWithTrapRecovery({
      type: "rejectMatch",
      supplierId,
      entityId,
      yieldConfig,
    });
    if (res.type !== "triage") throw new Error("Unexpected worker response");
    return { reports: res.reports, queryMs: res.queryMs };
  }

  async resetMatch(
    supplierId: string,
    entityId: string,
    yieldConfig?: YieldConfig
  ): Promise<{ reports: PoTriageReport[]; queryMs: number }> {
    this.confirmedDecisions = this.confirmedDecisions.filter(
      (d) => !(d.supplierId === supplierId && d.entityId === entityId)
    );
    this.rejectedDecisions = this.rejectedDecisions.filter(
      (d) => !(d.supplierId === supplierId && d.entityId === entityId)
    );
    const res = await this.sendWithTrapRecovery({
      type: "resetMatch",
      supplierId,
      entityId,
      yieldConfig,
    });
    if (res.type !== "triage") throw new Error("Unexpected worker response");
    return { reports: res.reports, queryMs: res.queryMs };
  }

  async reEvaluate(
    yieldConfig: YieldConfig
  ): Promise<{ reports: PoTriageReport[]; queryMs: number }> {
    this.lastYieldConfig = structuredClone(yieldConfig);
    const res = await this.sendWithTrapRecovery({
      type: "reEvaluate",
      yieldConfig,
    });
    if (res.type !== "triage") throw new Error("Unexpected worker response");
    return { reports: res.reports, queryMs: res.queryMs };
  }

  async runCypher(
    cypher: string,
    params?: Record<string, unknown>
  ): Promise<{
    columns: string[];
    rows: Array<Record<string, unknown>>;
    elapsedMs: number;
  }> {
    const res = await this.sendWithTrapRecovery({
      type: "runCypher",
      cypher,
      params,
    });
    if (res.type !== "cypher") throw new Error("Unexpected worker response");
    return { columns: res.columns, rows: res.rows, elapsedMs: res.elapsedMs };
  }

  async runWhatIf(params: {
    poId: string;
    lotId: string;
    replacementName: string;
    replacementCountry?: string;
    yieldConfig?: YieldConfig;
  }): Promise<WhatIfDiffReport> {
    const res = await this.sendWithTrapRecovery({
      type: "whatIf",
      ...params,
    });
    if (res.type !== "whatIf") throw new Error("Unexpected worker response");
    return res.diff;
  }

  async quickScreen(query: string): Promise<SingleSupplierScreenResult> {
    const res = await this.sendWithTrapRecovery({
      type: "quickScreen",
      query,
    });
    if (res.type !== "quickScreen") throw new Error("Unexpected worker response");
    return res.result;
  }

  dispose(): void {
    this.worker.terminate();
    this.pending.clear();
  }
}
