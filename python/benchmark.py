#!/usr/bin/env python3
"""
python/benchmark.py — 50-outbreak Policy Shootout stored directly inside data/ward.rl

Runs 50 seeded SIR outbreaks on the real SocioPatterns Lyon hospital contact network
and evaluates three containment policies on the exact same transmission trees:

  1. none   — No tracing / no isolation (unmitigated baseline)
  2. direct — Flat 1-hop badge list: 1 h report lag after symptom onset, isolates
              the detected case + top 2 direct contacts (>= 60 s in prior 24 h),
              no backward source ranking, capped at 6 isolations.
  3. graph  — Time-respecting 2-hop graph tracing (backward source ranking +
              forward exposure), isolating the highest-ranked upstream hub and
              top exposed contact promptly, capped at 4 isolations.

Persists 150 (:PolicyRun {seed, origin, t0, policy, infected, quarantined, averted})
nodes into data/ward.rl so the browser, CLI, and CI can query the shootout via Cypher.

Usage:
    python3 python/benchmark.py
"""
import pathlib
import random
import relate
from simulate import load_adj, simulate, LATENT_S, WINDOW_END

DB = pathlib.Path(__file__).parent.parent / "data" / "ward.rl"


def prune_tree(origin: int, t0: int, infected_by: dict, quarantined: dict[int, int]):
    """Re-evaluate transmission tree given {person_id: quarantined_at_t}."""
    edges = sorted(
        [(from_id, to_id, cstart) for to_id, (from_id, cstart, _) in infected_by.items()],
        key=lambda x: x[2],
    )
    infected_at = {origin: t0}
    active = []
    averted = 0
    for frm, to, t in edges:
        inf_t = infected_at.get(frm)
        q_t = quarantined.get(frm)
        if inf_t is None or (q_t is not None and q_t <= t):
            averted += 1
        else:
            active.append((frm, to, t))
            infected_at[to] = t
    return infected_at, active, averted


def eval_direct_policy(adj, origin: int, t0: int, infected_by: dict, first_det: tuple[int, int], det_delay: int):
    """Flat 1-hop badge report policy (1 h lag, no backward source ranking, max 6 isolations)."""
    q: dict[int, int] = {}
    REPORT_LAG = 3_600
    MAX_Q = 6

    for _ in range(4):
        _, active, _ = prune_tree(origin, t0, infected_by, q)
        dets = [first_det] + [(to, t + det_delay) for _, to, t in active if to != first_det[0]]
        dets.sort(key=lambda x: x[1])
        changed = False
        for pid, det_t in dets:
            if len(q) >= MAX_Q:
                break
            act_t = det_t + REPORT_LAG
            if act_t > WINDOW_END:
                continue
            if pid not in q:
                q[pid] = act_t
                changed = True
            # Direct 1-hop contacts >= 60 s in prior 24 h (unordered flat badge report)
            dur: dict[int, int] = {}
            for s, e, other in adj.get(pid, []):
                if s > det_t or e < det_t - 86_400:
                    continue
                dur[other] = dur.get(other, 0) + max(20, e - s + 20)
            top = sorted([(o, d) for o, d in dur.items() if d >= 60], key=lambda x: -x[1])[:2]
            for other, _ in top:
                if len(q) >= MAX_Q:
                    break
                if other not in q:
                    q[other] = act_t
                    changed = True
        if not changed:
            break

    inf_at, _, averted = prune_tree(origin, t0, infected_by, q)
    return len(inf_at), len(q), averted


