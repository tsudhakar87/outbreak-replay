/**
 * Relate WASM worker — all database work happens here.
 *
 * Every handler returns { rows, cypher, params, elapsed_ms } so the main
 * thread can display the exact query that produced each result ("Show Cypher").
 *
 * OPFS (durable storage) requires a dedicated worker — this file is that worker.
 */
import init, { RelateDb } from "@relate/relate-wasm";
import wasmUrl from "@relate/relate-wasm/relate_bg.wasm?url";
import type { WardJson } from "./types.js";

let db: RelateDb | null = null;

function cypher(query: string, params: Record<string, unknown> = {}) {
  if (!db) throw new Error("DB not ready");
  const t0  = performance.now();
  const raw = db.execute(query, JSON.stringify(params));
  const result = JSON.parse(raw) as { rows?: unknown[]; error?: string };
  if (result.error) throw new Error(result.error);
  return {
    rows:       result.rows ?? [],
    cypher:     query.trim(),
    params,
    elapsed_ms: performance.now() - t0,
  };
}

// ─── Ward loading ─────────────────────────────────────────────────────────────

async function loadWard(json: WardJson) {
  if (db) (db as RelateDb & { close?: () => void }).close?.();
  db = new RelateDb();

  const BATCH = 500;

  // People
  for (let i = 0; i < json.people.length; i += BATCH)
    cypher("UNWIND $rows AS r CREATE (:Person {id: r.id, role: r.role})",
      { rows: json.people.slice(i, i + BATCH) });

  // Contacts
  for (let i = 0; i < json.contacts.length; i += BATCH)
    cypher(
      `UNWIND $rows AS r
       MATCH (a:Person {id: r.a}), (b:Person {id: r.b})
       CREATE (a)-[:CONTACT {start: r.start, end: r.end, duration_s: r.dur, day: r.day}]->(b)`,
      { rows: json.contacts.slice(i, i + BATCH)
          .map(c => ({ a: c.a, b: c.b, start: c.start, end: c.end, dur: c.duration_s, day: c.day })) }
    );

  // Outbreaks
  if (json.outbreaks.length)
    cypher("UNWIND $rows AS r CREATE (:Outbreak {id: r.id, origin: r.origin, t0: r.t0, infected_count: r.n, beta: r.beta, seed: r.seed})",
      { rows: json.outbreaks.map(o => ({ ...o, n: o.infected_count })) });

  // INFECTED edges
  if (json.infected.length)
    for (let i = 0; i < json.infected.length; i += BATCH)
      cypher(
        `UNWIND $rows AS r
         MATCH (a:Person {id: r.a}), (b:Person {id: r.b})
         CREATE (a)-[:INFECTED {outbreak: r.ob, t: r.t, via_start: r.vs, via_end: r.ve}]->(b)`,
        { rows: json.infected.slice(i, i + BATCH)
            .map(e => ({ a: e.from, b: e.to, ob: e.outbreak, t: e.t, vs: e.via_start, ve: e.via_end })) }
      );

  // Verify
  const counts = cypher(
    "MATCH (p:Person) RETURN count(p) AS people, count{()-[:CONTACT]->()} AS contacts, count{()-[:INFECTED]->()} AS infected"
  );
  return counts;
}

// ─── Game action queries ──────────────────────────────────────────────────────

