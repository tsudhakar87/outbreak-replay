// scan(person, outbreak)
// Is this person infected in this outbreak (including Patient Zero)?
// Returns the infection time and who infected them (-1 for Patient Zero).

MATCH (src:Person)-[i:INFECTED {outbreak: $outbreak_id}]->(p:Person {id: $person_id})
RETURN p.id        AS person_id,
       src.id      AS infected_by,
       i.t         AS infected_at,
       i.via_start AS contact_start,
       i.via_end   AS contact_end
UNION
MATCH (o:Outbreak {id: $outbreak_id})
WHERE o.origin = $person_id
RETURN o.origin AS person_id,
       -1       AS infected_by,
       o.t0     AS infected_at,
       o.t0     AS contact_start,
       o.t0     AS contact_end
