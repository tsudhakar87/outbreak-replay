# Outbreak Replay

**Live Shift Commander** — an interactive 3D hospital outbreak containment game and local ward exposure investigator powered by **Neo4j Relate** (`data/ward.rl` + `@relate/relate-wasm` with native OPFS persistence).

> **Play Live (Zero Install):** https://tsudhakar87.github.io/outbreak-replay/

![Live 2-hop Relate Graph Trace and Interactive Cypher Explorer in Outbreak Replay](docs/screenshots/ward_trace_cypher.png)

Using real wearable-sensor contact data from a hospital geriatric ward in Lyon (75 patients & staff, 32,424 20-second contact readings across 4 days), plus synthetic Training Ward, multi-source Metro General Surge, and **Bring Your Own Ward CSV** modes, Outbreak Replay proves why **time-respecting, latency-aware graph tracing** uncovers upstream sources far more reliably than flat hospital badge lists.

---

## Use Case

When a patient or staff member tests positive for a hospital-acquired infection (flu, norovirus, etc.), infection-prevention teams have limited swabs and isolation beds. Flat hospital badge lists miss two essential graph properties:

1. **Order in time & latency:** `A` meeting `B` and `B` meeting `C` can only transmit `A → B → C` if `B` met `C` *after* completing the 10-hour incubation period following contact with `A`.
2. **Multi-case backward source ranking:** Intersecting backward contact chains across multiple positive cases reveals silent upstream superspreaders who may not be the longest single contact of any one patient.

**Outbreak Replay** makes connected context tactile and verifiable: scrub ward CCTV, run live latency-aware 2-hop **Graph Trace** queries, **Rapid Swab** suspects, isolate carriers in **Quarantine** (earning `+1 Quarantine Bed` every 3 averted transmissions), watch mint **AVERTED** shields block downstream spread in real time, share reproducible **`#replay=` links**, or export a clinical **Test & Isolate CSV** and portable **`.cypher` write-back script**.

---

## How It Uses Relate

- **Mode:** **Single-file persistent Relate database** ([`data/ward.rl`](data/ward.rl), built with `relate-db==1.5.0`) **+ browser-embedded `@relate/relate-wasm` with native OPFS persistence** (`RelateDb.open("opfs://outbreak_replay_lyon_v2")`, ADR-0145, with automatic in-memory fallback for private browsing).
- **Why this mode:** Privacy-first exposure apps like Italy's *Immuni* kept no graph on central servers by design—so they could never reconstruct transmission chains. With Relate embedded locally, the entire ward contact network, outbreak trees, and 50-run policy benchmark live in **one portable file** (`data/ward.rl`) with zero server infrastructure. In the browser, `@relate/relate-wasm` persists the real Lyon ward graph and live `(:Investigation)` write-backs locally in OPFS, executes all multi-hop Cypher queries in a dedicated Web Worker, and lets clinicians upload their own ward contact CSV completely client-side with zero data leaving the browser.
- **What the graph models:**
  - `(:Person {id, role})` — 75 real ward participants (`NUR`, `MED`, `PAT`, `ADM`)
  - `(:Person)-[:CONTACT {start, end, duration_s, day}]->(:Person)` — 14,037 merged contact episodes
  - `(:Outbreak)` & `[:INFECTED {outbreak, t, via_start, via_end}]` — 5 real-data cases (`ob-1`–`ob-5`) + live Custom Patient Zero simulations
  - `(:PolicyRun {seed, origin, t0, policy, infected, quarantined, averted, swabs, origin_found})` — 150 runs (50 outbreaks × 3 policies under strictly equal rules) backing the **Evidence Lab** shootout
  - **Live Write-Back (OPFS WASM + portable `.cypher` export):** `(:Investigation)-[:SWABBED | :QUARANTINED | :TRACED]->(:Person)` written live into Relate WASM as you play, queryable immediately in the **Interactive Cypher Explorer**, and exportable as a runnable `.cypher` script to replay against `data/ward.rl`.

### Key Measured Result (50-Outbreak Equal-Rules Policy Shootout on Real Ward Contacts)

Both active policies run under **strictly identical operational rules**: **10-minute reaction lag, 4 quarantine beds max, 8 rapid swabs max**, identical clinical swab accuracy, and symmetric quarantine pruning (isolating either the infector or recipient blocks transmission).

Queried directly from `data/ward.rl` via [`queries/policy_shootout.cypher`](queries/policy_shootout.cypher):

| Policy (50 seeds · identical rules) | Avg Cases | Avg Averted | Avg Isolated | Avg Swabs | **Origin Found** |
| --- | ---: | ---: | ---: | ---: | ---: |
| **No Tracing (Baseline)** | 15.48 | 0.00 | 0.00 | 0.00 | 0% |
| **Flat 1-Hop Badge List** | 6.84 | 8.64 | 3.54 | 6.80 | 42% (21/50) |
| **Time-Respecting Graph Tracing** | **5.64** | **9.84** | 3.72 | 7.46 | **78% (39/50 — 1.86×)** |

Under identical budgets, multi-case time-respecting graph tracing nearly **doubles Patient Zero source identification (78% vs 42%)** and averts **+1.20 extra infections per outbreak** (492 vs 432 total across 50 runs).

