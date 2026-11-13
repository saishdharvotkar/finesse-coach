import type { Activity, Wellness } from "./intervals";

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

const n = (v: number | null | undefined, digits = 0) => (v == null ? "–" : v.toFixed(digits));

function pace(distanceM: number, seconds: number): string {
  if (!distanceM || !seconds) return "";
  const secPerKm = seconds / (distanceM / 1000);
  return `${Math.floor(secPerKm / 60)}:${String(Math.round(secPerKm % 60)).padStart(2, "0")}/km`;
}

/** Compact, model-friendly text summary of recent Garmin data. */
export function garminSummary(wellness: Wellness[], activities: Activity[], showDays = 10): string {
  const vals = (key: keyof Wellness) =>
    wellness.map((d) => d[key]).filter((v): v is number => typeof v === "number" && v > 0);
  const baseHrv = median(vals("hrv"));
  const baseRhr = median(vals("restingHR"));
  const baseSleep = median(vals("sleepSecs"));
  const latestVo2 = [...wellness].reverse().find((d) => d.vo2max)?.vo2max;

  const lines = [
    `Baselines (median of ${wellness.length} days): HRV ${n(baseHrv)} ms, resting HR ${n(baseRhr)}, sleep ${n(baseSleep ? baseSleep / 3600 : null, 1)} h. Latest VO2max ${n(latestVo2)}.`,
    "",
    "Daily wellness, newest first (date: RHR / HRV / sleep h / sleep score / steps / fitness CTL / fatigue ATL):",
  ];
  for (const d of [...wellness].sort((a, b) => b.id.localeCompare(a.id)).slice(0, showDays)) {
    lines.push(
      `- ${d.id}: ${n(d.restingHR)} / ${n(d.hrv)} / ${n(d.sleepSecs ? d.sleepSecs / 3600 : null, 1)} / ${n(d.sleepScore)} / ${n(d.steps)} / ${n(d.ctl)} / ${n(d.atl)}`,
    );
  }

  lines.push("", "Activities, newest first:");
  const sorted = [...activities].sort((a, b) => b.start_date_local.localeCompare(a.start_date_local));
  if (sorted.length === 0) lines.push("- none");
  for (const a of sorted) {
    const km = a.distance ? `${(a.distance / 1000).toFixed(1)} km` : "";
    const mins = a.moving_time ? `${Math.round(a.moving_time / 60)} min` : "";
    const p = a.type.includes("Run") && a.distance && a.moving_time ? pace(a.distance, a.moving_time) : "";
    const hr = a.average_heartrate ? `avg HR ${Math.round(a.average_heartrate)} (max ${a.max_heartrate ?? "–"})` : "";
    const zones = a.icu_hr_zone_times?.length
      ? (() => {
          const total = a.icu_hr_zone_times.reduce((s, v) => s + v, 0) || 1;
          return `HR zones % ${a.icu_hr_zone_times.map((v) => Math.round((100 * v) / total)).join("/")}`;
        })()
      : "";
    const load = a.icu_training_load ? `load ${a.icu_training_load}` : "";
    lines.push(
      `- ${a.start_date_local.slice(0, 16).replace("T", " ")} ${a.type} "${a.name}": ${[km, mins, p, hr, zones, load].filter(Boolean).join(", ")}`,
    );
  }
  return lines.join("\n");
}
