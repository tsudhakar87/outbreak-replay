/**
 * Typed async wrapper over the Relate WASM worker.
 *
 * Supports multi-hop time-respecting queries, live Investigation write-backs,
 * PolicyRun shootout aggregates, custom outbreaks, interactive Cypher execution,
 * per-query timeout watchdog + automatic worker respawn, and local Four Golden Signals telemetry.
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

export interface DbTelemetry {
  queries: number;
  errors: number;
  respawns: number;
  p50Ms: number;
  p95Ms: number;
  lastMs: number;
  lastError: string | null;
  opfsBacked: boolean;
  opfsHit: boolean;
  lastHydrateMs: number;
}

type Pending = {
  cmd: string;
  resolve: (v: QueryResult<unknown>) => void;
  reject: (e: Error) => void;
  timer: number;
};

const LOAD_TIMEOUT_MS = 35_000;
const QUERY_TIMEOUT_MS = 10_000;
const LATENCY_WINDOW = 60;

function percentile(samples: number[], p: number): number {
  if (!samples.length) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

export class DB {
  private worker!: Worker;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private readyPromise!: Promise<void>;
  private lastWardJson: WardJson | null = null;
  private latencies: number[] = [];
  private queries = 0;
  private errors = 0;
  private respawns = 0;
  private lastError: string | null = null;
  private opfsBacked = false;
  private opfsHit = false;
  private lastHydrateMs = 0;

  onRecovered: ((reason: string) => void) | null = null;

  constructor() {
    this._spawnWorker();
  }

  private _spawnWorker(): void {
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
      clearTimeout(p.timer);
      this.pending.delete(data.id);
      if (data.ok) {
        const res = (data as WorkerResponse<unknown>).result;
        if (p.cmd !== "load-ward") this._recordLatency(res.elapsed_ms);
        p.resolve(res);
      } else {
        const errMsg = (data as WorkerError).error;
        this.errors++;
        this.lastError = errMsg;
        p.reject(new Error(errMsg));
      }
    });

    this.worker.addEventListener("error", (ev) => {
      const msg = ev.message || "Relate WASM worker crashed";
      this._recoverWorker(msg);
    });
  }

  private _recordLatency(ms: number): void {
    this.queries++;
    this.latencies.push(ms);
    if (this.latencies.length > LATENCY_WINDOW) this.latencies.shift();
  }

  private _recoverWorker(reason: string): void {
    this.errors++;
    this.respawns++;
    this.lastError = reason;
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error(`Relate worker reset: ${reason}`));
      this.pending.delete(id);
    }
    try { this.worker.terminate(); } catch { /* ignore */ }
    this._spawnWorker();
    if (this.lastWardJson) {
      // Respawn in-memory (skipping OPFS) so a corrupted OPFS file cannot loop-crash
      void this.loadWard(this.lastWardJson, undefined).catch(() => {});
    }
    this.onRecovered?.(reason);
  }

  ready(): Promise<void> { return this.readyPromise; }

  getTelemetry(): DbTelemetry {
    const lastMs = this.latencies.length ? this.latencies[this.latencies.length - 1] : 0;
    return {
      queries: this.queries,
      errors: this.errors,
      respawns: this.respawns,
      p50Ms: Number(percentile(this.latencies, 50).toFixed(1)),
      p95Ms: Number(percentile(this.latencies, 95).toFixed(1)),
      lastMs: Number(lastMs.toFixed(1)),
      lastError: this.lastError,
      opfsBacked: this.opfsBacked,
      opfsHit: this.opfsHit,
      lastHydrateMs: Math.round(this.lastHydrateMs),
    };
  }

  /** Clear browser Cache API ward entries and Relate OPFS database files. */
  async resetLocalCaches(): Promise<void> {
    if (typeof caches !== "undefined") {
      try {
        const keys = await caches.keys();
        await Promise.all(keys.filter(k => k.startsWith("outbreak-replay-")).map(k => caches.delete(k)));
      } catch { /* ignore */ }
    }
    if (typeof navigator !== "undefined" && navigator.storage?.getDirectory) {
      try {
        const root = await navigator.storage.getDirectory();
        const iter = (root as unknown as { entries?: () => AsyncIterable<[string, FileSystemHandle]> }).entries;
        if (iter) {
          for await (const [name] of iter.call(root)) {
            if (name.includes("outbreak_replay")) {
              await root.removeEntry(name, { recursive: true }).catch(() => {});
            }
          }
        }
      } catch { /* ignore */ }
    }
  }

  private async call<T>(cmd: string, payload?: unknown): Promise<QueryResult<T>> {
    await this.readyPromise;
    const id = ++this.seq;
    const timeoutMs = cmd === "load-ward" ? LOAD_TIMEOUT_MS : QUERY_TIMEOUT_MS;
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        this._recoverWorker(`Query '${cmd}' timed out after ${timeoutMs / 1000}s`);
        reject(new Error(`Query '${cmd}' timed out`));
      }, timeoutMs);
      this.pending.set(id, {
        cmd,
        resolve: v => resolve(v as QueryResult<T>),
        reject,
        timer,
      });
      this.worker.postMessage({ id, cmd, payload });
    });
  }

  // ─── Read queries ───────────────────────────────────────────────────────────

  async loadWard(json: WardJson, opfsName?: string) {
    this.lastWardJson = json;
    const res = await this.call<{
      people: number; contacts: number; infected: number; cached?: boolean; opfs?: boolean;
    }>("load-ward", { json, opfsName });
    const row = res.rows[0];
    this.opfsHit = Boolean(row?.cached);
    this.opfsBacked = Boolean(row?.cached || row?.opfs);
    this.lastHydrateMs = res.elapsed_ms;
    return res;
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

  twoHopTemporalChain(
    cases: { id: number; t: number }[],
    minLag: number,
    windowStart: number,
    excluded: number[],
  ) {
    return this.call<import("./types.js").TwoHopChainRow>("two-hop-temporal-chain", {
      cases,
      minLag,
      windowStart,
      excluded,
    });
  }

  flatBadgeList(personId: number, until: number, windowStart: number, excluded: number[]) {
    return this.call<import("./types.js").FlatBadgeRow>("flat-badge-list", {
      personId,
      until,
      windowStart,
      excluded,
    });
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
