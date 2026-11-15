import type { Activity, Wellness } from "./intervals";
import { addDays } from "./time";

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

const n = (v: number | null | undefined, digits = 0) => (v == null ? "–" : v.toFixed(digits));
const signed = (v: number) => `${v > 0 ? "+" : ""}${Math.round(v)}`;

function pace(distanceM: number, seconds: number): string {
  if (!distanceM || !seconds) return "";
  const secPerKm = seconds / (distanceM / 1000);
  return `${Math.floor(secPerKm / 60)}:${String(Math.round(secPerKm % 60)).padStart(2, "0")}/km`;
}

const isRun = (a: Activity) => a.type.includes("Run");
const km = (as: Activity[]) => as.reduce((s, a) => s + (a.distance ?? 0), 0) / 1000;

export type Readiness = {
  verdict: string;
  lines: string[];
};

/**
 * Computes last night's readiness deterministically so every model gets the same,
 * correct numbers. Baselines exclude today. Thresholds: HRV >10 ms under baseline,
 * resting HR >5 over baseline, or under 6 h of sleep each count as a warning.
 */
export function readiness(wellness: Wellness[], today: string): Readiness {
  const history = wellness.filter((w) => w.id < today);
  const vals = (key: keyof Wellness) =>
    history.map((d) => d[key]).filter((v): v is number => typeof v === "number" && v > 0);
  const baseHrv = median(vals("hrv"));
  const baseRhr = median(vals("restingHR"));
  const baseSleep = median(vals("sleepSecs"));
  const row = wellness.find((w) => w.id === today);

  if (!row?.sleepSecs && !row?.hrv) {
    return {
      verdict: "unknown: last night's data hasn't synced yet",
      lines: [
        `Last night (${today}): NOT SYNCED. There is no sleep, HRV or resting HR for last night yet.`,
        "Do not report any earlier night's numbers as last night. Tell them to open Garmin Connect to sync.",
      ],
    };
  }

  const sleepH = row.sleepSecs ? row.sleepSecs / 3600 : null;
  const hrvDelta = row.hrv && baseHrv ? row.hrv - baseHrv : null;
  const rhrDelta = row.restingHR && baseRhr ? row.restingHR - baseRhr : null;
  const hrvLow = hrvDelta != null && hrvDelta < -10;
  const rhrHigh = rhrDelta != null && rhrDelta > 5;
  const shortSleep = sleepH != null && sleepH < 6;

  const verdict =
    hrvLow && rhrHigh
      ? "🛑 rest or very easy (HRV low AND resting HR high)"
      : hrvLow || rhrHigh || shortSleep
        ? `⚠️ easy day (${[hrvLow && "HRV low", rhrHigh && "resting HR high", shortSleep && "short sleep"].filter(Boolean).join(", ")})`
        : "✅ go";

  return {
    verdict,
    lines: [
      `Sleep: ${n(sleepH, 1)} h (usual ${n(baseSleep ? baseSleep / 3600 : null, 1)} h), sleep score ${n(row.sleepScore)}.`,
      `HRV: ${n(row.hrv)} ms vs baseline ${n(baseHrv)} (${hrvDelta == null ? "–" : signed(hrvDelta)}).`,
      `Resting HR: ${n(row.restingHR)} vs baseline ${n(baseRhr)} (${rhrDelta == null ? "–" : signed(rhrDelta)}).`,
      `Verdict: ${verdict}.`,
    ],
  };
}

/** Weekly training totals (Monday-start weeks). */
export function trainingTotals(activities: Activity[], today: string, weekdayIndex: number): string[] {
  const monday = addDays(today, -weekdayIndex);
  const lastMonday = addDays(monday, -7);
  const thisWeek = activities.filter((a) => a.start_date_local.slice(0, 10) >= monday);
  const lastWeek = activities.filter((a) => {
    const d = a.start_date_local.slice(0, 10);
    return d >= lastMonday && d < monday;
  });
  const runs = activities.filter(isRun).sort((a, b) => b.start_date_local.localeCompare(a.start_date_local));
  const lastRun = runs[0];
  const daysSinceRun = lastRun
    ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${lastRun.start_date_local.slice(0, 10)}T00:00:00Z`)) / 86_400_000)
    : null;
  return [
    `This week (since Monday ${monday}): ${thisWeek.length} sessions, running ${km(thisWeek.filter(isRun)).toFixed(1)} km over ${thisWeek.filter(isRun).length} runs.`,
    `Last week: ${lastWeek.length} sessions, running ${km(lastWeek.filter(isRun)).toFixed(1)} km over ${lastWeek.filter(isRun).length} runs.`,
    lastRun
      ? `Last run: ${lastRun.start_date_local.slice(0, 10)} (${daysSinceRun} days ago), avg HR ${n(lastRun.average_heartrate)}.`
      : "Last run: none in the last 3 weeks.",
  ];
}

/** Compact, model-friendly text summary of recent Garmin data. */
export function garminSummary(
  wellness: Wellness[],
  activities: Activity[],
  opts: { today: string; weekdayIndex: number; wellnessDays: number; activityDays: number },
): string {
  const r = readiness(wellness, opts.today);
  const latestVo2 = [...wellness].sort((a, b) => a.id.localeCompare(b.id)).reverse().find((d) => d.vo2max)?.vo2max;
  const lines = [
    "Readiness (calculated by code: trust these numbers and this verdict):",
    ...r.lines.map((l) => `- ${l}`),
    "",
    "Training totals (calculated by code):",
    ...trainingTotals(activities, opts.today, opts.weekdayIndex).map((l) => `- ${l}`),
    `- Latest VO2max: ${n(latestVo2)}.`,
    "",
    "Daily wellness, newest first (date: RHR / HRV / sleep h / sleep score / steps). Only today's row is last night; older rows are earlier nights:",
  ];
  for (const d of [...wellness].sort((a, b) => b.id.localeCompare(a.id)).slice(0, opts.wellnessDays)) {
    lines.push(
      `- ${d.id}: ${n(d.restingHR)} / ${n(d.hrv)} / ${n(d.sleepSecs ? d.sleepSecs / 3600 : null, 1)} / ${n(d.sleepScore)} / ${n(d.steps)}`,
    );
  }

  const since = addDays(opts.today, -opts.activityDays);
  const recent = activities
    .filter((a) => a.start_date_local.slice(0, 10) >= since)
    .sort((a, b) => b.start_date_local.localeCompare(a.start_date_local));
  lines.push("", `Activities in the last ${opts.activityDays} days, newest first:`);
  if (recent.length === 0) lines.push("- none");
  for (const a of recent) {
    const dist = a.distance ? `${(a.distance / 1000).toFixed(1)} km` : "";
    const mins = a.moving_time ? `${Math.round(a.moving_time / 60)} min` : "";
    const p = isRun(a) && a.distance && a.moving_time ? pace(a.distance, a.moving_time) : "";
    const hr = a.average_heartrate ? `avg HR ${Math.round(a.average_heartrate)} (max ${a.max_heartrate ?? "–"})` : "";
    const zones = a.icu_hr_zone_times?.length
      ? (() => {
          const total = a.icu_hr_zone_times.reduce((s, v) => s + v, 0) || 1;
          return `HR zones % ${a.icu_hr_zone_times.map((v) => Math.round((100 * v) / total)).join("/")}`;
        })()
      : "";
    lines.push(
      `- ${a.start_date_local.slice(0, 16).replace("T", " ")} ${a.type} "${a.name}": ${[dist, mins, p, hr, zones].filter(Boolean).join(", ")}`,
    );
  }
  return lines.join("\n");
}
