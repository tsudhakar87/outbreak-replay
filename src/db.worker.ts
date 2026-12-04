/**
 * Relate WASM worker — all database reads and live write-backs happen here.
 *
 * Every handler returns { rows, cypher, params, elapsed_ms } so the interactive
 * Relate Cypher Explorer can inspect, edit, and re-run live queries in-browser.
 */
import init, { RelateDb } from "@relate/relate-wasm";
import wasmUrl from "@relate/relate-wasm/relate_bg.wasm?url";
import type { InfectedEdge, Outbreak, WardJson } from "./types.js";

let db: RelateDb | null = null;

function dedent(q: string): string {
  const lines = q.replace(/^\n+|\n+$/g, "").split("\n");
  const indents = lines.filter(l => l.trim()).map(l => l.match(/^ */)![0].length);
  const minIndent = indents.length ? Math.min(...indents) : 0;
  return lines.map(l => l.slice(minIndent)).join("\n");
}

function cypher(query: string, params: Record<string, unknown> = {}) {
  if (!db) throw new Error("DB not ready");
  const t0  = performance.now();
  const raw = db.execute(query, JSON.stringify(params));
  const result = JSON.parse(raw) as { rows?: unknown[]; error?: string };
  if (result.error) throw new Error(result.error);
  return {
    rows:       result.rows ?? [],
    cypher:     dedent(query),
    params,
    elapsed_ms: performance.now() - t0,
  };
}

// ─── Ward loading (with optional native Relate OPFS cache) ───────────────────

async function loadWard(json: WardJson, opfsName?: string) {
  const tStart = performance.now();
  if (db) {
    try { db.free(); } catch { /* ignore */ }
    db = null;
  }

  let usingOpfs = false;
  if (opfsName) {
    try {
      db = await RelateDb.open(`opfs://${opfsName}`);
      usingOpfs = true;
    } catch {
      // Private browsing, multi-tab lock, or unsupported OPFS — fall back to memory.
      db = new RelateDb();
    }
  } else {
    db = new RelateDb();
  }

  // Fast path: if persistent OPFS DB already holds this exact ward dataset, skip all inserts!
  if (usingOpfs) {
    try {
      const check = cypher(
        "MATCH (p:Person) RETURN count(p) AS people, count{()-[:CONTACT]->()} AS contacts, count{(:Outbreak)} AS outbreaks, count{(:PolicyRun)} AS runs"
      );
      const row = (check.rows[0] ?? {}) as {
        people?: number; contacts?: number; outbreaks?: number; runs?: number;
      };
      const expectedRuns = json.policyRuns?.length ?? 0;
      if (
        row.people === json.people.length &&
        row.contacts === json.contacts.length &&
        (row.outbreaks ?? 0) >= json.outbreaks.length &&
        row.runs === expectedRuns
      ) {
        return {
          rows: [{ people: row.people, contacts: row.contacts, infected: json.infected.length, cached: true }],
          cypher: `/* OPFS cache hit: opfs://${opfsName} */`,
          params: { opfsName, cached: true },
          elapsed_ms: performance.now() - tStart,
        };
      }
      db.reset();
    } catch {
      try { db.reset(); } catch {
        try { db.free(); } catch { /* ignore */ }
        db = new RelateDb();
        usingOpfs = false;
      }
    }
  }

  const BATCH = 2000;

  for (let i = 0; i < json.people.length; i += BATCH)
    cypher("UNWIND $rows AS r CREATE (:Person {id: r.id, role: r.role})",
      { rows: json.people.slice(i, i + BATCH) });

  for (let i = 0; i < json.contacts.length; i += BATCH)
    cypher(
      `UNWIND $rows AS r
       MATCH (a:Person {id: r.a}), (b:Person {id: r.b})
       CREATE (a)-[:CONTACT {start: r.start, end: r.end, duration_s: r.dur, day: r.day}]->(b)`,
      {
        rows: json.contacts.slice(i, i + BATCH).map(c =>
          Array.isArray(c)
            ? { a: c[0], b: c[1], start: c[2], end: c[3], dur: c[4], day: c[5] }
            : { a: c.a, b: c.b, start: c.start, end: c.end, dur: c.duration_s, day: c.day },
        ),
      }
    );

  if (json.outbreaks.length)
    cypher("UNWIND $rows AS r CREATE (:Outbreak {id: r.id, origin: r.origin, t0: r.t0, infected_count: r.n, beta: r.beta, seed: r.seed})",
      { rows: json.outbreaks.map(o => ({ ...o, n: o.infected_count })) });

  if (json.infected.length)
    for (let i = 0; i < json.infected.length; i += BATCH)
      cypher(
        `UNWIND $rows AS r
         MATCH (a:Person {id: r.a}), (b:Person {id: r.b})
         CREATE (a)-[:INFECTED {outbreak: r.ob, t: r.t, via_start: r.vs, via_end: r.ve}]->(b)`,
        { rows: json.infected.slice(i, i + BATCH)
            .map(e => ({ a: e.from, b: e.to, ob: e.outbreak, t: e.t, vs: e.via_start, ve: e.via_end })) }
      );

  if (json.policyRuns?.length)
    cypher(
      `UNWIND $rows AS r
       CREATE (:PolicyRun {seed: r.seed, origin: r.origin, t0: r.t0, policy: r.policy,
                           infected: r.infected, quarantined: r.quarantined, averted: r.averted,
                           swabs: r.swabs, origin_found: r.origin_found})`,
      {
        rows: json.policyRuns.map(r => ({
          ...r,
          swabs: r.swabs ?? 0,
          origin_found: r.origin_found ?? 0,
        })),
      }
    );

  const counts = cypher(
    "MATCH (p:Person) RETURN count(p) AS people, count{()-[:CONTACT]->()} AS contacts, count{()-[:INFECTED]->()} AS infected"
  );
  return {
    ...counts,
    rows: counts.rows.map(r => ({ ...(r as Record<string, unknown>), cached: false, opfs: usingOpfs })),
    elapsed_ms: performance.now() - tStart,
  };
}

