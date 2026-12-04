/**
 * Time formatting & deterministic clinical name utilities.
 * All times in the real dataset are seconds from the dataset epoch
 * (Mon Dec 6 2010 13:00 = t=0).
 */
import type { Person } from "./types.js";

const pad = (n: number) => String(Math.floor(n)).padStart(2, "0");

/** "Day N HH:MM" — the display format used throughout the UI. */
export function fmtTime(s: number): string {
  const day = Math.min(3, Math.floor(s / 86_400));
  const rem = s - day * 86_400;
  const hh  = Math.floor(rem / 3_600);
  const mm  = Math.floor((rem % 3_600) / 60);
  return `Day ${day + 1} ${pad(hh)}:${pad(mm)}`;
}

/** Compact form used in tight spaces: "D1 14:32" */
export function fmtShort(s: number): string {
  const day = Math.min(3, Math.floor(s / 86_400));
  const rem = s - day * 86_400;
  return `D${day + 1} ${pad(rem / 3_600)}:${pad((rem % 3_600) / 60)}`;
}

/** "20s", "N min", or "N h Mm" */
export function fmtDuration(s: number): string {
  if (s < 60) return `${Math.max(1, Math.round(s))}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** Role label for display */
export const ROLE_LABEL: Record<string, string> = {
  NUR: "Nurse",
  MED: "Doctor",
  PAT: "Patient",
  ADM: "Admin",
};

const NURSE_NAMES = [
  "Claire", "Amelie", "Camille", "Nadia", "Elena", "Lucie", "Manon", "Ines",
  "Margaux", "Chloe", "Pauline", "Adele", "Hana", "Mila", "Sora", "Lea",
  "Celine", "Noemi", "Juliette", "Clara", "Romy", "Iris", "Maya", "Zoe",
  "Lina", "Agnes", "Eva", "Tessa",
];
const DOCTOR_NAMES = [
  "Laurent", "Moreau", "Roux", "Mercier", "Blanc", "Garnier", "Faure", "Chevalier",
  "Gauthier", "Perrin", "Robin", "Clement", "Dumas", "Vidal", "Riviere", "Caron",
];
const PATIENT_NAMES = [
  "Henri", "Marcel", "Simone", "Odette", "Bernard", "Colette", "Andre", "Jeanne",
  "Rene", "Yvette", "Maurice", "Gisele", "Georges", "Denise", "Lucien", "Paulette",
  "Raymond", "Solange", "Albert", "Suzanne", "Emile", "Therese", "Louis", "Marie",
  "Paul", "Rose", "Victor", "Helene", "Pierre", "Aline",
];
const ADMIN_NAMES = [
  "Sophie", "Julien", "Marc", "Valerie", "Nicolas", "Benoit", "Sandrine", "Thomas",
  "Audrey", "Cedric", "Laure", "Romain",
];

/** Deterministic clinical first/last name for memorable deduction (e.g. "Nurse Claire", "Dr. Laurent"). */
export function personName(person: Pick<Person, "id" | "role">): string {
  const h = Math.abs((person.id * 2654435761) >>> 0);
  if (person.role === "NUR") return `Nurse ${NURSE_NAMES[h % NURSE_NAMES.length]}`;
  if (person.role === "MED") return `Dr. ${DOCTOR_NAMES[h % DOCTOR_NAMES.length]}`;
  if (person.role === "ADM") return `Admin ${ADMIN_NAMES[h % ADMIN_NAMES.length]}`;
  return `Patient ${PATIENT_NAMES[h % PATIENT_NAMES.length]}`;
}

/** Full clinical label pairing memorable name with Cypher person_id (e.g. "Nurse Claire #1114"). */
export function personLabel(person: Pick<Person, "id" | "role">): string {
  return `${personName(person)} #${person.id}`;
}

/** Short display id: "NUR-1114" → "N1114" for tight spaces */
export function shortId(role: string, id: number): string {
  return `${role[0]}${id}`;
}
