// contagious_at(outbreak, t)
// Who is contagious at time t?  (infected_at + 10 h <= t)
// Powers the chronometer sidebar list.

MATCH (src:Person)-[i:INFECTED {outbreak: $outbreak_id}]->(p:Person)
WHERE i.t + 36000 <= $t
RETURN p.id AS person_id, p.role AS role, i.t AS infected_at
UNION
MATCH (o:Outbreak {id: $outbreak_id})
WHERE o.t0 + 36000 <= $t
RETURN o.origin AS person_id,
       (MATCH (p:Person {id: o.origin}) RETURN p.role LIMIT 1) AS role,
       o.t0 AS infected_at
