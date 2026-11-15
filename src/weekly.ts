import { weeklySummary } from "./coach";
import * as db from "./db";
import type { Env } from "./env";
import { fetchRecent } from "./intervals";
import { addDays, localNow, weekdayIndex } from "./time";

/**
 * Weekly memory: every Sunday evening the code totals each person's week and the
 * model writes a short summary that later turns read ("Recent weeks"). This is
 * how the coach notices patterns across weeks without keeping all history.
 */

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const f1 = (v: number | null) => (v == null ? "–" : v.toFixed(1));

export async function weekStats(env: Env, user: db.User, monday: string, today: string): Promise<string> {
  const [meals, weights, memories, garmin] = await Promise.all([
    env.DB.prepare("SELECT local_date, verdict, sat_fat_g, fibre_g FROM meals WHERE user_id = ? AND local_date BETWEEN ? AND ?")
      .bind(user.telegram_id, monday, today)
      .all<{ local_date: string; verdict: string; sat_fat_g: number; fibre_g: number }>()
      .then((r) => r.results),
    env.DB.prepare("SELECT local_date, kg FROM weigh_ins WHERE user_id = ? AND local_date BETWEEN ? AND ? ORDER BY local_date")
      .bind(user.telegram_id, monday, today)
      .all<{ local_date: string; kg: number }>()
      .then((r) => r.results),
    env.DB.prepare("SELECT kind, content, active FROM memories WHERE user_id = ? AND updated_at >= ?")
      .bind(user.telegram_id, monday)
      .all<{ kind: string; content: string; active: number }>()
      .then((r) => r.results),
    user.intervals_athlete_id && user.intervals_api_key
      ? fetchRecent({ athleteId: user.intervals_athlete_id, apiKey: user.intervals_api_key }, monday, today).catch(() => null)
      : Promise.resolve(null),
  ]);

  const byDay = new Map<string, number>();
  for (const m of meals) byDay.set(m.local_date, (byDay.get(m.local_date) ?? 0) + (m.sat_fat_g ?? 0));
  const colours = { green: 0, amber: 0, red: 0 } as Record<string, number>;
  for (const m of meals) colours[m.verdict] = (colours[m.verdict] ?? 0) + 1;

  const lines = [`Week ${monday} to ${today}, calculated by code:`];
  if (garmin) {
    const acts = garmin.activities;
    const runs = acts.filter((a) => a.type.includes("Run"));
    const runKm = runs.reduce((s, a) => s + (a.distance ?? 0), 0) / 1000;
    const easyCapBreaks = runs.filter((a) => (a.max_heartrate ?? 0) > 162).length;
    lines.push(
      `- Training: ${acts.length} sessions on ${new Set(acts.map((a) => a.start_date_local.slice(0, 10))).size} days; ` +
        `${runs.length} runs, ${runKm.toFixed(1)} km; runs with max HR over 162: ${easyCapBreaks}.`,
    );
    const w = garmin.wellness;
    lines.push(
      `- Recovery: avg sleep ${f1(avg(w.map((x) => (x.sleepSecs ?? 0) / 3600).filter((x) => x > 0)))} h, ` +
        `avg HRV ${f1(avg(w.map((x) => x.hrv ?? 0).filter((x) => x > 0)))}, avg resting HR ${f1(avg(w.map((x) => x.restingHR ?? 0).filter((x) => x > 0)))}; ` +
        `nights under 6 h: ${w.filter((x) => x.sleepSecs && x.sleepSecs < 6 * 3600).length}.`,
    );
  } else {
    lines.push("- Training and recovery: no Intervals data.");
  }
  lines.push(
    meals.length
      ? `- Food: ${meals.length} meals logged on ${byDay.size} days (🟢 ${colours.green ?? 0}, 🟡 ${colours.amber ?? 0}, 🔴 ${colours.red ?? 0}); ` +
          `avg saturated fat on logged days ${f1(avg([...byDay.values()]))} g; days over 20 g: ${[...byDay.values()].filter((v) => v > 20).length}.`
      : "- Food: nothing logged.",
  );
  lines.push(
    weights.length >= 2
      ? `- Weight: ${weights[0]!.kg} → ${weights.at(-1)!.kg} kg (${(weights.at(-1)!.kg - weights[0]!.kg).toFixed(2)}).`
      : weights.length === 1
        ? `- Weight: one weigh-in, ${weights[0]!.kg} kg.`
        : "- Weight: no weigh-ins.",
  );
  if (memories.length) {
    lines.push(`- Memory changes: ${memories.map((m) => `${m.active ? "" : "(forgotten) "}${m.kind}: ${m.content}`).join("; ")}.`);
  }
  return lines.join("\n");
}

export async function summariseWeek(env: Env, user: db.User): Promise<string> {
  const now = localNow(env.COACH_TZ);
  const monday = addDays(now.date, -weekdayIndex(now.weekday));
  const stats = await weekStats(env, user, monday, now.date);
  const summary = await weeklySummary(env, user, stats);
  await env.DB.prepare(
    `INSERT INTO weekly_summaries (user_id, week_start, content) VALUES (?, ?, ?)
     ON CONFLICT (user_id, week_start) DO UPDATE SET content = excluded.content, created_at = datetime('now')`,
  )
    .bind(user.telegram_id, monday, summary)
    .run();
  return summary;
}

/** Cron: Sunday 20:00–20:59 local, once per person per week. */
export async function runWeeklySummaries(env: Env): Promise<void> {
  const now = localNow(env.COACH_TZ);
  if (now.weekday !== "Sunday" || now.hour !== 20) return;
  const monday = addDays(now.date, -weekdayIndex(now.weekday));
  const { results: users } = await env.DB.prepare("SELECT * FROM users").all<db.User>();
  for (const user of users) {
    const done = await env.DB.prepare("SELECT 1 FROM weekly_summaries WHERE user_id = ? AND week_start = ?")
      .bind(user.telegram_id, monday)
      .first();
    if (done) continue;
    await summariseWeek(env, user).catch((err) => console.error("weekly summary failed", user.telegram_id, err));
  }
}