// ─── Named Cypher queries ─────────────────────────────────────────────────────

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
           i.via_end   AS via_end
    UNION
    MATCH (o:Outbreak {id: $outbreakId})
    WHERE o.origin = $personId
    RETURN o.origin AS person_id,
           -1       AS infected_by,
           o.t0     AS infected_at,
           o.t0     AS via_start,
           o.t0     AS via_end`,

  backwardTrace: `
    UNWIND $cases AS k
    MATCH (src:Person)-[c:CONTACT]-(caseNode:Person {id: k.id})
    WHERE c.start <= k.t AND c.end >= $windowStart
      AND NOT src.id IN $excluded
    WITH src, k.id AS case_id,
         max(c.start) AS latest_contact,
         sum(c.duration_s) AS contact_s
    RETURN src.id                  AS person_id,
           src.role                AS role,
           count(DISTINCT case_id) AS cases_reached,
           max(latest_contact)     AS latest_contact,
           sum(contact_s)          AS total_contact_s
    ORDER BY cases_reached DESC, latest_contact DESC, total_contact_s DESC
    LIMIT 4`,

  backwardTraceStep: `
    UNWIND $frontier AS f
    MATCH (src:Person)-[c:CONTACT]-(node:Person {id: f.id})
    WHERE c.start <= f.t AND c.end >= $windowStart
      AND NOT src.id IN $excluded
    WITH src, f.id AS via_id, f.case_id AS case_id,
         max(c.start) AS latest_contact,
         sum(c.duration_s) AS contact_s
    RETURN src.id                  AS person_id,
           src.role                AS role,
           max(via_id)             AS via_id,
           count(DISTINCT case_id) AS cases_reached,
           max(latest_contact)     AS latest_contact,
           sum(contact_s)          AS total_contact_s
    ORDER BY cases_reached DESC, total_contact_s DESC, latest_contact DESC
    LIMIT 6`,

  twoHopTemporalChain: `
    UNWIND $cases AS k
    MATCH (mid:Person)-[c2:CONTACT]-(caseNode:Person {id: k.id})
    WHERE c2.start <= k.t - $minLag
      AND c2.end >= $windowStart
      AND NOT mid.id IN $excluded
    WITH mid, k.id AS case_id,
         max(c2.start) AS hop1_t,
         sum(c2.duration_s) AS hop1_dur
    ORDER BY hop1_dur DESC
    LIMIT 10
    MATCH (src:Person)-[c1:CONTACT]-(mid)
    WHERE c1.start <= hop1_t - 36000
      AND c1.end >= $windowStart - 86400
      AND NOT src.id IN $excluded
      AND src.id <> case_id
    WITH src, mid, case_id, hop1_t, hop1_dur,
         max(c1.start) AS hop2_t,
         sum(c1.duration_s) AS hop2_dur
    RETURN src.id                  AS person_id,
           src.role                AS role,
           max(mid.id)             AS via_id,
           max(mid.role)           AS via_role,
           count(DISTINCT case_id) AS cases_reached,
           max(hop2_t)             AS hop2_t,
           max(hop1_t)             AS hop1_t,
           sum(hop2_dur)           AS total_contact_s,
           sum(hop1_dur)           AS via_contact_s
    ORDER BY cases_reached DESC, total_contact_s DESC
    LIMIT 6`,

  flatBadgeList: `
    MATCH (src:Person)-[c:CONTACT]-(caseNode:Person {id: $personId})
    WHERE c.start <= $until
      AND c.end >= $windowStart
      AND NOT src.id IN $excluded
    RETURN src.id            AS person_id,
           src.role          AS role,
           max(c.start)      AS latest_contact,
           sum(c.duration_s) AS total_contact_s
    ORDER BY latest_contact DESC, total_contact_s DESC
    LIMIT 5`,

  forwardExposure: `
    MATCH (src:Person {id: $personId})-[c:CONTACT]-(exposed:Person)
    WHERE c.end >= $since AND c.start <= $until
      AND NOT exposed.id IN $excluded
    RETURN exposed.id        AS person_id,
           exposed.role      AS role,
           min(c.start)      AS first_exposure,
           max(c.end)        AS last_exposure,
           sum(c.duration_s) AS total_contact_s
    ORDER BY total_contact_s DESC, first_exposure ASC
    LIMIT 5`,

  forwardExposureStep: `
    UNWIND $frontier AS f
    MATCH (src:Person {id: f.id})-[c:CONTACT]-(exposed:Person)
    WHERE c.end >= f.t AND c.start <= $until
      AND NOT exposed.id IN $excluded
    WITH exposed, f.id AS via_id,
         min(CASE WHEN f.t > c.start THEN f.t ELSE c.start END) AS arrival,
         sum(c.duration_s) AS contact_s
    RETURN exposed.id     AS person_id,
           exposed.role   AS role,
           via_id         AS via_id,
           min(arrival)   AS first_exposure,
           sum(contact_s) AS total_contact_s
    ORDER BY total_contact_s DESC, first_exposure ASC
    LIMIT 6`,

  startInvestigation: `
    CREATE (inv:Investigation {id: $invId, outbreak: $outbreakId, started_at: $t})
    RETURN inv.id AS id`,

  recordSwab: `
    MATCH (inv:Investigation {id: $invId}), (p:Person {id: $personId})
    CREATE (inv)-[:SWABBED {at: $t, status: $status}]->(p)
    RETURN p.id AS person_id, $status AS status`,

  recordQuarantine: `
    MATCH (inv:Investigation {id: $invId}), (p:Person {id: $personId})
    CREATE (inv)-[:QUARANTINED {at: $t}]->(p)
    RETURN p.id AS person_id, $t AS at`,

  recordTrace: `
    UNWIND $rows AS r
    MATCH (inv:Investigation {id: $invId}), (p:Person {id: r.personId})
    CREATE (inv)-[:TRACED {hop: r.hop, kind: r.kind, at: r.t, duration_s: r.dur}]->(p)
    RETURN count(p) AS recorded`,

  policyShootout: `
    MATCH (r:PolicyRun)
    RETURN r.policy           AS policy,
           count(r)           AS runs,
           avg(r.infected)    AS avg_infected,
           avg(r.averted)     AS avg_averted,
           avg(r.quarantined) AS avg_quarantined,
           avg(r.swabs)       AS avg_swabs,
           avg(r.origin_found) AS origin_found_rate,
           sum(r.averted)     AS total_averted,
           sum(r.quarantined) AS total_quarantined
    ORDER BY avg_infected DESC`,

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
    WITH f.id AS from_id, b, min(c.start) AS earliest
    RETURN b.id AS id, from_id, earliest AS arrival, earliest AS via_start
    ORDER BY arrival`,

  trueChain: `
    MATCH (a:Person)-[i:INFECTED {outbreak: $outbreakId}]->(b:Person)
    RETURN a.id        AS from_id,
           b.id        AS to_id,
           i.t         AS t,
           i.via_start AS via_start,
           i.via_end   AS via_end
    ORDER BY i.t`,
};

