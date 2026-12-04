/**
 * megaWard.ts — Expanded 32-person, 2-day, 3-Source synthetic hospital campaign.
 *
 * Designed for intense multi-wing outbreak investigation where catching Source 1
 * does NOT end the shift:
 *   - Wave 1 (Day 1 Morning): Nurse #5011 (West Wing float nurse) sparks Bay 1
 *   - Wave 2 (Day 1 Evening): Independent Doctor #5022 (ER / East Wing) starts a new cluster
 *   - Wave 3 (Day 2 Morning): Independent Admin #5029 (Reception) exposes Nurse #5017 +
 *                             silently incubating Doctor #5026 before Day 2 rounds!
 */
import type { Contact, InfectedEdge, Person, WardJson } from "./types.js";

export const MEGA_OUTBREAK_ID = "mega-1";

export const MEGA_SRC_1 = 5011; // Wave 1: West Wing Float Nurse
export const MEGA_SRC_2 = 5022; // Wave 2: East Wing / ER Physician
export const MEGA_SRC_3 = 5029; // Wave 3: Central Reception Admin
export const MEGA_SILENT_HUB = 5026; // Silently exposed by #5029 on Day 2 morning!

const H = 3_600;
const M = 60;
const D1 = 0;
const D2 = 86_400;

function contact(a: number, b: number, start: number, durS: number): Contact {
  return {
    a,
    b,
    start,
    end: start + durS,
    duration_s: durS,
    day: Math.floor(start / 86_400) + 1,
  };
}

function inf(from: number, to: number, t: number, durS: number): InfectedEdge {
  return {
    outbreak: MEGA_OUTBREAK_ID,
    from,
    to,
    t,
    via_start: t,
    via_end: t + durS,
  };
}