---

## Setup and Run

### 1. Play Immediately in Your Browser (No Setup)
Open **https://tsudhakar87.github.io/outbreak-replay/** — runs 100% locally via `@relate/relate-wasm` + OPFS.

### 2. Inspect `data/ward.rl` Directly (5-Second Judge Check)
`data/ward.rl` is committed to the repo and built with **`relate-db==1.5.0`** (pinned in [`requirements.txt`](requirements.txt)).

```bash
pip install -r requirements.txt

# Inspect graph counts and run the 50-outbreak shootout directly against data/ward.rl
python3 -c 'import relate, pathlib; db = relate.connect("data/ward.rl"); q = "\n".join(l for l in pathlib.Path("queries/policy_shootout.cypher").read_text().splitlines() if not l.strip().startswith("//")); print("\n".join(str(r) for r in db.execute(q))); db.close()'

# Verify all named queries in queries/ against data/ward.rl
make verify-queries
```

### 3. Run the 3D App Locally (Zero Python Required)
```bash
git clone https://github.com/tsudhakar87/outbreak-replay.git
cd outbreak-replay
make demo        # npm install && npm run dev
```

### 4. Run Tests, Typecheck, Build, or Full Rebuild
```bash
make test        # npx tsc --noEmit && npx vitest run (21 tests) && npm run build
make rebuild     # Regenerate outbreaks, 50-run benchmark, data/ward.rl & public/ward.json
```

---

## Key Features to Try

![Cases modal showing Training Ward, Metro General Surge, and 5 real Lyon hospital cases](docs/screenshots/cases_menu.png)

- **Autonomous Relate Auto-Investigator (`⚡ Auto-Agent`):** Click **Auto-Agent** in the top-right Ward Status Strip to watch an autonomous AI investigator query `@relate/relate-wasm` live (`two_hop_temporal_chain.cypher`, `backward_trace_step.cypher`, `flat_badge_list.cypher`, `scan.cypher`, `record_quarantine.cypher`), conserve swabs until multi-case intersection, explicitly reject flat-list decoys, isolate confirmed carriers, and stream every Cypher decision into a left-docked **Agent Reasoning Feed** (click **Take Over** anytime).
- **Single-Query 2-Hop Temporal Cypher + Live `Relate 2-Hop | Flat 1-Hop` 3D Toggle:** Pressing `[3]` runs [`queries/two_hop_temporal_chain.cypher`](queries/two_hop_temporal_chain.cypher) (a single `WITH`-pipelined Cypher query enforcing the 10-hour incubation period across hops in ~60 ms) alongside [`queries/flat_badge_list.cypher`](queries/flat_badge_list.cypher). Flip **Relate 2-Hop ↔ Flat 1-Hop** directly on the 3D ward to compare latency-aware multi-case chains against naive recency decoys.
- **Clinical Deduction & Real Ward Staffing Stakes:** Characters have memorable clinical identities (e.g., *Nurse Juliette #1114*, *Dr. Dumas #1260*), Person Inspector timelines run live Relate `observe.cypher` with biological incubation tags (`● Viable` vs `○ <5m`), and isolating healthy staff drops **Ward Staffing -15%** each—hitting **≤ 40%** triggers a **Ward Shutdown** fail state.
- **CCTV Rewind Contact Bridges:** Scrubbing ward CCTV into the past draws crisp floor proximity bridges linking every active `[:CONTACT]` pair on the ward floorplan.
- **5 Real Lyon Ward Cases (`ob-1`–`ob-5`)** + **Synthetic Scenarios** (7-person *Training Ward* interactive guide and 32-person, 3-independent-source *Metro General · 3-Source Surge*) + **Bring Your Own Ward CSV** (100% local in Relate WASM).
- **Interactive Cypher Explorer, Shareable `#replay=` Links & System Health:** Edit and run live Cypher against Relate WASM with 3D highlighting, copy reproducible `#replay=` URLs, export **CSV** / **`.cypher`** write-back scripts, and inspect live Four Golden Signals telemetry via **Settings → System Health**.

---

## Where the Data Lives & Attribution

- **Persistent Relate store:** [`data/ward.rl`](data/ward.rl) (single-file Relate database built with `relate-db==1.5.0`; compact tuple-encoded browser export at [`public/ward.json`](public/ward.json), 444 KB raw / 83 KB gzip)
- **Named Cypher queries:** [`queries/`](queries/) (14 `.cypher` files verified in CI against `data/ward.rl`, including single-query [`two_hop_temporal_chain.cypher`](queries/two_hop_temporal_chain.cypher) and [`flat_badge_list.cypher`](queries/flat_badge_list.cypher))
- **Raw sensor dataset:** `data/raw/hospital_lyon_contacts.dat` — [SocioPatterns Hospital Ward Dynamic Contact Network](https://sociopatterns.org/datasets/hospital-ward-dynamic-contact-network/) (Vanhems et al., *PLOS ONE* 2013), licensed under **CC BY-NC-SA 3.0** (full attribution in [`DATA_LICENSE`](DATA_LICENSE)). Application source code is licensed under MIT ([`LICENSE`](LICENSE)).