const QUERIES = {
  observe: `
    MATCH (p:Person {id: $personId})-[c:CONTACT]-(other:Person)
    RETURN other.id      AS other_id,
           other.role    AS other_role,
           c.start       AS start,
           c.end         AS end,
           c.duration_s  AS duration_s,
           c.day         AS day
    ORDER BY c.start`,

  scan: `
    MATCH (src:Person)-[i:INFECTED {outbreak: $outbreakId}]->(p:Person {id: $personId})
    RETURN p.id        AS person_id,
           src.id      AS infected_by,
           i.t         AS infected_at,
           i.via_start AS via_start,
           i.via_end   AS via_end`,

  contagiousAt: `
    MATCH (src:Person)-[i:INFECTED {outbreak: $outbreakId}]->(p:Person)
    WHERE i.t + 36000 <= $t
    RETURN p.id AS person_id, p.role AS role, i.t AS infected_at
    UNION
    MATCH (o:Outbreak {id: $outbreakId})
    WHERE o.t0 + 36000 <= $t
    MATCH (p:Person {id: o.origin})
    RETURN p.id AS person_id, p.role AS role, o.t0 AS infected_at`,

  couldSpread: `
    MATCH (src:Person)-[i:INFECTED {outbreak: $outbreakId}]->(contagious:Person)
    WHERE i.t + 36000 <= $windowEnd
    MATCH (contagious)-[c:CONTACT]-(other:Person)
    WHERE c.start >= $windowStart AND c.end <= $windowEnd
      AND NOT EXISTS {
        MATCH ()-[j:INFECTED {outbreak: $outbreakId}]->(other)
        WHERE j.t < $windowEnd
      }
    RETURN contagious.id  AS from_id,
           other.id       AS to_id,
           c.start        AS start,
           c.end          AS end,
           c.duration_s   AS duration_s
    ORDER BY c.start`,

  askGraph: `
    UNWIND $frontier AS f
    MATCH (a:Person {id: f.id})-[c:CONTACT]-(b:Person)
    WHERE c.end >= f.t AND c.start <= $windowEnd
      AND NOT b.id IN [x IN $frontier | x.id]
    RETURN b.id              AS person_id,
           b.role            AS role,
           sum(c.duration_s) AS total_contact_s
    ORDER BY total_contact_s DESC
    LIMIT 3`,

  graphReconstruct: `
    UNWIND $frontier AS f
    MATCH (a:Person {id: f.id})-[c:CONTACT]-(b:Person)
    WHERE b.id IN $infected AND c.start >= f.t + 36000
    WITH b, c ORDER BY c.start
    RETURN b.id                   AS id,
           head(collect(c.start)) AS arrival,
           head(collect(c.start)) AS via_start`,

  trueChain: `
    MATCH (a:Person)-[i:INFECTED {outbreak: $outbreakId}]->(b:Person)
    RETURN a.id        AS from_id,
           b.id        AS to_id,
           i.t         AS t,
           i.via_start AS via_start,
           i.via_end   AS via_end
    ORDER BY i.t`,
};

// ─── Message dispatch ─────────────────────────────────────────────────────────

self.addEventListener("message", async (e) => {
  const { id, cmd, payload } = e.data as { id: number; cmd: string; payload: unknown };
  try {
    let result;
    if (cmd === "load-ward") {
      result = await loadWard(payload as WardJson);
    } else if (cmd === "observe") {
      const { personId } = payload as { personId: number };
      result = cypher(QUERIES.observe, { personId });
    } else if (cmd === "scan") {
      const { personId, outbreakId } = payload as { personId: number; outbreakId: string };
      result = cypher(QUERIES.scan, { personId, outbreakId });
    } else if (cmd === "contagious-at") {
      const { outbreakId, t } = payload as { outbreakId: string; t: number };
      result = cypher(QUERIES.contagiousAt, { outbreakId, t });
    } else if (cmd === "could-spread") {
      const { outbreakId, windowStart, windowEnd } = payload as { outbreakId: string; windowStart: number; windowEnd: number };
      result = cypher(QUERIES.couldSpread, { outbreakId, windowStart, windowEnd });
    } else if (cmd === "ask-graph") {
      const { frontier, windowEnd } = payload as { frontier: { id: number; t: number }[]; windowEnd: number };
      result = cypher(QUERIES.askGraph, { frontier, windowEnd });
    } else if (cmd === "graph-reconstruct") {
      const { frontier, infected } = payload as { frontier: { id: number; t: number }[]; infected: number[] };
      result = cypher(QUERIES.graphReconstruct, { frontier, infected });
    } else if (cmd === "true-chain") {
      const { outbreakId } = payload as { outbreakId: string };
      result = cypher(QUERIES.trueChain, { outbreakId });
    } else {
      throw new Error(`Unknown cmd: ${cmd}`);
    }
    self.postMessage({ id, ok: true, result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    self.postMessage({ id, ok: false, error: msg });
  }
});

// Initialise WASM on worker startup
init(wasmUrl)
  .then(() => self.postMessage({ type: "ready" }))
  .catch(err => self.postMessage({ type: "error", error: String(err) }));
