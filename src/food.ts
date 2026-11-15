import * as db from "./db";

export type Targets = { sat_fat_g: number; fibre_g: number; kcal: number; protein_g: number };

const DEFAULT_TARGETS: Targets = { sat_fat_g: 20, fibre_g: 10, kcal: 2100, protein_g: 120 };
const VERDICT: Record<string, string> = { green: "🟢", amber: "🟡", red: "🔴" };

export async function getTargets(d1: D1Database, userId: number): Promise<Targets> {
  const raw = await db.getState(d1, `targets:${userId}`);
  return raw ? { ...DEFAULT_TARGETS, ...(JSON.parse(raw) as Partial<Targets>) } : DEFAULT_TARGETS;
}

const sum = (meals: db.Meal[], key: keyof Targets) => meals.reduce((s, m) => s + (m[key] ?? 0), 0);

function bar(value: number, target: number, slots = 5): string {
  const filled = Math.max(0, Math.min(slots, Math.round((value / target) * slots)));
  return "▰".repeat(filled) + "▱".repeat(slots - filled);
}

/**
 * One-line daily counter, calculated in code so it's always consistent:
 * a dot per meal, saturated fat as a budget (less is better) and fibre as a goal (more is better).
 */
export function dailyCounter(meals: db.Meal[], t: Targets): string {
  const dots = meals.map((m) => VERDICT[m.verdict ?? ""] ?? "⚪").join("") || "nothing yet";
  const sat = sum(meals, "sat_fat_g");
  const fibre = sum(meals, "fibre_g");
  const satNote = sat > t.sat_fat_g ? " 🔴 over" : sat >= 0.8 * t.sat_fat_g ? " 🟡 nearly used" : "";
  const fibreNote = fibre >= t.fibre_g ? " ✅" : "";
  return `Today ${dots} · Sat fat budget ${bar(sat, t.sat_fat_g)}${satNote} · Fibre goal ${bar(fibre, t.fibre_g)}${fibreNote}`;
}

/** The full numbers, for /food or when they ask for details. */
export function foodDetails(meals: db.Meal[], t: Targets): string {
  if (meals.length === 0) return "Nothing logged today yet. Send a photo or tell me what you ate.";
  const r = (v: number) => Math.round(v);
  return [
    "**Today's food**",
    ...meals.map(
      (m) =>
        `${VERDICT[m.verdict ?? ""] ?? "⚪"} ${m.description}: ~${r(m.kcal ?? 0)} kcal, sat fat ${r(m.sat_fat_g ?? 0)} g, fibre ${r(m.fibre_g ?? 0)} g, protein ${r(m.protein_g ?? 0)} g`,
    ),
    "",
    `**Totals:** ~${r(sum(meals, "kcal"))} of ${t.kcal} kcal · sat fat ${r(sum(meals, "sat_fat_g"))} of ${t.sat_fat_g} g · fibre ${r(sum(meals, "fibre_g"))} of ${t.fibre_g} g · protein ${r(sum(meals, "protein_g"))} of ${t.protein_g} g`,
    "All numbers are estimates.",
  ].join("\n");
}
