// policy_shootout — aggregate 50 real-ward outbreak simulations across 3 containment policies
// Compares No Tracing, Direct-Only 1-hop Badge Lists, and Time-Respecting Graph Tracing.

MATCH (r:PolicyRun)
RETURN r.policy              AS policy,
       count(r)              AS runs,
       avg(r.infected)       AS avg_infected,
       avg(r.averted)        AS avg_averted,
       avg(r.quarantined)    AS avg_quarantined,
       sum(r.averted)        AS total_averted,
       sum(r.quarantined)    AS total_quarantined
ORDER BY avg_infected DESC
