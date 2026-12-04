#!/usr/bin/env python3
"""
python/export_json.py — export data/ward.rl to public/ward.json for the browser.

Exports contacts, outbreaks, hidden INFECTED truth, and the 50-outbreak PolicyRun
benchmark so @relate/relate-wasm loads the complete ward graph in-browser.

Usage: python3 python/export_json.py
"""
import json
import pathlib
import relate

DB  = pathlib.Path(__file__).parent.parent / "data" / "ward.rl"
OUT = pathlib.Path(__file__).parent.parent / "public" / "ward.json"

OUT.parent.mkdir(parents=True, exist_ok=True)

db = relate.connect(str(DB))

people = [
    {"id": r["id"], "role": r["role"]}
    for r in db.execute(
        "MATCH (p:Person) RETURN p.id AS id, p.role AS role ORDER BY p.id"
    )
]

contacts = [
    {"a": r["a"], "b": r["b"], "start": r["start"], "end": r["end"],
     "duration_s": r["dur"], "day": r["day"]}
    for r in db.execute(
        "MATCH (a:Person)-[r:CONTACT]->(b:Person) "
        "RETURN a.id AS a, b.id AS b, r.start AS start, r.end AS end, "
        "r.duration_s AS dur, r.day AS day "
        "ORDER BY r.start"
    )
]

outbreaks = [
    {"id": r["id"], "origin": r["origin"], "t0": r["t0"],
     "infected_count": r["n"], "beta": r["beta"], "seed": r["seed"]}
    for r in db.execute(
        "MATCH (o:Outbreak) RETURN o.id AS id, o.origin AS origin, o.t0 AS t0, "
        "o.infected_count AS n, o.beta AS beta, o.seed AS seed ORDER BY o.id"
    )
]

infected = [
    {"outbreak": r["ob"], "from": r["a"], "to": r["b"],
     "t": r["t"], "via_start": r["vs"], "via_end": r["ve"]}
    for r in db.execute(
        "MATCH (a:Person)-[i:INFECTED]->(b:Person) "
        "RETURN i.outbreak AS ob, a.id AS a, b.id AS b, "
        "i.t AS t, i.via_start AS vs, i.via_end AS ve "
        "ORDER BY i.outbreak, i.t"
    )
]

policy_runs = [
    {"seed": r["seed"], "origin": r["origin"], "t0": r["t0"], "policy": r["policy"],
     "infected": r["infected"], "quarantined": r["quarantined"], "averted": r["averted"],
     "swabs": r["swabs"], "origin_found": r["origin_found"]}
    for r in db.execute(
        "MATCH (r:PolicyRun) "
        "RETURN r.seed AS seed, r.origin AS origin, r.t0 AS t0, r.policy AS policy, "
        "r.infected AS infected, r.quarantined AS quarantined, r.averted AS averted, "
        "r.swabs AS swabs, r.origin_found AS origin_found "
        "ORDER BY r.seed, r.policy"
    )
]

db.close()

payload = {
    "people": people,
    "contacts": contacts,
    "outbreaks": outbreaks,
    "infected": infected,
    "policyRuns": policy_runs,
}
OUT.write_text(json.dumps(payload))
size_kb = OUT.stat().st_size / 1024

print(f"Wrote {OUT}")
print(f"  {size_kb:.0f} KB")
print(f"  {len(people)} people, {len(contacts)} contacts")
print(f"  {len(outbreaks)} outbreaks, {len(infected)} INFECTED edges, {len(policy_runs)} PolicyRuns")
