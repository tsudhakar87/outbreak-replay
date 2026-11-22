// ask_graph — one expansion step for the "hint" action
// Q1 exposure expansion from the set of explained cases.
// Returns the 3 people with the most contact minutes after the frontier turns contagious.
// No latent delay here — this is contact exposure, not infection reconstruction.
//
// $frontier:    [{id, t}]  — explained cases and their infection times
// $window_end:  number     — search horizon

UNWIND $frontier AS f
MATCH (a:Person {id: f.id})-[c:CONTACT]-(b:Person)
WHERE c.end >= f.t AND c.start <= $window_end
  AND NOT b.id IN [x IN $frontier | x.id]
RETURN b.id              AS person_id,
       b.role            AS role,
       sum(c.duration_s) AS total_contact_s
ORDER BY total_contact_s DESC
LIMIT 3
