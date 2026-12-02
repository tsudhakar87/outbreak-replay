/**
 * Typed async wrapper over the Relate WASM worker.
 *
 * Every method returns a QueryResult<T> that includes both the data rows
 * AND the Cypher string + params — so the UI can display and copy the exact
 * Relate query for every game action.
 */
import type {
  BackwardTraceRow,
  ForwardExposureRow,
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

  private call<T>(cmd: string, payload?: unknown): Promise<QueryResult<T>> {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, {
        resolve: v => resolve(v as QueryResult<T>),
        reject,
      });
      this.worker.postMessage({ id, cmd, payload });
    });
  }

  // ─── Commands ───────────────────────────────────────────────────────────────

  loadWard(json: WardJson) {
    return this.call<{ people: number; contacts: number; infected: number }>(
      "load-ward", json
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

  forwardExposure(personId: number, since: number, until: number, excluded: number[]) {
    return this.call<ForwardExposureRow>("forward-exposure", { personId, since, until, excluded });
  }

  contagiousAt(outbreakId: string, t: number) {
    return this.call<{ person_id: number; role: string; infected_at: number }>(
      "contagious-at", { outbreakId, t }
    );
  }

  couldSpread(outbreakId: string, windowStart: number, windowEnd: number) {
    return this.call<{
      from_id: number; to_id: number;
      start: number; end: number; duration_s: number;
    }>("could-spread", { outbreakId, windowStart, windowEnd });
  }

  askGraph(frontier: { id: number; t: number }[], windowEnd: number) {
    return this.call<{ person_id: number; role: string; total_contact_s: number }>(
      "ask-graph", { frontier, windowEnd }
    );
  }

  graphReconstruct(frontier: { id: number; t: number }[], infected: number[]) {
    return this.call<{ id: number; from_id: number; arrival: number; via_start: number }>(
      "graph-reconstruct", { frontier, infected }
    );
  }

  trueChain(outbreakId: string) {
    return this.call<{
      from_id: number; to_id: number;
      t: number; via_start: number; via_end: number;
    }>("true-chain", { outbreakId });
  }
}
