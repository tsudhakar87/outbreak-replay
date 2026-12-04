// forward_exposure — people exposed by a positive case in time order
// Finds contacts occurring after the case's infectious onset up to NOW ($until),
// ranked by cumulative contact duration and earliest exposure timestamp.
//
// $personId: number — confirmed positive person id
// $since:    number — earliest timestamp they could have been contagious
// $until:    number — current live ward clock (NOW)
// $excluded: [id]   — person ids to exclude (e.g., self or already quarantined)

MATCH (src:Person {id: $personId})-[c:CONTACT]-(exposed:Person)
WHERE c.end >= $since AND c.start <= $until
  AND NOT exposed.id IN $excluded
RETURN exposed.id        AS person_id,
       exposed.role      AS role,
       min(c.start)      AS first_exposure,
       max(c.end)        AS last_exposure,
       sum(c.duration_s) AS total_contact_s
ORDER BY total_contact_s DESC, first_exposure ASC
LIMIT 5
