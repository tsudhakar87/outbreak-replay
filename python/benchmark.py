#!/usr/bin/env python3
"""
python/benchmark.py — 50-outbreak Policy Shootout stored directly inside data/ward.rl

Runs 50 seeded SIR outbreaks on the real SocioPatterns Lyon hospital contact network
and evaluates three containment policies under STRICTLY EQUAL RULES:
  - Identical reaction lag: 10 min (600 s) after symptom detection
  - Identical isolation bed cap: 4 beds
  - Identical rapid swab budget: 8 swabs (same clinical test)
  - Identical transmission pruning: isolating EITHER infector or recipient blocks transmission

Policies compared:
  1. none   — No tracing / no isolation (unmitigated baseline)
  2. direct — Flat 1-hop badge list: isolates the detected case and swabs its top
              1-hop 24 h contacts ranked by raw contact duration (no multi-case
              intersection, no time-ordered backward source ranking, no 2-hop chains).
  3. graph  — Time-respecting Relate graph tracing: ranks upstream source candidates
              across ALL known positive cases by (cases_reached, recency, duration),
              adds latency-respecting Hop-2 backward chains (t_src2 <= t_mid - 10 h),
              swabs top upstream hubs first, then forward-traces exposed contacts.

Persists 150 (:PolicyRun {seed, origin, t0, policy, infected, quarantined, averted,
swabs, origin_found}) nodes into data/ward.rl so the browser, CLI, and CI can query
every metric transparently via Cypher.

Usage:
    python3 python/benchmark.py
"""
import pathlib
import random
import relate
from simulate import load_adj, simulate, LATENT_S, WINDOW_END

DB = pathlib.Path(__file__).parent.parent / "data" / "ward.rl"

# Shared, identical operational rules for both Direct and Graph policies
REACT_LAG_S = 600   # 10 min response lag after positive alert
MAX_Q       = 4     # 4 quarantine beds
MAX_SWABS   = 8     # 8 rapid swabs per outbreak


def prune_tree(origin: int, t0: int, infected_by: dict, quarantined: dict[int, int]):
    """Re-evaluate transmission tree given {person_id: quarantined_at_t}.
    Blocks transmission if EITHER the infector OR the recipient is isolated at t."""
    edges = sorted(
        [(from_id, to_id, cstart) for to_id, (from_id, cstart, _) in infected_by.items()],
        key=lambda x: x[2],
    )
    infected_at = {origin: t0}
    active = []
    averted = 0
    for frm, to, t in edges:
        inf_t = infected_at.get(frm)
        q_frm = quarantined.get(frm)
        q_to  = quarantined.get(to)
        if inf_t is None or (q_frm is not None and q_frm <= t) or (q_to is not None and q_to <= t):
            averted += 1
        else:
            active.append((frm, to, t))
            infected_at[to] = t
    return infected_at, active, averted


def eval_direct_policy(adj, origin: int, t0: int, infected_by: dict, first_det: tuple[int, int], det_delay: int):
    """Flat 1-hop badge list under EQUAL rules (10 min lag, max 4 beds, max 8 swabs)."""
    q: dict[int, int] = {}
    swabbed: dict[int, bool] = {}
    true_inf_times = {origin: t0, **{to: t for to, (_, t, _) in infected_by.items()}}

    for _ in range(6):
        inf_at, active, _ = prune_tree(origin, t0, infected_by, q)
        dets = [first_det] + [(to, t + det_delay) for _, to, t in active if to != first_det[0]]
        dets.sort(key=lambda x: x[1])
        changed = False
        for pid, det_t in dets:
            if len(q) >= MAX_Q:
                break
            act_t = det_t + REACT_LAG_S
            if act_t > WINDOW_END:
                continue
            # Isolate detected case
            if pid not in q:
                q[pid] = act_t
                changed = True
            # Flat per-case 1-hop 24 h contact dump sorted by raw duration
            dur: dict[int, int] = {}
            for s, e, other in adj.get(pid, []):
                if s > det_t or e < det_t - 86_400 or other == pid:
                    continue
                dur[other] = dur.get(other, 0) + max(20, e - s + 20)
            for other, _ in sorted(dur.items(), key=lambda x: -x[1])[:4]:
                if len(q) >= MAX_Q or len(swabbed) >= MAX_SWABS:
                    break
                if other in q or other in swabbed:
                    continue
                t_c = true_inf_times.get(other)
                is_pos = t_c is not None and t_c <= act_t and other in inf_at
                swabbed[other] = is_pos
                if is_pos:
                    q[other] = act_t
                    changed = True
        if not changed:
            break

    inf_at, _, averted = prune_tree(origin, t0, infected_by, q)
    origin_found = 1 if (origin in q or swabbed.get(origin, False)) else 0
    return len(inf_at), len(q), averted, len(swabbed), origin_found


