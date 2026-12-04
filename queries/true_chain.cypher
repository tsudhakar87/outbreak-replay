// true_chain(outbreak)
// The full transmission tree for one outbreak, returned as (infector, infectee, t) triples.
// Used to build the debrief replay.

MATCH (a:Person)-[i:INFECTED {outbreak: $outbreak_id}]->(b:Person)
RETURN a.id  AS from_id,
       b.id  AS to_id,
       i.t   AS t,
       i.via_start AS contact_start,
       i.via_end   AS contact_end
ORDER BY i.t