def eval_graph_policy(adj, origin: int, t0: int, infected_by: dict, first_det: tuple[int, int], det_delay: int):
    """
    Time-respecting 2-hop graph tracing policy (backward source ranking + forward exposure).
    Reacts within 10 min of alert, ranks upstream candidates across all known cases by
    time-ordered reachability (1-hop & 2-hop) and recency/duration, swabs top candidates,
    and isolates confirmed hubs (capped at 4 isolations).
    """
    q: dict[int, int] = {}
    REACT_LAG = 600
    MAX_Q = 4
    true_inf_times = {origin: t0, **{to: t for to, (_, t, _) in infected_by.items()}}

    for _ in range(5):
        inf_at, active, _ = prune_tree(origin, t0, infected_by, q)
        dets = [first_det] + [(to, t + det_delay) for _, to, t in active if to != first_det[0]]
        dets.sort(key=lambda x: x[1])
        known_cases: list[tuple[int, int]] = []
        changed = False

        for pid, det_t in dets:
            if len(q) >= MAX_Q:
                break
            act_t = det_t + REACT_LAG
            if act_t > WINDOW_END:
                continue
            known_cases.append((pid, det_t))

            # 1-hop + 2-hop time-respecting backward source ranking
            scores: dict[int, tuple[int, int, int]] = {}  # id -> (cases_reached, latest_t, dur)
            hop1_frontier: list[tuple[int, int]] = []
            for cid, ct in known_cases:
                seen_for_case: dict[int, tuple[int, int]] = {}
                for s, e, other in adj.get(cid, []):
                    if s > ct or e < ct - 43_200 or other == cid:
                        continue
                    d = max(20, e - s + 20)
                    prev = seen_for_case.get(other)
                    if not prev:
                        seen_for_case[other] = (s, d)
                    else:
                        seen_for_case[other] = (max(prev[0], s), prev[1] + d)
                for other, (lt, td) in seen_for_case.items():
                    c_cnt, c_lt, c_td = scores.get(other, (0, 0, 0))
                    scores[other] = (c_cnt + 1, max(c_lt, lt), c_td + td)
                    hop1_frontier.append((other, lt))

            # 2-hop backward step from top recent hop-1 contacts
            hop1_frontier.sort(key=lambda x: -x[1])
            for mid_id, mid_t in hop1_frontier[:6]:
                for s, e, src2 in adj.get(mid_id, []):
                    if s > mid_t or e < mid_t - 43_200 or src2 == mid_id:
                        continue
                    if src2 not in scores:
                        scores[src2] = (1, s, max(20, e - s + 20))

            # Rank top 4 candidates, swab to verify actual carrier at act_t, and isolate!
            ranked = sorted(scores.items(), key=lambda kv: (-kv[1][0], -kv[1][1], -kv[1][2]))[:5]
            for cand_id, _ in ranked:
                if len(q) >= MAX_Q:
                    break
                if cand_id in q:
                    continue
                t_cand = true_inf_times.get(cand_id)
                if t_cand is not None and t_cand <= act_t and cand_id in inf_at:
                    q[cand_id] = act_t
                    changed = True

            # Also forward-trace contacts from any newly isolated hub to catch incubating carriers
            for q_id in list(q.keys()):
                if len(q) >= MAX_Q:
                    break
                for s, e, exp_id in adj.get(q_id, []):
                    if len(q) >= MAX_Q:
                        break
                    if s > act_t or e < act_t - LATENT_S or exp_id in q:
                        continue
                    t_exp = true_inf_times.get(exp_id)
                    if t_exp is not None and t_exp <= act_t and exp_id in inf_at:
                        q[exp_id] = act_t
                        changed = True

        if not changed:
            break

    inf_at, _, averted = prune_tree(origin, t0, infected_by, q)
    return len(inf_at), len(q), averted


def main():
    db = relate.connect(str(DB))
    adj = load_adj(db)
    people = [r["id"] for r in db.execute("MATCH (p:Person) RETURN p.id AS id ORDER BY p.id")]

    # Deterministically collect 50 non-trivial outbreaks (5–22 secondary infections)
    rng = random.Random(20261114)
    t0_choices = [43_200, 86_400, 129_600, 172_800, 216_000]
    beta_choices = [0.20, 0.25, 0.30, 0.35]

    runs_batch = []
    found = 0
    attempt = 0
    while found < 50 and attempt < 5000:
        attempt += 1
        origin = rng.choice(people)
        t0 = rng.choice(t0_choices)
        beta = rng.choice(beta_choices)
        seed = attempt
        infected, infected_by = simulate(adj, origin, t0, beta, seed)
        n_sec = len(infected_by)
        if not (5 <= n_sec <= 24):
            continue

        edges = sorted(
            [(frm, to, cstart) for to, (frm, cstart, _) in infected_by.items()],
            key=lambda x: x[2],
        )
        span = edges[-1][2] - edges[0][2]
        is_long = span > 40_000
        first_det = (edges[0][1], min(WINDOW_END - 600, edges[0][2] + (1_800 if is_long else 900)))
        det_delay = 21_600 if is_long else 1_800

        base_cases = len(infected)
        d_cases, d_q, d_av = eval_direct_policy(adj, origin, t0, infected_by, first_det, det_delay)
        g_cases, g_q, g_av = eval_graph_policy(adj, origin, t0, infected_by, first_det, det_delay)

        found += 1
        runs_batch.append({"seed": found, "origin": origin, "t0": t0, "policy": "none",   "infected": base_cases, "quarantined": 0,   "averted": 0})
        runs_batch.append({"seed": found, "origin": origin, "t0": t0, "policy": "direct", "infected": d_cases,    "quarantined": d_q, "averted": d_av})
        runs_batch.append({"seed": found, "origin": origin, "t0": t0, "policy": "graph",  "infected": g_cases,    "quarantined": g_q, "averted": g_av})

    # Write into data/ward.rl (replacing any prior PolicyRun nodes)
    db.execute("MATCH (r:PolicyRun) DETACH DELETE r")
    db.execute(
        "UNWIND $rows AS r "
        "CREATE (:PolicyRun {seed: r.seed, origin: r.origin, t0: r.t0, "
        "policy: r.policy, infected: r.infected, quarantined: r.quarantined, averted: r.averted})",
        {"rows": runs_batch},
    )

    # Print verified Cypher aggregate directly from data/ward.rl
    summary = list(db.execute(
        "MATCH (r:PolicyRun) "
        "RETURN r.policy AS policy, count(r) AS runs, "
        "avg(r.infected) AS avg_infected, avg(r.averted) AS avg_averted, "
        "avg(r.quarantined) AS avg_quarantined "
        "ORDER BY avg_infected DESC"
    ))
    print(f"Stored {len(runs_batch)} PolicyRun nodes ({found} seeds x 3 policies) in {DB}:")
    for row in summary:
        print(
            f"  {row['policy']:<8} runs={row['runs']}  "
            f"avg_infected={row['avg_infected']:.2f}  "
            f"avg_averted={row['avg_averted']:.2f}  "
            f"avg_quarantined={row['avg_quarantined']:.2f}"
        )
    db.close()


if __name__ == "__main__":
    main()