def eval_graph_policy(adj, origin: int, t0: int, infected_by: dict, first_det: tuple[int, int], det_delay: int):
    """
    Time-respecting Relate graph tracing under EQUAL rules (10 min lag, max 4 beds, max 8 swabs).
    Intersects backward contact history across ALL known positive cases, enforces the 10 h
    latent gap on Hop-2 backward chains (t_src2 <= t_mid - LATENT_S), swabs top upstream
    sources first, then forward-traces exposed contacts.
    """
    q: dict[int, int] = {}
    swabbed: dict[int, bool] = {}
    true_inf_times = {origin: t0, **{to: t for to, (_, t, _) in infected_by.items()}}

    for _ in range(6):
        inf_at, active, _ = prune_tree(origin, t0, infected_by, q)
        dets = [first_det] + [(to, t + det_delay) for _, to, t in active if to != first_det[0]]
        dets.sort(key=lambda x: x[1])
        known_cases: list[tuple[int, int]] = []
        changed = False

        for pid, det_t in dets:
            if len(q) >= MAX_Q:
                break
            act_t = det_t + REACT_LAG_S
            if act_t > WINDOW_END:
                continue
            known_cases.append((pid, det_t))

            # Hop 1: multi-case backward contact ranking
            scores: dict[int, tuple[int, int, int, int]] = {}  # id -> (cases_reached, latest_t, dur, hop)
            hop1_frontier: list[tuple[int, int, int]] = []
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
                    c_cnt, c_lt, c_td, _ = scores.get(other, (0, 0, 0, 1))
                    scores[other] = (c_cnt + 1, max(c_lt, lt), c_td + td, 1)
                    hop1_frontier.append((other, lt, cid))

            # Hop 2: latency-respecting backward expansion (t_src2 <= t_mid - 10 h)
            hop2_acc: dict[int, list] = {}
            for mid_id, mid_t, cid in sorted(hop1_frontier, key=lambda x: -x[1])[:6]:
                cutoff = mid_t - LATENT_S
                if cutoff <= 0:
                    continue
                for s, e, src2 in adj.get(mid_id, []):
                    if s > cutoff or e < cutoff - 86_400 or src2 == mid_id or src2 == cid:
                        continue
                    rec = hop2_acc.setdefault(src2, [set(), 0, 0])
                    rec[0].add(cid)
                    rec[1] = max(rec[1], s)
                    rec[2] += max(20, e - s + 20)
            for src2, (cset, lt, td) in hop2_acc.items():
                if src2 in scores:
                    c_cnt, c_lt, c_td, _ = scores[src2]
                    scores[src2] = (max(c_cnt, len(cset)), max(c_lt, lt), c_td + td, 1)
                elif len(cset) >= 2:
                    scores[src2] = (len(cset), lt, td, 2)

            # Swab top upstream source candidates first
            ranked = sorted(scores.items(), key=lambda kv: (-kv[1][0], kv[1][3], -kv[1][1], -kv[1][2]))
            for cand_id, _ in ranked[:4]:
                if len(q) >= MAX_Q or len(swabbed) >= MAX_SWABS:
                    break
                if cand_id in q or cand_id in swabbed:
                    continue
                t_cand = true_inf_times.get(cand_id)
                is_pos = t_cand is not None and t_cand <= act_t and cand_id in inf_at
                swabbed[cand_id] = is_pos
                if is_pos:
                    q[cand_id] = act_t
                    changed = True

            # Forward-trace contacts from confirmed carriers (using remaining swab budget)
            for q_id in list(q.keys()):
                if len(q) >= MAX_Q or len(swabbed) >= MAX_SWABS:
                    break
                fdur: dict[int, int] = {}
                for s, e, exp_id in adj.get(q_id, []):
                    if s > act_t or e < act_t - LATENT_S or exp_id in q or exp_id in swabbed:
                        continue
                    fdur[exp_id] = fdur.get(exp_id, 0) + max(20, e - s + 20)
                for exp_id, _ in sorted(fdur.items(), key=lambda x: -x[1])[:2]:
                    if len(q) >= MAX_Q or len(swabbed) >= MAX_SWABS:
                        break
                    t_exp = true_inf_times.get(exp_id)
                    is_pos = t_exp is not None and t_exp <= act_t and exp_id in inf_at
                    swabbed[exp_id] = is_pos
                    if is_pos:
                        q[exp_id] = act_t
                        changed = True

            # Isolate detected case itself if beds remain
            if pid not in q and len(q) < MAX_Q:
                q[pid] = act_t
                changed = True

        if not changed:
            break

    inf_at, _, averted = prune_tree(origin, t0, infected_by, q)
    origin_found = 1 if (origin in q or swabbed.get(origin, False)) else 0
    return len(inf_at), len(q), averted, len(swabbed), origin_found


