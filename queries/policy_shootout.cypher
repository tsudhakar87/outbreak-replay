// policy_shootout — aggregate 50 real-ward outbreak simulations across 3 containment policies
// Strictly equal rules for Direct & Graph: 10 min lag, 4 quarantine beds, 8 rapid swabs.

MATCH (r:PolicyRun)
RETURN r.policy              AS policy,
       count(r)              AS runs,
       avg(r.infected)       AS avg_infected,
       avg(r.averted)        AS avg_averted,
       avg(r.quarantined)    AS avg_quarantined,
       avg(r.swabs)          AS avg_swabs,
       avg(r.origin_found)   AS origin_found_rate,
       sum(r.averted)        AS total_averted,
       sum(r.quarantined)    AS total_quarantined
ORDER BY avg_infected DESC
