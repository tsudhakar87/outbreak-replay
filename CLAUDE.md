# Outbreak Replay

**Outbreak Replay** is a playable 3D isometric hospital outbreak containment game and ward exposure investigator backed by **Neo4j Relate** (`data/ward.rl` + `@relate/relate-wasm`).

## Architecture & Folder Layout

- `src/` — TypeScript + Three.js + `@relate/relate-wasm` web application:
  - `src/game.ts` — Pure Live Shift Commander state machine, symmetric interval-based timeline pruning (`computeTimelineOutcomes` with `quarantineLog`), deterministic SIR custom sandbox, CSV & portable `.cypher` write-back exporters.
  - `src/db.worker.ts` & `src/db.ts` — `@relate/relate-wasm` Web Worker running live Cypher queries (latency-respecting 2-hop backward/forward traces, swabs, PolicyRun shootout) and in-memory `(:Investigation)` write-backs.
  - `src/scene/` — Isometric 3D hospital ward diorama (`index.ts`, `figures.ts`, `overlays.ts`, `layout.ts`).
  - `src/ui.ts` — Floating hardware-style HUD, top-right NPC inspector, Debrief & Evidence Lab modals, Interactive Cypher Explorer.
  - `src/tutorial.ts` & `src/megaWard.ts` — Synthetic 7-person Training Ward tutorial and 32-person, 3-source Metro General Surge campaign.
  - `src/game.test.ts` — Vitest test suite against the real Lyon dataset (`public/ward.json`) and synthetic campaigns.
- `python/` — Offline graph build & benchmark scripts (pinned to `relate-db==1.5.0` in `requirements.txt`):
  - `python/simulate.py` — Seeds curated outbreaks (`ob-1`–`ob-5`) into `data/ward.rl`.
  - `python/benchmark.py` — Runs the 50-outbreak equal-rules Policy Shootout (10 min lag, 4 beds, 8 swabs) and stores `(:PolicyRun)` nodes in `data/ward.rl`.
  - `python/export_json.py` — Exports `data/ward.rl` to `public/ward.json` for browser loading.
- `queries/` — Named `.cypher` files verified against `data/ward.rl` in CI (`make verify-queries`).
- `data/` — Raw SocioPatterns Lyon hospital contact data and built `data/ward.rl` (`relate-db==1.5.0`).
- `spikes/` — Historical feasibility validation scripts from initial prototyping.

## Common Commands

```bash
npm install && npm run dev    # Start local Vite dev server
make test                     # npx tsc --noEmit && npx vitest run && npm run build
pip install -r requirements.txt
make rebuild                  # Rebuild outbreaks, 50-run equal-rules benchmark, and public/ward.json
make verify-queries           # Verify all named queries in queries/ against data/ward.rl
```

## Key Invariants

1. **Equal-rules benchmark:** `python/benchmark.py` must compare `direct` and `graph` under identical lag, quarantine cap, swab cap, and pruning rules, persisting `swabs` and `origin_found` on every `(:PolicyRun)`.
2. **Latency-respecting 2-hop tracing:** The latent incubation period is `LATENT_S = 36_000` (10 h). Hop-2 backward traces must enforce `c.start <= hop1_t - 36000` and Hop-2 forward traces must enforce `c.end >= hop1_t + 36000`.
3. **Symmetric, history-preserving quarantine:** Isolating either `edge.from` OR `edge.to` at `edge.t` blocks transmission, and releasing a person closes their `quarantineLog` interval at `liveT` without rewriting earlier averted transmissions.
4. **No ground-truth leaks:** Trace tools must operate strictly on observable contacts and known positives—never branching on `outbreak.origin`.
5. **Pinned Relate version:** Always build and query `data/ward.rl` with `relate-db==1.5.0` (`requirements.txt`).