export function buildMegaWardJson(): WardJson {
  const people: Person[] = [
    // 12 Patients (North Bays + South ER Cots)
    { id: 5001, role: "PAT" }, { id: 5002, role: "PAT" }, { id: 5003, role: "PAT" },
    { id: 5004, role: "PAT" }, { id: 5005, role: "PAT" }, { id: 5006, role: "PAT" },
    { id: 5007, role: "PAT" }, { id: 5008, role: "PAT" }, { id: 5009, role: "PAT" },
    { id: 5010, role: "PAT" }, { id: 5031, role: "PAT" }, { id: 5032, role: "PAT" },
    // 10 Nurses (West Station + roving ward & ER)
    { id: 5011, role: "NUR" }, { id: 5012, role: "NUR" }, { id: 5013, role: "NUR" },
    { id: 5014, role: "NUR" }, { id: 5015, role: "NUR" }, { id: 5016, role: "NUR" },
    { id: 5017, role: "NUR" }, { id: 5018, role: "NUR" }, { id: 5019, role: "NUR" },
    { id: 5020, role: "NUR" },
    // 7 Doctors (East Lounge + consulting)
    { id: 5021, role: "MED" }, { id: 5022, role: "MED" }, { id: 5023, role: "MED" },
    { id: 5024, role: "MED" }, { id: 5025, role: "MED" }, { id: 5026, role: "MED" },
    { id: 5027, role: "MED" },
    // 3 Admins (Central Reception + ER Intake)
    { id: 5028, role: "ADM" }, { id: 5029, role: "ADM" }, { id: 5030, role: "ADM" },
  ];

  // Rich, bustling contact network (both outbreak links and red-herring routine contacts!)
  const contacts: Contact[] = [
    // ── Day 1 Morning: Routine rounds + Wave 1 (Source #5011) ──
    contact(5012, 5002, D1 + 8 * H + 40 * M, 180),  // Red herring nurse visited #5002
    contact(5021, 5002, D1 + 8 * H + 55 * M, 120),  // Red herring doctor visited #5002
    contact(5011, 5002, D1 + 9 * H + 15 * M, 420),  // INFECT: 5011 -> 5002 (first alert at 10:15!)
    contact(5014, 5001, D1 + 9 * H + 20 * M, 300),
    contact(5014, 5012, D1 + 9 * H + 40 * M, 240),
    contact(5015, 5003, D1 + 9 * H + 50 * M, 260),
    contact(5011, 5012, D1 + 9 * H + 55 * M, 140),
    contact(5021, 5023, D1 + 10 * H + 5 * M, 240),
    contact(5028, 5030, D1 + 10 * H + 10 * M, 300),
    // Wave 1 outgoing transmissions from #5011 (blockable if you catch #5011 fast!)
    contact(5011, 5004, D1 + 11 * H + 10 * M, 360), // INFECT: 5011 -> 5004
    contact(5011, 5013, D1 + 11 * H + 45 * M, 320), // INFECT: 5011 -> 5013
    contact(5014, 5015, D1 + 12 * H + 10 * M, 360), // High-contact healthy nurse (fever scare candidate!)
    contact(5011, 5006, D1 + 12 * H + 30 * M, 380), // INFECT: 5011 -> 5006
    contact(5011, 5028, D1 + 13 * H + 20 * M, 300), // INFECT: 5011 -> 5028 (Admin hub if unstopped!)
    contact(5014, 5003, D1 + 14 * H + 15 * M, 280),
    contact(5019, 5007, D1 + 14 * H + 50 * M, 220),
    contact(5023, 5008, D1 + 15 * H + 20 * M, 240),

    // ── Day 1 Evening: Independent Wave 2 (ER Physician #5022) ──
    contact(5016, 5009, D1 + 16 * H + 10 * M, 160), // Routine ER triage
    contact(5022, 5009, D1 + 16 * H + 40 * M, 440), // INFECT: 5022 -> 5009 (alert at 18:10!)
    contact(5022, 5023, D1 + 17 * H + 15 * M, 120), // Brief corridor chat
    contact(5030, 5009, D1 + 17 * H + 30 * M, 180), // ER intake check-in
    contact(5015, 5018, D1 + 18 * H + 5 * M, 200),
    // Wave 2 outgoing transmissions from #5022
    contact(5022, 5024, D1 + 19 * H + 15 * M, 360), // INFECT: 5022 -> 5024
    contact(5022, 5016, D1 + 19 * H + 50 * M, 320), // INFECT: 5022 -> 5016
    contact(5022, 5010, D1 + 20 * H + 30 * M, 400), // INFECT: 5022 -> 5010
    contact(5022, 5025, D1 + 21 * H + 15 * M, 340), // INFECT: 5022 -> 5025
    contact(5022, 5018, D1 + 22 * H + 0 * M, 300),  // INFECT: 5022 -> 5018
    // Secondary branch if #5013 from Wave 1 wasn't stopped
    contact(5013, 5001, D1 + 22 * H + 45 * M, 320), // INFECT: 5013 -> 5001
    contact(5014, 5020, D1 + 23 * H + 10 * M, 240),

    // ── Day 2 Morning: Independent Wave 3 (Reception Admin #5029 + silent #5026!) ──
    contact(5029, 5030, D2 + 7 * H + 15 * M, 140),  // Routine desk handoff
    contact(5029, 5017, D2 + 7 * H + 40 * M, 380),  // INFECT: 5029 -> 5017 (alert at D2 09:00!)
    contact(5029, 5026, D2 + 8 * H + 15 * M, 420),  // INFECT: 5029 -> 5026 (ALREADY incubating at 09:00!)
    contact(5015, 5017, D2 + 8 * H + 25 * M, 160),  // Red herring nurse
    contact(5028, 5031, D2 + 8 * H + 40 * M, 300),  // INFECT: 5028 -> 5031 (if Wave 1 escaped!)
    contact(5028, 5032, D2 + 9 * H + 10 * M, 300),  // INFECT: 5028 -> 5032 (if Wave 1 escaped!)
    // Wave 3 outgoing transmissions from #5029
    contact(5029, 5005, D2 + 10 * H + 10 * M, 340), // INFECT: 5029 -> 5005
    contact(5029, 5019, D2 + 10 * H + 45 * M, 320), // INFECT: 5029 -> 5019
    contact(5029, 5027, D2 + 11 * H + 20 * M, 360), // INFECT: 5029 -> 5027
    // Silent Hub #5026 erupts after incubating (unless caught by tracing #5029!)
    contact(5026, 5007, D2 + 12 * H + 30 * M, 360), // INFECT: 5026 -> 5007
    contact(5026, 5008, D2 + 13 * H + 15 * M, 340), // INFECT: 5026 -> 5008
    contact(5026, 5020, D2 + 14 * H + 0 * M, 320),  // INFECT: 5026 -> 5020
    contact(5026, 5015, D2 + 14 * H + 45 * M, 300), // INFECT: 5026 -> 5015
    contact(5014, 5003, D2 + 15 * H + 15 * M, 240),
  ].sort((x, y) => x.start - y.start);

  const infected: InfectedEdge[] = [
    // Wave 1 (Source #5011)
    inf(5011, 5002, D1 + 9 * H + 15 * M, 420),
    inf(5011, 5004, D1 + 11 * H + 10 * M, 360),
    inf(5011, 5013, D1 + 11 * H + 45 * M, 320),
    inf(5011, 5006, D1 + 12 * H + 30 * M, 380),
    inf(5011, 5028, D1 + 13 * H + 20 * M, 300),
    inf(5013, 5001, D1 + 22 * H + 45 * M, 320),
    inf(5028, 5031, D2 + 8 * H + 40 * M, 300),
    inf(5028, 5032, D2 + 9 * H + 10 * M, 300),
    // Wave 2 (Independent Source #5022 — ER Physician)
    inf(5022, 5009, D1 + 16 * H + 40 * M, 440),
    inf(5022, 5024, D1 + 19 * H + 15 * M, 360),
    inf(5022, 5016, D1 + 19 * H + 50 * M, 320),
    inf(5022, 5010, D1 + 20 * H + 30 * M, 400),
    inf(5022, 5025, D1 + 21 * H + 15 * M, 340),
    inf(5022, 5018, D1 + 22 * H + 0 * M, 300),
    // Wave 3 (Independent Source #5029 — Reception Admin + Silent Hub #5026)
    inf(5029, 5017, D2 + 7 * H + 40 * M, 380),
    inf(5029, 5026, D2 + 8 * H + 15 * M, 420),
    inf(5029, 5005, D2 + 10 * H + 10 * M, 340),
    inf(5029, 5019, D2 + 10 * H + 45 * M, 320),
    inf(5029, 5027, D2 + 11 * H + 20 * M, 360),
    inf(5026, 5007, D2 + 12 * H + 30 * M, 360),
    inf(5026, 5008, D2 + 13 * H + 15 * M, 340),
    inf(5026, 5020, D2 + 14 * H + 0 * M, 320),
    inf(5026, 5015, D2 + 14 * H + 45 * M, 300),
  ];

  return {
    people,
    contacts,
    outbreaks: [
      {
        id: MEGA_OUTBREAK_ID,
        origin: MEGA_SRC_1,
        t0: D1,
        extraOrigins: [
          { id: MEGA_SRC_2, t0: D1 + 6 * H },  // Contagious by D1 16:00
          { id: MEGA_SRC_3, t0: D1 + 21 * H }, // Contagious by D2 07:00
        ],
        infected_count: infected.length,
        beta: 0.38,
        seed: 777,
      },
    ],
    infected,
    policyRuns: [],
  };
}