def main():
    db = relate.connect(str(DB))
    adj = load_adj(db)
    people = [r["id"] for r in db.execute("MATCH (p:Person) RETURN p.id AS id ORDER BY p.id")]

    # Deterministically collect 50 non-trivial outbreaks (5–24 secondary infections)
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
        d_cases, d_q, d_av, d_sw, d_orig = eval_direct_policy(adj, origin, t0, infected_by, first_det, det_delay)
        g_cases, g_q, g_av, g_sw, g_orig = eval_graph_policy(adj, origin, t0, infected_by, first_det, det_delay)

        found += 1
        runs_batch.append({"seed": found, "origin": origin, "t0": t0, "policy": "none",   "infected": base_cases, "quarantined": 0,   "averted": 0,    "swabs": 0,    "origin_found": 0})
        runs_batch.append({"seed": found, "origin": origin, "t0": t0, "policy": "direct", "infected": d_cases,    "quarantined": d_q, "averted": d_av, "swabs": d_sw, "origin_found": d_orig})
        runs_batch.append({"seed": found, "origin": origin, "t0": t0, "policy": "graph",  "infected": g_cases,    "quarantined": g_q, "averted": g_av, "swabs": g_sw, "origin_found": g_orig})

    # Write into data/ward.rl (replacing any prior PolicyRun nodes)
    db.execute("MATCH (r:PolicyRun) DETACH DELETE r")
    db.execute(
        "UNWIND $rows AS r "
        "CREATE (:PolicyRun {seed: r.seed, origin: r.origin, t0: r.t0, "
        "policy: r.policy, infected: r.infected, quarantined: r.quarantined, "
        "averted: r.averted, swabs: r.swabs, origin_found: r.origin_found})",
        {"rows": runs_batch},
    )

    # Print verified Cypher aggregate directly from data/ward.rl
    summary = list(db.execute(
        "MATCH (r:PolicyRun) "
        "RETURN r.policy AS policy, count(r) AS runs, "
        "avg(r.infected) AS avg_infected, avg(r.averted) AS avg_averted, "
        "avg(r.quarantined) AS avg_quarantined, avg(r.swabs) AS avg_swabs, "
        "avg(r.origin_found) AS origin_found_rate "
        "ORDER BY avg_infected DESC"
    ))
    print(f"Stored {len(runs_batch)} equal-rules PolicyRun nodes ({found} seeds x 3 policies) in {DB}:")
    for row in summary:
        print(
            f"  {row['policy']:<8} runs={row['runs']}  "
            f"avg_inf={row['avg_infected']:.2f}  "
            f"avg_av={row['avg_averted']:.2f}  "
            f"avg_q={row['avg_quarantined']:.2f}  "
            f"avg_sw={row['avg_swabs']:.2f}  "
            f"origin_found={100*row['origin_found_rate']:.0f}%"
        )
    db.close()


if __name__ == "__main__":
    main()