// ─── Strict FIFO message queue (prevents interleaving during async OPFS open) ─

let workerQueue: Promise<void> = Promise.resolve();

self.addEventListener("message", (e) => {
  const { id, cmd, payload } = e.data as { id: number; cmd: string; payload: unknown };
  workerQueue = workerQueue.then(async () => {
    try {
      let result;
      if (cmd === "load-ward") {
        const p = payload as { json?: WardJson; opfsName?: string } & Partial<WardJson>;
        result = await loadWard(p.json ?? (payload as WardJson), p.opfsName);
      } else if (cmd === "observe") {
        const { personId } = payload as { personId: number };
        result = cypher(QUERIES.observe, { personId });
      } else if (cmd === "scan") {
        const { personId, outbreakId } = payload as { personId: number; outbreakId: string };
        result = cypher(QUERIES.scan, { personId, outbreakId });
      } else if (cmd === "backward-trace") {
        const { cases, windowStart, excluded } = payload as {
          cases: { id: number; t: number }[];
          windowStart: number;
          excluded: number[];
        };
        result = cypher(QUERIES.backwardTrace, { cases, windowStart, excluded });
      } else if (cmd === "backward-trace-step") {
        const { frontier, windowStart, excluded } = payload as {
          frontier: { id: number; t: number; case_id: number }[];
          windowStart: number;
          excluded: number[];
        };
        result = cypher(QUERIES.backwardTraceStep, { frontier, windowStart, excluded });
      } else if (cmd === "two-hop-temporal-chain") {
        const { cases, minLag, windowStart, excluded } = payload as {
          cases: { id: number; t: number }[];
          minLag: number;
          windowStart: number;
          excluded: number[];
        };
        result = cypher(QUERIES.twoHopTemporalChain, { cases, minLag, windowStart, excluded });
      } else if (cmd === "flat-badge-list") {
        const { personId, until, windowStart, excluded } = payload as {
          personId: number;
          until: number;
          windowStart: number;
          excluded: number[];
        };
        result = cypher(QUERIES.flatBadgeList, { personId, until, windowStart, excluded });
      } else if (cmd === "forward-exposure") {
        const { personId, since, until, excluded } = payload as {
          personId: number;
          since: number;
          until: number;
          excluded: number[];
        };
        result = cypher(QUERIES.forwardExposure, { personId, since, until, excluded });
      } else if (cmd === "forward-exposure-step") {
        const { frontier, until, excluded } = payload as {
          frontier: { id: number; t: number }[];
          until: number;
          excluded: number[];
        };
        result = cypher(QUERIES.forwardExposureStep, { frontier, until, excluded });
      } else if (cmd === "start-investigation") {
        result = cypher(QUERIES.startInvestigation, payload as Record<string, unknown>);
      } else if (cmd === "record-swab") {
        result = cypher(QUERIES.recordSwab, payload as Record<string, unknown>);
      } else if (cmd === "record-quarantine") {
        result = cypher(QUERIES.recordQuarantine, payload as Record<string, unknown>);
      } else if (cmd === "record-trace") {
        result = cypher(QUERIES.recordTrace, payload as Record<string, unknown>);
      } else if (cmd === "register-custom-outbreak") {
        const { outbreak, edges } = payload as { outbreak: Outbreak; edges: InfectedEdge[] };
        cypher("MATCH (o:Outbreak {id: $id}) DETACH DELETE o", { id: outbreak.id });
        cypher("MATCH ()-[r:INFECTED {outbreak: $id}]->() DELETE r", { id: outbreak.id });
        cypher(
          "CREATE (:Outbreak {id: $id, origin: $origin, t0: $t0, infected_count: $n, beta: $beta, seed: $seed})",
          { id: outbreak.id, origin: outbreak.origin, t0: outbreak.t0, n: outbreak.infected_count, beta: outbreak.beta, seed: outbreak.seed }
        );
        if (edges.length) {
          cypher(
            `UNWIND $rows AS r
             MATCH (a:Person {id: r.a}), (b:Person {id: r.b})
             CREATE (a)-[:INFECTED {outbreak: r.ob, t: r.t, via_start: r.vs, via_end: r.ve}]->(b)`,
            { rows: edges.map(e => ({ a: e.from, b: e.to, ob: e.outbreak, t: e.t, vs: e.via_start, ve: e.via_end })) }
          );
        }
        result = {
          rows: [{ id: outbreak.id, infected: edges.length }],
          cypher: `CREATE (:Outbreak {id: "${outbreak.id}", origin: ${outbreak.origin}, t0: ${outbreak.t0}})`,
          params: { id: outbreak.id, edges: edges.length },
          elapsed_ms: 1.0,
        };
      } else if (cmd === "policy-shootout") {
        result = cypher(QUERIES.policyShootout);
      } else if (cmd === "run-raw-cypher") {
        const { query, params } = payload as { query: string; params?: Record<string, unknown> };
        result = cypher(query, params ?? {});
      } else if (cmd === "contagious-at") {
        result = cypher(QUERIES.contagiousAt, payload as Record<string, unknown>);
      } else if (cmd === "could-spread") {
        result = cypher(QUERIES.couldSpread, payload as Record<string, unknown>);
      } else if (cmd === "ask-graph") {
        result = cypher(QUERIES.askGraph, payload as Record<string, unknown>);
      } else if (cmd === "graph-reconstruct") {
        result = cypher(QUERIES.graphReconstruct, payload as Record<string, unknown>);
      } else if (cmd === "true-chain") {
        result = cypher(QUERIES.trueChain, payload as Record<string, unknown>);
      } else {
        throw new Error(`Unknown cmd: ${cmd}`);
      }
      self.postMessage({ id, ok: true, result });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      self.postMessage({ id, ok: false, error: msg });
    }
  });
});

init({ module_or_path: wasmUrl })
  .then(() => self.postMessage({ type: "ready" }))
  .catch(err => self.postMessage({ type: "error", error: String(err) }));
