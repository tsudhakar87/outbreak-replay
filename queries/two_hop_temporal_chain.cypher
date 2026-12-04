// two_hop_temporal_chain — single-query WITH-pipelined 2-hop latency-respecting trace.
//
// Finds upstream sources (src) connected to detected cases (caseNode) through an
// intermediate carrier (mid) where c1 occurred AT LEAST 10 h (36,000 s) before c2
// (enforcing the biological incubation period natively inside Relate Cypher).
//
// $cases:       [{id, t}] — detected positive cases with detection timestamps
// $minLag:      number    — minimum biological delay before detection (e.g. 900 s)
// $windowStart: number    — earliest Hop-1 contact timestamp (e.g. earliestCase - 48 h)
// $excluded:    [id]      — confirmed-clean or already-known case ids

UNWIND $cases AS k
MATCH (mid:Person)-[c2:CONTACT]-(caseNode:Person {id: k.id})
WHERE c2.start <= k.t - $minLag
  AND c2.end >= $windowStart
  AND NOT mid.id IN $excluded
WITH mid, k.id AS case_id,
     max(c2.start) AS hop1_t,
     sum(c2.duration_s) AS hop1_dur
ORDER BY hop1_dur DESC
LIMIT 10
MATCH (src:Person)-[c1:CONTACT]-(mid)
WHERE c1.start <= hop1_t - 36000
  AND c1.end >= $windowStart - 86400
  AND NOT src.id IN $excluded
  AND src.id <> case_id
WITH src, mid, case_id, hop1_t, hop1_dur,
     max(c1.start) AS hop2_t,
     sum(c1.duration_s) AS hop2_dur
RETURN src.id                  AS person_id,
       src.role                AS role,
       max(mid.id)             AS via_id,
       max(mid.role)           AS via_role,
       count(DISTINCT case_id) AS cases_reached,
       max(hop2_t)             AS hop2_t,
       max(hop1_t)             AS hop1_t,
       sum(hop2_dur)           AS total_contact_s,
       sum(hop1_dur)           AS via_contact_s
ORDER BY cases_reached DESC, total_contact_s DESC
LIMIT 6
