// backward_trace_step — biologically plausible multi-case backward expansion.
// Given $frontier = [{id, t, case_id}], finds contacts where src met the frontier
// node AT OR BEFORE f.t (already adjusted for biological lag), ranked by multi-case
// intersection first, then cumulative contact duration (preventing 20-second hallway
// brush-bys from outranking sustained 45-minute exposures).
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
       max(via_id)             AS via_id,
       count(DISTINCT case_id) AS cases_reached,
       max(latest_contact)     AS latest_contact,
       sum(contact_s)          AS total_contact_s
ORDER BY cases_reached DESC, total_contact_s DESC, latest_contact DESC
LIMIT 6
