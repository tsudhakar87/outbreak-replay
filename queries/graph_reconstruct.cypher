// graph_reconstruct — one expansion step (repeat until nothing improves)
// Earliest-arrival expansion with 10 h latent delay, restricted to infected people.
// This is what the "graph" player uses to reconstruct the outbreak.
//
// $frontier: [{id, t}]  — current frontier of (person_id, earliest_arrival)
// $infected:  [id]      — set of people known to be infected in this outbreak

UNWIND $frontier AS f
MATCH (a:Person {id: f.id})-[c:CONTACT]-(b:Person)
WHERE b.id IN $infected
  AND c.start >= f.t + 36000
WITH b, c ORDER BY c.start
RETURN b.id                   AS id,
       head(collect(c.start)) AS arrival,
       head(collect(c.start)) AS via_start
