#!/usr/bin/env python3
"""
python/export_json.py  —  export ward.rl to ward.json for the browser

The browser loads ward.json via fetch() and builds an in-memory Relate DB
(Route 2 from Spike 1).  This export includes contacts, outbreaks and the
hidden INFECTED truth so the browser can run the full game.

Format:
  {
    people:   [{id, role}],
    contacts: [{a, b, start, end, duration_s, day}],
    outbreaks:[{id, origin, t0, infected_count, beta, seed}],
    infected: [{outbreak, from, to, t, via_start, via_end}]
  }

Usage: python python/export_json.py
"""
import json, pathlib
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

db.close()

payload = {"people": people, "contacts": contacts,
           "outbreaks": outbreaks, "infected": infected}
OUT.write_text(json.dumps(payload))
size_kb = OUT.stat().st_size / 1024

print(f"Wrote {OUT}")
print(f"  {size_kb:.0f} KB")
print(f"  {len(people)} people, {len(contacts)} contacts")
print(f"  {len(outbreaks)} outbreaks, {len(infected)} INFECTED edges")
