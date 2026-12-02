// backward_trace — rank likely upstream sources for one or more positive cases
// Time-respecting backward contact trace: finds people who met known positive cases
// BEFORE each case's detection time within the lookback window, ranked by how many
// distinct positive cases they could have reached in time, then recency and duration.
//
// $cases:       [{id, t}] — known positive cases and their detection/upper-bound timestamps
// $windowStart: number    — earliest contact timestamp to consider
// $excluded:    [id]      — person ids to exclude (e.g., already known cases or confirmed clean)

UNWIND $cases AS k
MATCH (src:Person)-[c:CONTACT]-(caseNode:Person {id: k.id})
WHERE c.start <= k.t AND c.end >= $windowStart
  AND NOT src.id IN $excluded
WITH src, k.id AS case_id,
     max(c.start) AS latest_contact,
     sum(c.duration_s) AS contact_s
RETURN src.id                  AS person_id,
       src.role                AS role,
       count(DISTINCT case_id) AS cases_reached,
       max(latest_contact)     AS latest_contact,
       sum(contact_s)          AS total_contact_s
ORDER BY cases_reached DESC, latest_contact DESC, total_contact_s DESC
LIMIT 4
