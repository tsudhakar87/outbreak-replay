/**
 * Time formatting utilities.
 * All times in the real dataset are seconds from the dataset epoch
 * (Mon Dec 6 2010 13:00 = t=0).
 */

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

/** Short display id: "NUR-1114" → "N1114" for tight spaces */
export function shortId(role: string, id: number): string {
  return `${role[0]}${id}`;
}
