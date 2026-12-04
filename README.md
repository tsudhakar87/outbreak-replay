# Outbreak Replay

**Live Shift Commander** — an interactive 3D hospital outbreak containment game and ward exposure investigator powered by a single portable **Neo4j Relate** graph (`data/ward.rl`).

Using real wearable-sensor contact data from a hospital geriatric ward in Lyon (75 patients & staff, 32,424 20-second contact readings across 4 days), plus synthetic Training Ward and multi-source Metro General Surge scenarios, Outbreak Replay demonstrates why **time-respecting, latency-aware graph tracing** finds upstream sources and orders transmission chains far more reliably than flat hospital badge lists.

---

## Use Case

When a patient or staff member tests positive for a hospital-acquired infection (flu, norovirus, etc.), infection-prevention teams must decide quickly whom to swab and isolate. Hospital badge systems produce flat per-case contact lists, which miss two critical graph properties:

1. **Order in time & latency:** `A` meeting `B` and `B` meeting `C` can only transmit `A → B → C` if `B` met `C` *after* completing the 10-hour incubation period following contact with `A`.
2. **Multi-case backward source ranking:** Intersecting backward contact chains across multiple positive cases uncovers silent upstream superspreaders who may not be the single longest contact of any one patient.

**Outbreak Replay** turns this into a playable, visual 3D experience: scrub ward CCTV, fire live latency-aware 2-hop **Relate Graph Trace** queries, run **Rapid Swabs**, drop **Quarantines** (and earn `+1 Quarantine Bed` every 3 averted transmissions), watch mint-green **AVERTED** shields block downstream transmissions in real time, and export either a clinical **Test & Isolate CSV** or a portable **`.cypher` write-back script**.

---

## How It Uses Relate

- **Mode:** Single-file Relate graph (`data/ward.rl`, built with `relate-db==1.5.0`) + browser-embedded `@relate/relate-wasm` Web Worker (loaded from `public/ward.json`).
- **Why embedded Relate:** Privacy-first exposure apps like Italy's *Immuni* kept no graph on central servers by design—so they could never reconstruct chains. With Relate, the entire ward contact network, outbreak trees, and 50-run policy benchmark live in **one portable file** (`data/ward.rl`) that runs locally in Python or CLI with zero server infrastructure. In the browser, `@relate/relate-wasm` executes all reads and live `(:Investigation)` write-backs locally in browser memory, and Debrief lets you download a portable `.cypher` script to apply your session write-backs directly to `data/ward.rl`.
- **Graph schema:**
  - `(:Person {id, role})` — 75 real ward participants (`NUR`, `MED`, `PAT`, `ADM`)
  - `(:Person)-[:CONTACT {start, end, duration_s, day}]->(:Person)` — 14,037 merged contact episodes
  - `(:Outbreak)` & `[:INFECTED {outbreak, t, via_start, via_end}]` — 5 real-data missions (`ob-1`–`ob-5`) + live Custom Patient Zero sandbox simulations
  - `(:PolicyRun {seed, origin, t0, policy, infected, quarantined, averted, swabs, origin_found})` — 150 runs (50 outbreaks × 3 policies under identical rules) for the **Evidence Lab** shootout
  - **Live Write-Back (in-browser WASM + `.cypher` export):** `(:Investigation)-[:SWABBED | :QUARANTINED | :TRACED]->(:Person)` written live into Relate WASM as you play, queryable immediately in the **Interactive Cypher Explorer**, and exportable as a runnable `.cypher` file.

### Key Measured Result (50-Outbreak Equal-Rules Policy Shootout on Real Ward Contacts)

Both active policies run under **strictly identical operational rules**: **10-minute reaction lag, 4 quarantine beds max, 8 rapid swabs max**, identical clinical swab accuracy, and symmetric quarantine pruning (isolating either the infector or the recipient blocks transmission).

Queried directly from `data/ward.rl` via [`queries/policy_shootout.cypher`](queries/policy_shootout.cypher):

| Policy (50 seeds · identical rules) | Avg Cases | Avg Averted | Avg Isolated | Avg Swabs | **Origin Found** |
| --- | ---: | ---: | ---: | ---: | ---: |
| **No Tracing (Baseline)** | 15.48 | 0.00 | 0.00 | 0.00 | 0% |
| **Flat 1-Hop Badge List** | 6.84 | 8.64 | 3.54 | 6.80 | 42% (21/50) |
| **Time-Respecting Graph Tracing** | **5.64** | **9.84** | 3.72 | 7.46 | **78% (39/50 — 1.86×)** |

Under identical budgets, multi-case time-respecting graph tracing nearly **doubles Patient Zero source identification (78% vs 42%)** and averts **+1.20 extra infections per outbreak** (492 vs 432 total across 50 runs).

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

### 3. Query or Rebuild `data/ward.rl` via Relate Python (`relate-db==1.5.0`)
`data/ward.rl` is built with **`relate-db==1.5.0`** (pinned in [`requirements.txt`](requirements.txt)). Older versions (e.g. `1.0.1`) use an older storage format and cannot open `1.5.0` files.

```bash
pip install -r requirements.txt

# Verify all named queries in queries/ against data/ward.rl
make verify-queries

# Regenerate outbreaks, equal-rules 50-run benchmark, and public/ward.json
make rebuild
```

---

## Key Features to Try

- **5 Real Lyon Ward Missions (`ob-1`–`ob-5`)** + **Synthetic Modes** (7-person *Training Ward* tutorial and 32-person, 3-independent-source *Metro General · 3-Source Surge*).
- **Latency-Aware 2-Hop Relate Graph Trace:** Click **Relate Graph Trace** (`[3]`) on any positive case to see solid Hop-1 and dashed Hop-2 time-respecting ribbons (enforcing the 10-hour incubation period between hops).
- **Interactive Cypher Explorer (Bottom-Right Drawer):** Expand `▸ Relate Cypher` to edit and run live Cypher against Relate WASM, try 4 one-click presets (*Ward Hubs*, *2-Hop Chains*, *My Write-Back*, *50-Run Shootout*), and watch matching people light up in electric cyan on the 3D ward.
- **Custom Outbreak Sandbox:** Click **Custom Outbreak** on Mission Select, choose a start day & spread rate, and click *any* of the 75 real Lyon staff or patients on the 3D ward to seed and play a fresh live SIR outbreak.
- **Evidence Lab, CSV & `.cypher` Export:** Open **Evidence Lab** for the equal-rules 50-run Relate shootout, or export a clinical **Test & Isolate CSV** or portable **`.cypher` write-back script** from Debrief.

---

## Where the Data Lives & Attribution

- **Portable Relate graph:** `data/ward.rl` (built with `relate-db==1.5.0`; browser JSON export: `public/ward.json`)
- **Raw sensor dataset:** `data/raw/hospital_lyon_contacts.dat` — [SocioPatterns Hospital Ward Dynamic Contact Network](https://sociopatterns.org/datasets/hospital-ward-dynamic-contact-network/) (Vanhems et al., *PLOS ONE* 2013), licensed under **CC BY-NC-SA 3.0** (full attribution in [`DATA_LICENSE`](DATA_LICENSE)). Application source code is licensed under MIT ([`LICENSE`](LICENSE)).
