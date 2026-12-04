#!/usr/bin/env python3
"""
python/simulate.py  —  seed Outbreak missions into data/ward.rl

Each mission is one seeded SIR run on the contact network.  Python writes:
  (:Outbreak {id, origin, t0, infected_count, beta, seed})
  (:Person)-[:INFECTED {outbreak, t, via_start, via_end}]->(:Person)

The browser, CLI, and AI rival all read back from the same file.

Usage:
    python python/simulate.py           # write 5 missions; skip existing
    python python/simulate.py --clear   # drop existing missions first
    python python/simulate.py --search  # search for good seeds, then exit
"""
import sys, heapq, pathlib, random, argparse
import relate

DB         = pathlib.Path(__file__).parent.parent / "data" / "ward.rl"
LATENT_S   = 36_000   # 10 h incubation before becoming contagious (seconds)
WINDOW_END = 347_640  # last timestamp in dataset


# ---------------------------------------------------------------------------
# Load contact graph
# ---------------------------------------------------------------------------

def load_adj(db) -> dict[int, list[tuple]]:
    """Undirected adjacency list: id → [(start, end, neighbor_id)] sorted by start."""
    rows = list(db.execute(
        "MATCH (a:Person)-[r:CONTACT]->(b:Person) "
        "RETURN a.id AS a, b.id AS b, r.start AS start, r.end AS end "
        "ORDER BY r.start"
    ))
    adj: dict[int, list[tuple]] = {}
    for r in rows:
        for src, dst in [(r["a"], r["b"]), (r["b"], r["a"])]:
            adj.setdefault(src, []).append((r["start"], r["end"], dst))
    for v in adj.values():
        v.sort()
    return adj


# ---------------------------------------------------------------------------
# Simulation
# ---------------------------------------------------------------------------

def simulate(adj, origin: int, t0: int, beta: float, seed: int):
    """
    SIR on the contact graph with a time-ordered event queue.

    A person infected at t becomes contagious at t + LATENT_S.
    Each contact with a contagious person transmits with probability beta.

    Returns:
      infected:    {person_id: infection_time}
      infected_by: {person_id: (from_id, contact_start, contact_end)}
    """
    rng = random.Random(seed)
    infected: dict[int, int]       = {origin: t0}
    infected_by: dict[int, tuple]  = {}
    queue = [(t0 + LATENT_S, origin)]   # (t_contagious, person_id)

    while queue:
        t_contagious, pid = heapq.heappop(queue)
        for start, end, other_id in adj.get(pid, []):
            if start > WINDOW_END:
                break
            if start < t_contagious:
                continue
            if other_id in infected:
                continue
            if rng.random() < beta:
                infected[other_id]    = start
                infected_by[other_id] = (pid, start, end)
                heapq.heappush(queue, (start + LATENT_S, other_id))

    return infected, infected_by


# ---------------------------------------------------------------------------
# Database writes
# ---------------------------------------------------------------------------

def write_mission(db, ob_id, origin, t0, beta, seed, infected, infected_by) -> int:
    n = len(infected) - 1   # exclude origin
    db.execute(
        "CREATE (:Outbreak {id: $id, origin: $origin, t0: $t0, "
        "infected_count: $n, beta: $beta, seed: $seed})",
        {"id": ob_id, "origin": origin, "t0": t0, "n": n, "beta": beta, "seed": seed}
    )
    batch = [
        {"a": from_id, "b": pid, "ob": ob_id,
         "t": cstart, "vs": cstart, "ve": cend}
        for pid, (from_id, cstart, cend) in infected_by.items()
    ]
    if batch:
        db.execute(
            "UNWIND $rows AS r "
            "MATCH (a:Person {id: r.a}), (b:Person {id: r.b}) "
            "CREATE (a)-[:INFECTED {outbreak: r.ob, t: r.t, "
            "via_start: r.vs, via_end: r.ve}]->(b)",
            {"rows": batch}
        )
    return n


