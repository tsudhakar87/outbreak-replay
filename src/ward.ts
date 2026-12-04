/**
 * Builds the Ward object from the raw ward.json payload.
 * Called once on startup in the main thread; the result is passed
 * into every pure game function and the Three.js renderer.
 */
import type { Contact, ContactTuple, InfectedEdge, Outbreak, Ward, WardJson, Role } from "./types.js";

export function normalizeContacts(raw: (Contact | ContactTuple)[]): Contact[] {
  if (!raw.length) return [];
  if (!Array.isArray(raw[0])) return raw as Contact[];
  return (raw as ContactTuple[]).map(([a, b, start, end, duration_s, day]) => ({
    a, b, start, end, duration_s, day,
  }));
}

export function buildWard(json: WardJson): Ward {
  const people = json.people.map(p => ({ id: p.id, role: p.role as Role }));
  const contacts = normalizeContacts(json.contacts);
  const outbreaks = [...json.outbreaks];
  const infected = [...json.infected];
  const policyRuns = json.policyRuns ?? [];

  const byId = new Map(people.map(p => [p.id, p]));

  // Undirected adjacency list, sorted by start time
  const adj = new Map<number, typeof contacts>(people.map(p => [p.id, []]));
  for (const c of contacts) {
    adj.get(c.a)!.push(c);
    adj.get(c.b)!.push(c);
  }
  for (const list of adj.values()) list.sort((a, b) => a.start - b.start);

  // Truth index: outbreak id → (infectee id → InfectedEdge)
  const truth = new Map<string, Map<number, (typeof infected)[0]>>();
  for (const ob of outbreaks) truth.set(ob.id, new Map());
  for (const e of infected)   truth.get(e.outbreak)!.set(e.to, e);

  return { people, contacts, outbreaks, infected, policyRuns, byId, adj, truth };
}

/** Register a live custom sandbox outbreak into the in-memory Ward index. */
export function registerCustomOutbreakInWard(
  ward: Ward,
  outbreak: Outbreak,
  edges: InfectedEdge[],
): void {
  const idx = ward.outbreaks.findIndex(o => o.id === outbreak.id);
  if (idx >= 0) ward.outbreaks[idx] = outbreak;
  else ward.outbreaks.push(outbreak);

  const edgeMap = new Map<number, InfectedEdge>();
  for (const e of edges) edgeMap.set(e.to, e);
  ward.truth.set(outbreak.id, edgeMap);
}

// ─── Local Privacy-First Ward Contact CSV Importer ───────────────────────────

const VALID_ROLES = new Set<Role>(["NUR", "MED", "PAT", "ADM"]);
const DEFAULT_ROLE_CYCLE: Role[] = ["NUR", "PAT", "MED", "ADM"];

export interface ParsedCsvWard {
  wardJson: WardJson;
  peopleCount: number;
  contactCount: number;
}

/**
 * Parse a user-supplied hospital contact CSV/TSV completely locally in-browser.
 *
 * Supported formats (header optional; comma, tab, or whitespace delimited):
 *   1. Episode rows: a,b,start,end[,role_a,role_b]
 *   2. SocioPatterns ping rows: t,a,b,role_a,role_b  (auto-coalesced into episodes)
 *   3. Minimal 3-column pings: a,b,t
 */
