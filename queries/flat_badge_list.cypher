// flat_badge_list — naive flat 1-hop hospital badge query (for live 3D comparison).
//
// Models what a traditional tabular badge-log lookup returns: 1-hop contacts of
// a single case sorted purely by recency (latest_contact DESC), ignoring the 10-hour
// incubation period and missing 2-hop silent upstream carriers.
//
// $personId:    number — detected case to inspect
// $until:       number — current live ward clock (NOW)
// $windowStart: number — lookback bound (e.g. NOW - 24 h)
// $excluded:    [id]   — excluded ids

MATCH (src:Person)-[c:CONTACT]-(caseNode:Person {id: $personId})
WHERE c.start <= $until
  AND c.end >= $windowStart
  AND NOT src.id IN $excluded
RETURN src.id            AS person_id,
       src.role          AS role,
       max(c.start)      AS latest_contact,
       sum(c.duration_s) AS total_contact_s
ORDER BY latest_contact DESC, total_contact_s DESC
LIMIT 5