def clear_missions(db):
    db.execute("MATCH (o:Outbreak) DETACH DELETE o")
    db.execute("MATCH ()-[r:INFECTED]->() DELETE r")
    print("Cleared existing Outbreak nodes and INFECTED edges.")


# ---------------------------------------------------------------------------
# Mission catalogue
# ---------------------------------------------------------------------------
# (ob_id, origin_id, t0, beta, seed)
# Seeds chosen to yield 8–16 infections on the ward dataset.
# Run --search to explore alternatives.

MISSIONS = [
    # (ob_id, origin_id, t0_s, beta, seed)
    # Verified to yield 9–16 infections.  Run --search to explore alternatives.
    ("ob-1", 1114, 86_400,  0.20, 1),   # NUR, start of day 2, 12 infected
    ("ob-2", 1168, 172_800, 0.20, 0),   # MED, start of day 3, 15 infected
    ("ob-3", 1320, 140_000, 0.30, 0),   # PAT, mid day 2, 16 infected
    ("ob-4", 1209, 140_000, 0.20, 3),   # ADM, mid day 2, 16 infected
    ("ob-5", 1109, 172_800, 0.20, 2),   # NUR, start of day 3, 11 infected
]


# ---------------------------------------------------------------------------
# Seed search  (--search mode)
# ---------------------------------------------------------------------------

def search(adj, db):
    people = [r["id"] for r in db.execute(
        "MATCH (p:Person) RETURN p.id AS id ORDER BY p.id"
    )]
    t0s   = [86_400, 100_800, 140_000, 172_800]
    betas = [0.20, 0.25, 0.30, 0.35, 0.40, 0.45]
    good  = []
    for origin in people:
        for t0 in t0s:
            for beta in betas:
                for seed in range(5):
                    inf, _ = simulate(adj, origin, t0, beta, seed)
                    n = len(inf) - 1
                    if 8 <= n <= 16:
                        good.append((origin, t0, beta, seed, n))
    good.sort(key=lambda x: x[2])   # sort by beta
    print(f"Found {len(good)} candidates with 8–16 infections:\n")
    print("origin     t0        beta  seed  n")
    for row in good[:30]:
        print(f"  {row[0]:<8} {row[1]:<9} {row[2]:.2f}  {row[3]:<4}  {row[4]}")


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--clear",  action="store_true", help="Delete existing missions first")
    parser.add_argument("--search", action="store_true", help="Search for good seeds, then exit")
    args = parser.parse_args()

    db  = relate.connect(str(DB))
    adj = load_adj(db)

    if args.search:
        search(adj, db)
        db.close()
        return

    if args.clear:
        clear_missions(db)

    for ob_id, origin, t0, beta, seed in MISSIONS:
        existing = list(db.execute(
            "MATCH (o:Outbreak {id: $id}) RETURN o.id", {"id": ob_id}
        ))
        if existing:
            print(f"{ob_id}: already exists — skipping (use --clear to reset)")
            continue

        infected, infected_by = simulate(adj, origin, t0, beta, seed)
        n = write_mission(db, ob_id, origin, t0, beta, seed, infected, infected_by)
        print(f"{ob_id}: origin={origin} t0={t0}s beta={beta} seed={seed} → {n} infected")

    # Verification
    rows = list(db.execute(
        "MATCH (o:Outbreak) RETURN o.id AS id, o.origin AS origin, "
        "o.infected_count AS n ORDER BY o.id"
    ))
    inf_count = list(db.execute("MATCH ()-[r:INFECTED]->() RETURN count(r) AS n"))[0]["n"]
    print(f"\nOutbreaks in DB:  {len(rows)}")
    for r in rows:
        print(f"  {r['id']}: origin={r['origin']}, infected={r['n']}")
    print(f"INFECTED edges:   {inf_count}")

    db.close()


if __name__ == "__main__":
    main()
