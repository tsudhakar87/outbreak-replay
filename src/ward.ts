/**
 * Builds the Ward object from the raw ward.json payload.
 * Called once on startup in the main thread; the result is passed
 * into every pure game function and the Three.js renderer.
 */
import type { Ward, WardJson, Role } from "./types.js";

export function buildWard(json: WardJson): Ward {
  const people = json.people.map(p => ({ id: p.id, role: p.role as Role }));
  const contacts = json.contacts;
  const outbreaks = json.outbreaks;
  const infected = json.infected;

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

  return { people, contacts, outbreaks, infected, byId, adj, truth };
}