export function parseWardContactsCsv(text: string): ParsedCsvWard {
  const lines = text
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l.length > 0 && !l.startsWith("#"));
  if (!lines.length) throw new Error("CSV is empty.");

  const splitRow = (line: string) =>
    line.includes(",")
      ? line.split(",").map(s => s.trim())
      : line.includes("\t")
        ? line.split("\t").map(s => s.trim())
        : line.split(/\s+/);

  const firstCols = splitRow(lines[0]).map(c => c.toLowerCase());
  const hasHeader = firstCols.some(c =>
    ["a", "b", "from", "to", "person_a", "person_b", "start", "end", "t", "time", "timestamp"].includes(c),
  );
  const dataLines = hasHeader ? lines.slice(1) : lines;
  if (!dataLines.length) throw new Error("CSV has a header but no contact rows.");

  const colIdx = (names: string[], fallback: number): number => {
    if (!hasHeader) return fallback;
    for (const n of names) {
      const i = firstCols.indexOf(n);
      if (i >= 0) return i;
    }
    return -1;
  };

  // Detect SocioPatterns 5-column format: t a b role_a role_b
  const looksLikeSocioPatterns =
    !hasHeader &&
    splitRow(dataLines[0]).length >= 5 &&
    VALID_ROLES.has(splitRow(dataLines[0])[3].toUpperCase() as Role);

  const idxA = looksLikeSocioPatterns ? 1 : colIdx(["a", "from", "person_a", "id_a", "source"], 0);
  const idxB = looksLikeSocioPatterns ? 2 : colIdx(["b", "to", "person_b", "id_b", "target"], 1);
  const idxStart = looksLikeSocioPatterns ? 0 : colIdx(["start", "t", "time", "timestamp", "start_s"], 2);
  const idxEnd = looksLikeSocioPatterns ? -1 : colIdx(["end", "end_s", "stop"], hasHeader ? -1 : 3);
  const idxRoleA = looksLikeSocioPatterns ? 3 : colIdx(["role_a", "from_role"], hasHeader ? -1 : 4);
  const idxRoleB = looksLikeSocioPatterns ? 4 : colIdx(["role_b", "to_role"], hasHeader ? -1 : 5);

  if (idxA < 0 || idxB < 0 || idxStart < 0) {
    throw new Error("CSV must include columns for person A, person B, and start/time (e.g. a,b,start,end).");
  }

  const roleMap = new Map<number, Role>();
  const rawEpisodes: { a: number; b: number; start: number; end: number }[] = [];
  const rawPings: { a: number; b: number; t: number }[] = [];
  const idMap = new Map<string, number>();
  let nextSynthId = 1001;

  const parseId = (raw: string): number => {
    const n = Number(raw);
    if (Number.isFinite(n) && Number.isInteger(n) && n >= 0) return n;
    let mapped = idMap.get(raw);
    if (mapped === undefined) {
      mapped = nextSynthId++;
      idMap.set(raw, mapped);
    }
    return mapped;
  };

  const assignRole = (id: number, raw?: string) => {
    if (raw) {
      const up = raw.toUpperCase().slice(0, 3) as Role;
      if (VALID_ROLES.has(up)) {
        roleMap.set(id, up);
        return;
      }
    }
    if (!roleMap.has(id)) {
      roleMap.set(id, DEFAULT_ROLE_CYCLE[roleMap.size % DEFAULT_ROLE_CYCLE.length]);
    }
  };

  for (const line of dataLines) {
    const cols = splitRow(line);
    if (cols.length < 3) continue;
    const a = parseId(cols[idxA]);
    const b = parseId(cols[idxB]);
    if (a === b) continue;
    const start = Number(cols[idxStart]);
    if (!Number.isFinite(start)) continue;

    assignRole(a, idxRoleA >= 0 ? cols[idxRoleA] : undefined);
    assignRole(b, idxRoleB >= 0 ? cols[idxRoleB] : undefined);

    const endVal = idxEnd >= 0 && cols[idxEnd] !== undefined && cols[idxEnd] !== "" ? Number(cols[idxEnd]) : NaN;
    if (Number.isFinite(endVal) && endVal >= start) {
      rawEpisodes.push({ a: Math.min(a, b), b: Math.max(a, b), start: Math.round(start), end: Math.round(Math.max(endVal, start + 20)) });
    } else {
      rawPings.push({ a: Math.min(a, b), b: Math.max(a, b), t: Math.round(start) });
    }
  }

  // Coalesce 20s pings separated by <= 60s into contact episodes
  if (rawPings.length) {
    rawPings.sort((x, y) => x.a - y.a || x.b - y.b || x.t - y.t);
    let cur = { a: rawPings[0].a, b: rawPings[0].b, start: rawPings[0].t, end: rawPings[0].t + 20 };
    for (let i = 1; i < rawPings.length; i++) {
      const p = rawPings[i];
      if (p.a === cur.a && p.b === cur.b && p.t <= cur.end + 60) {
        cur.end = Math.max(cur.end, p.t + 20);
      } else {
        rawEpisodes.push(cur);
        cur = { a: p.a, b: p.b, start: p.t, end: p.t + 20 };
      }
    }
    rawEpisodes.push(cur);
  }

  if (roleMap.size < 2 || rawEpisodes.length < 1) {
    throw new Error("Need at least 2 people and 1 valid contact row.");
  }

  // Normalize epoch so the dataset starts near Day 1 morning (06:00) if timestamps are Unix epoch or 0-based
  const minT = rawEpisodes.reduce((m, e) => Math.min(m, e.start), Infinity);
  const shift = minT > 500_000 ? minT - 21_600 : 0;

  rawEpisodes.sort((x, y) => x.start - y.start);
  const contacts: ContactTuple[] = rawEpisodes.map(e => {
    const s = Math.max(0, e.start - shift);
    const en = Math.max(s + 20, e.end - shift);
    const day = Math.floor(s / 86_400) + 1;
    return [e.a, e.b, s, en, en - s, day];
  });

  const people = [...roleMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .slice(0, 120)
    .map(([id, role]) => ({ id, role }));
  const allowedIds = new Set(people.map(p => p.id));
  const filteredContacts = contacts.filter(c => allowedIds.has(c[0]) && allowedIds.has(c[1]));

  const wardJson: WardJson = {
    people,
    contacts: filteredContacts,
    outbreaks: [],
    infected: [],
    policyRuns: [],
  };

  return {
    wardJson,
    peopleCount: people.length,
    contactCount: filteredContacts.length,
  };
}

/** Ready-to-test 12-person clinic shift CSV for one-click local import verification. */
export const SAMPLE_WARD_CSV = [
  "a,b,start,end,role_a,role_b",
  "101,102,28800,30000,NUR,PAT",
  "101,103,30600,31800,NUR,PAT",
  "101,104,32400,33600,NUR,MED",
  "104,105,36000,37500,MED,ADM",
  "102,106,68400,69900,PAT,NUR",
  "104,107,72000,73800,MED,PAT",
  "104,108,74400,75900,MED,NUR",
  "106,109,108000,109800,NUR,PAT",
  "108,110,111600,113400,NUR,PAT",
  "108,111,115200,117000,NUR,ADM",
  "105,112,118800,120600,ADM,PAT",
  "101,106,122400,123900,NUR,NUR",
  "104,109,126000,127500,MED,PAT",
  "107,110,130000,131500,PAT,PAT",
  "111,112,135000,136800,ADM,PAT",
].join("\n") + "\n";

