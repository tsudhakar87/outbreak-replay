// could_spread(outbreak, window_start, window_end)
// Contacts in the time window where one side is contagious and the other
// is not yet infected — these "glow" on the chronometer.

WITH $outbreak_id AS ob, $window_start AS ws, $window_end AS we

// All people who are contagious in the window
MATCH (src:Person)-[i:INFECTED {outbreak: ob}]->(contagious:Person)
WHERE i.t + 36000 <= we

// All contacts those contagious people have in the window
MATCH (contagious)-[c:CONTACT]-(other:Person)
WHERE c.start >= ws AND c.end <= we

// Other person must not already be infected before the window ends
AND NOT EXISTS {
  MATCH ()-[j:INFECTED {outbreak: ob}]->(other)
  WHERE j.t < we
}

RETURN contagious.id AS from_id,
       other.id      AS to_id,
       c.start       AS start,
       c.end         AS end,
       c.duration_s  AS duration_s
ORDER BY c.start
