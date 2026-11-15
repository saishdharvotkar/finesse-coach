import { weeklySummary } from "./coach";
import * as db from "./db";
import type { Env } from "./env";
import type { Group } from "./groups";
import { fetchActivities, fetchRecent } from "./intervals";
import { sendMessage } from "./telegram";
import { addDays, localNow, weekdayIndex } from "./time";

/**
 * Sunday 20:00 local:
 * - each person gets a weekly review in their DM: the code totals the week and the
 *   coach writes it. It's also stored as memory ("Recent weeks") for later turns.
 * - each crew group gets a short recap in its Weekly Recap topic, built by code from
 *   workout data only (no food, weight or recovery).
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

const fmtDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "short", timeZone: "UTC" });

/** The crew recap: per member, days trained against the group's target, sessions and running km. Code only. */
export async function groupRecap(env: Env, group: Group): Promise<string> {
  const now = localNow(env.COACH_TZ);
  const monday = addDays(now.date, -weekdayIndex(now.weekday));
  const { results: members } = await env.DB.prepare(
    "SELECT u.* FROM users u JOIN group_members m ON m.user_id = u.telegram_id WHERE m.chat_id = ? ORDER BY u.name",
  )
    .bind(group.chat_id)
    .all<db.User>();

  const rows = await Promise.all(
    members.map(async (u) => {
      if (!u.intervals_athlete_id || !u.intervals_api_key) return { name: u.name, linked: false, days: 0, sessions: 0, km: 0 };
      const acts = await fetchActivities({ athleteId: u.intervals_athlete_id, apiKey: u.intervals_api_key }, monday, now.date).catch(
        () => [],
      );
      return {
        name: u.name,
        linked: true,
        days: new Set(acts.map((a) => a.start_date_local.slice(0, 10))).size,
        sessions: acts.length,
        km: acts.filter((a) => a.type.includes("Run")).reduce((s, a) => s + (a.distance ?? 0), 0) / 1000,
      };
    }),
  );

  const t = group.weekly_target;
  const lines = [`📊 **Week of ${fmtDate(monday)} · ${group.title}**`];
  for (const r of rows) {
    if (!r.linked) {
      lines.push(`⚪ ${r.name}: watch not linked`);
      continue;
    }
    const km = r.km >= 0.1 ? ` · ${r.km.toFixed(1)} km running` : "";
    lines.push(`${r.days >= t ? "✅" : "⏳"} ${r.name}: ${r.days}/${t} days · ${r.sessions} session${r.sessions === 1 ? "" : "s"}${km}`);
  }
  const linked = rows.filter((r) => r.linked);
  const hit = linked.filter((r) => r.days >= t).length;
  const crewKm = linked.reduce((s, r) => s + r.km, 0);
  lines.push(
    `Crew: ${linked.reduce((s, r) => s + r.sessions, 0)} sessions${crewKm >= 0.1 ? ` · ${crewKm.toFixed(1)} km` : ""} · ${hit} of ${linked.length} hit the target`,
  );
  if (linked.length > 1 && hit === linked.length) lines.push("🔥 Everyone hit the target this week.");
  const top = [...linked].sort((a, b) => b.days - a.days || b.sessions - a.sessions)[0];
  if (linked.length > 1 && top && top.days > 0) lines.push(`🏆 Most days: ${top.name} (${top.days})`);
  return lines.join("\n");
}

/** Cron: Sunday 20:00–20:59 local. Each person's review once, each group's recap once. */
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
    try {
      const review = await summariseWeek(env, user);
      if (user.chat_id) await sendMessage(env, user.chat_id, `🗓️ **Your week**\n${review}`);
    } catch (err) {
      console.error("weekly review failed", user.telegram_id, err);
    }
  }

  const { results: groups } = await env.DB.prepare("SELECT * FROM groups").all<Group>();
  for (const g of groups) {
    const key = `recap:${g.chat_id}:${monday}`;
    if (await db.getState(env.DB, key)) continue;
    try {
      await sendMessage(env, g.chat_id, await groupRecap(env, g), g.recap_thread_id ?? undefined);
      await db.setState(env.DB, key, new Date().toISOString());
    } catch (err) {
      console.error("group recap failed", g.chat_id, err);
    }
  }
}
