// backward_trace_step — iterative time-respecting multi-hop backward expansion (1 round)
// Given $frontier = [{id, t, case_id}], finds earlier contacts where src met the frontier
// node BEFORE its arrival bound f.t (latest-departure backward step). Repeat 2–3 rounds
// to trace upstream sources across multi-hop chains while rejecting impossible time orderings.
//
// $frontier:    [{id, t, case_id}] — current backward search frontier
// $windowStart: number             — earliest contact timestamp to consider
// $excluded:    [id]               — already visited or confirmed-clean person ids

UNWIND $frontier AS f
MATCH (src:Person)-[c:CONTACT]-(node:Person {id: f.id})
WHERE c.start <= f.t AND c.end >= $windowStart
  AND NOT src.id IN $excluded
WITH src, f.id AS via_id, f.case_id AS case_id,
     max(c.start) AS latest_contact,
     sum(c.duration_s) AS contact_s
RETURN src.id                  AS person_id,
       src.role                AS role,
       via_id                  AS via_id,
       count(DISTINCT case_id) AS cases_reached,
       max(latest_contact)     AS latest_contact,
       sum(contact_s)          AS total_contact_s
ORDER BY cases_reached DESC, latest_contact DESC, total_contact_s DESC
LIMIT 6
