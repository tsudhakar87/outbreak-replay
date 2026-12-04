/**
 * Typed async wrapper over the Relate WASM worker.
 *
 * Supports multi-hop time-respecting queries, live Investigation write-backs,
 * PolicyRun shootout aggregates, custom outbreaks, and interactive Cypher execution.
 */
import type {
  BackwardTraceRow,
  ForwardExposureRow,
  InfectedEdge,
  Outbreak,
  PolicyShootoutRow,
  WardJson,
  WorkerError,
  WorkerResponse,
} from "./types.js";

export interface QueryResult<T> {
  rows: T[];
  cypher: string;
  params: unknown;
  elapsed_ms: number;
}

type Pending = {
  resolve: (v: QueryResult<unknown>) => void;
  reject: (e: Error) => void;
};

export class DB {
  private worker: Worker;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private readyPromise: Promise<void>;

  constructor() {
    this.worker = new Worker(new URL("./db.worker.ts", import.meta.url), { type: "module" });
    this.readyPromise = new Promise((resolve, reject) => {
      const onReady = (e: MessageEvent) => {
        const { type, error } = e.data as { type?: string; error?: string };
        if (type === "ready") { this.worker.removeEventListener("message", onReady); resolve(); }
        if (type === "error") { this.worker.removeEventListener("message", onReady); reject(new Error(error)); }
      };
      this.worker.addEventListener("message", onReady);
    });

    this.worker.addEventListener("message", (e) => {
      const data = e.data as (WorkerResponse<unknown> | WorkerError) & { type?: string };
      if (data.type) return;
      const p = this.pending.get(data.id);
      if (!p) return;
      this.pending.delete(data.id);
      if (data.ok) p.resolve((data as WorkerResponse<unknown>).result);
      else p.reject(new Error((data as WorkerError).error));
    });
  }

  ready(): Promise<void> { return this.readyPromise; }

  private async call<T>(cmd: string, payload?: unknown): Promise<QueryResult<T>> {
    await this.readyPromise;
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, {
        resolve: v => resolve(v as QueryResult<T>),
        reject,
      });
      this.worker.postMessage({ id, cmd, payload });
    });
  }

  // ─── Read queries ───────────────────────────────────────────────────────────

  loadWard(json: WardJson, opfsName?: string) {
    return this.call<{ people: number; contacts: number; infected: number; cached?: boolean; opfs?: boolean }>(
      "load-ward",
      { json, opfsName },
    );
  }

  observe(personId: number) {
    return this.call<{
      other_id: number; other_role: string;
      start: number; end: number; duration_s: number; day: number;
    }>("observe", { personId });
  }

  scan(personId: number, outbreakId: string) {
    return this.call<{
      person_id: number; infected_by: number;
      infected_at: number; via_start: number; via_end: number;
    }>("scan", { personId, outbreakId });
  }

  backwardTrace(cases: { id: number; t: number }[], windowStart: number, excluded: number[]) {
    return this.call<BackwardTraceRow>("backward-trace", { cases, windowStart, excluded });
  }

  backwardTraceStep(
    frontier: { id: number; t: number; case_id: number }[],
    windowStart: number,
    excluded: number[],
  ) {
    return this.call<BackwardTraceRow>("backward-trace-step", { frontier, windowStart, excluded });
  }

  forwardExposure(personId: number, since: number, until: number, excluded: number[]) {
    return this.call<ForwardExposureRow>("forward-exposure", { personId, since, until, excluded });
  }

  forwardExposureStep(frontier: { id: number; t: number }[], until: number, excluded: number[]) {
    return this.call<ForwardExposureRow>("forward-exposure-step", { frontier, until, excluded });
  }

  policyShootout() {
    return this.call<PolicyShootoutRow>("policy-shootout");
  }

  runRawCypher(query: string, params?: Record<string, unknown>) {
    return this.call<Record<string, unknown>>("run-raw-cypher", { query, params });
  }

  // ─── Live Write-Back commands ───────────────────────────────────────────────

  startInvestigation(invId: string, outbreakId: string, t: number) {
    return this.call<{ id: string }>("start-investigation", { invId, outbreakId, t });
  }

  recordSwab(invId: string, personId: number, t: number, status: string) {
    return this.call<{ person_id: number; status: string }>("record-swab", { invId, personId, t, status });
  }

  recordQuarantine(invId: string, personId: number, t: number) {
    return this.call<{ person_id: number; at: number }>("record-quarantine", { invId, personId, t });
  }

  recordTrace(invId: string, rows: { personId: number; hop: number; kind: string; t: number; dur: number }[]) {
    return this.call<{ recorded: number }>("record-trace", { invId, rows });
  }

  registerCustomOutbreak(outbreak: Outbreak, edges: InfectedEdge[]) {
    return this.call<{ id: string; infected: number }>("register-custom-outbreak", { outbreak, edges });
  }

  trueChain(outbreakId: string) {
    return this.call<{
      from_id: number; to_id: number;
      t: number; via_start: number; via_end: number;
    }>("true-chain", { outbreakId });
  }
}
