// forward_exposure_step — iterative time-respecting multi-hop forward expansion (1 round)
// Given $frontier = [{id, t}], finds contacts occurring AFTER f.t up to NOW ($until),
// tracking earliest arrival time per exposed person. Repeat 2 rounds to catch both
// direct (Hop 1) and secondary (Hop 2) time-ordered exposures.
//
// $frontier: [{id, t}] — exposed/contagious frontier with earliest arrival timestamps
// $until:    number    — current live ward clock (NOW)
// $excluded: [id]      — already visited or quarantined person ids

UNWIND $frontier AS f
MATCH (src:Person {id: f.id})-[c:CONTACT]-(exposed:Person)
WHERE c.end >= f.t AND c.start <= $until
  AND NOT exposed.id IN $excluded
WITH exposed, f.id AS via_id,
     min(CASE WHEN f.t > c.start THEN f.t ELSE c.start END) AS arrival,
     sum(c.duration_s) AS contact_s
RETURN exposed.id     AS person_id,
       exposed.role   AS role,
       via_id         AS via_id,
       min(arrival)   AS first_exposure,
       sum(contact_s) AS total_contact_s
ORDER BY total_contact_s DESC, first_exposure ASC
LIMIT 6
