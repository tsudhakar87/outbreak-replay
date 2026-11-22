// scan(person, outbreak)
// Is this person infected in this outbreak?
// Returns the infection time and who infected them (hidden from player until scanned).

MATCH (src:Person)-[i:INFECTED {outbreak: $outbreak_id}]->(p:Person {id: $person_id})
RETURN p.id       AS person_id,
       src.id     AS infected_by,
       i.t        AS infected_at,
       i.via_start AS contact_start,
       i.via_end  AS contact_end
