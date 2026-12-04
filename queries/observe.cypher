// observe(person)
// All contact episodes for one person, ordered by time.
// Used to draw meeting bars in the 3D timeline.

MATCH (p:Person {id: $person_id})-[c:CONTACT]-(other:Person)
RETURN other.id    AS other_id,
       other.role  AS other_role,
       c.start     AS start,
       c.end       AS end,
       c.duration_s AS duration_s,
       c.day       AS day
ORDER BY c.start
