# Outbreak Replay

**Live Shift Commander** — an interactive 3D hospital outbreak containment game and ward exposure investigator powered by a single portable **Neo4j Relate** graph (`data/ward.rl`).

Using real wearable-sensor contact data from a hospital geriatric ward in Lyon (75 patients & staff, 32,424 20-second contact readings across 4 days), Outbreak Replay shows why **time-respecting multi-hop graph tracing** outperforms flat hospital badge lists—both through hands-on gameplay and a 50-outbreak statistical policy shootout stored directly inside the graph.

---

## Use Case

When a patient or staff member tests positive for a hospital-acquired infection (flu, norovirus, etc.), infection-prevention teams must decide quickly whom to swab and isolate. Hospital badge systems produce flat contact lists, which miss two critical graph properties:

1. **Order in time:** `A` meeting `B` and `B` meeting `C` can only transmit `A → B → C` if `B` met `C` *after* meeting `A`.
2. **Backward source tracing:** Tracing backward in time from positive cases uncovers silent upstream superspreaders who may never have directly met later cases.

**Outbreak Replay** turns this into a playable, visual 3D experience: scrub ward CCTV, fire live 2-hop **Relate Graph Trace** queries, run **Rapid Swabs**, drop **Quarantines** before the next shift, watch mint-green **AVERTED** shields block downstream transmissions in real time, and export a clinical **Test & Isolate CSV**.

---

## How It Uses Relate

- **Mode:** Single-file Relate graph (`data/ward.rl`) + browser-embedded `@relate/relate-wasm` Web Worker.
- **Why embedded Relate:** Privacy-first exposure apps like Italy's *Immuni* kept no graph on central servers by design—so they could never reconstruct chains. With Relate, the entire ward contact network, outbreak trees, 50-run policy benchmark, and your live investigation travel in **one portable file** that runs locally in the browser, Python, or CLI with zero server infrastructure.
- **Graph schema:**
  - `(:Person {id, role})` — 75 real ward participants (`NUR`, `MED`, `PAT`, `ADM`)
  - `(:Person)-[:CONTACT {start, end, duration_s, day}]->(:Person)` — 14,037 merged contact episodes
  - `(:Outbreak)` & `[:INFECTED {outbreak, t, via_start, via_end}]` — 5 curated missions + live Custom Patient Zero sandbox simulations
  - `(:PolicyRun {seed, policy, infected, quarantined, averted})` — 150 runs (50 outbreaks × 3 policies) for the **Evidence Lab** shootout
  - **Live Write-Back:** `(:Investigation)-[:SWABBED | :QUARANTINED | :TRACED]->(:Person)` written live into Relate WASM as you play, queryable immediately in the **Interactive Cypher Explorer**.

### Key Measured Result (50-Outbreak Policy Shootout on Real Ward Contacts)

Queried directly from `data/ward.rl` via [`queries/policy_shootout.cypher`](queries/policy_shootout.cypher):

| Policy | Avg Cases (50 runs) | Avg Averted | Avg Isolated | Efficiency (Averted / Isolation) |
| --- | ---: | ---: | ---: | ---: |
| **No Tracing (Baseline)** | 15.48 | 0.00 | 0.00 | — |
| **Direct-Only Badge List (1-hop)** | 8.80 | 6.68 | 5.50 | 1.21 |
| **Time-Respecting 2-Hop Graph Tracing** | **5.76** | **9.72** | **3.74** | **2.60 (2.1× higher)** |

---

## Setup and Run

### 1. Run Locally (Zero Python Setup Required)
```bash
git clone https://github.com/tsudhakar87/outbreak-replay.git
cd outbreak-replay
make demo        # or: npm install && npm run dev
```

### 2. Run the Test Suite & Production Build
```bash
make test        # TypeScript check + Vitest (real Lyon dataset) + Vite build
```

### 3. Query `data/ward.rl` Directly via Relate CLI / Python
Every query shown in the in-app **Interactive Relate Cypher Explorer** also lives as a named `.cypher` file in [`queries/`](queries/):
```bash
# Aggregate the 50-outbreak Policy Shootout directly from data/ward.rl
relate query --database data/ward.rl -f queries/policy_shootout.cypher

# Verify all named queries via Python relate-db
make verify-queries

# Regenerate outbreaks, 50-run benchmark, and public/ward.json from data/ward.rl
make rebuild
```

---

## Key Features to Try

- **5 Curated Ward Missions (`ob-1`–`ob-5`):** Ranging from fast shift-rush surges to multi-wave twin-hub chains.
- **2-Hop Relate Graph Trace:** Click **Relate Graph Trace** (`[3]`) on any positive case to see solid Hop-1 and dashed Hop-2 time-respecting golden/coral ribbons arc across the 3D ward.
- **Interactive Cypher Explorer (Bottom-Right Drawer):** Expand `▸ Relate Cypher` to edit and run live Cypher against Relate WASM, try 4 one-click judge presets (*Ward Hubs*, *2-Hop Chains*, *My Write-Back*, *50-Run Shootout*), and watch matching people light up in electric cyan on the 3D ward.
- **Custom Outbreak Sandbox:** Click **Custom Outbreak** on Mission Select, choose a start day & spread rate, and click *any* of the 75 nurses, doctors, patients, or admin on the 3D ward to seed and play a fresh live SIR outbreak.
- **Evidence Lab & Clinical CSV Export:** Open **Evidence Lab** for the 50-run Relate shootout, or click **CSV** on the Scorecard/Debrief to download a ranked *Test & Isolate* exposure sheet.

---

## Where the Data Lives & Attribution

- **Portable Relate graph:** `data/ward.rl` (browser export: `public/ward.json`)
- **Raw sensor dataset:** `data/raw/hospital_lyon_contacts.dat` — [SocioPatterns Hospital Ward Dynamic Contact Network](https://sociopatterns.org/datasets/hospital-ward-dynamic-contact-network/) (Vanhems et al., *PLOS ONE* 2013), licensed under **CC BY-NC-SA 3.0** (full attribution in [`DATA_LICENSE`](DATA_LICENSE)). Application source code is licensed under MIT ([`LICENSE`](LICENSE)).
