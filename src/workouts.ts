import { workoutBreakdown } from "./coach";
import * as db from "./db";
import type { Env } from "./env";
import type { Group } from "./groups";
import { type Activity, type ActivityDetail, fetchActivities, fetchActivityDetail } from "./intervals";
import { sendMessage } from "./telegram";
import { addDays, localNow, weekdayIndex } from "./time";

/**
 * New-workout announcements, like Finesse: a short public post in each crew
 * group the user is in (🏃 Workouts topic), plus a private in-depth breakdown
 * in their coach DM. Runs on the 15-minute cron.
 */

const ZONE_NAMES = ["Z1", "Z2", "Z3", "Z4", "Z5a", "Z5b", "Z5c"];
const MAX_PER_TICK = 2;

const isRun = (a: Activity) => a.type.includes("Run");
const isRide = (a: Activity) => a.type.includes("Ride");

function look(a: Activity): { emoji: string; verb: string } {
  const t = a.type;
  if (isRun(a)) return { emoji: "🏃", verb: "ran" };
  if (isRide(a)) return { emoji: "🚴", verb: "rode" };
  if (t.includes("Swim")) return { emoji: "🏊", verb: "swam" };
  if (t.includes("Walk") || t.includes("Hike")) return { emoji: "🚶", verb: "walked" };
  if (/Padel|Tennis|Squash|Badminton|Pickleball/.test(t)) return { emoji: "🎾", verb: "played" };
  if (/HighIntensity|Weight|Strength|Crossfit|Workout/.test(t)) return { emoji: "🏋️", verb: "trained" };
  return { emoji: "💪", verb: "did" };
}

export function duration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.round(seconds % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

export function pace(distanceM: number, seconds: number): string {
  const secPerKm = seconds / (distanceM / 1000);
  return `${Math.floor(secPerKm / 60)}:${String(Math.round(secPerKm % 60)).padStart(2, "0")}/km`;
}

/** Distinct days with at least one activity, Monday to today. */
export function daysTrained(activities: Activity[], today: string, weekday: string): number {
  const monday = addDays(today, -weekdayIndex(weekday));
  return new Set(
    activities.map((a) => a.start_date_local.slice(0, 10)).filter((d) => d >= monday && d <= today),
  ).size;
}

/** The short post everyone in the group sees. Workout stats only: no HRV, food or weight. */
export function publicPost(name: string, a: Activity, week: number, target: number): string {
  const { emoji, verb } = look(a);
  const km = a.distance ? `**${(a.distance / 1000).toFixed(1)} km**` : `**${a.name}**`;
  const parts = [
    a.moving_time ? duration(a.moving_time) : "",
    isRun(a) && a.distance && a.moving_time ? pace(a.distance, a.moving_time) : "",
    isRide(a) && a.distance && a.moving_time ? `${((a.distance / 1000) / (a.moving_time / 3600)).toFixed(1)} km/h` : "",
    a.average_heartrate ? `avg HR ${Math.round(a.average_heartrate)}` : "",
  ].filter(Boolean);
  const streak = week >= target ? `**${week}/${target}** this week ✅` : `**${week}/${target}** this week`;
  return `${emoji} **${name}** ${verb} ${km}${parts.length ? ` · ${parts.join(" · ")}` : ""}\n${streak}`;
}

/** Everything the coach needs for the private breakdown, calculated in code. */
export function workoutDetailText(a: ActivityDetail): string {
  const lines = [
    `[New workout] ${a.type} "${a.name}" on ${a.start_date_local.replace("T", " ").slice(0, 16)}`,
    [
      a.distance ? `${(a.distance / 1000).toFixed(2)} km` : "",
      a.moving_time ? `moving ${duration(a.moving_time)}` : "",
      isRun(a) && a.distance && a.moving_time ? `avg pace ${pace(a.distance, a.moving_time)}` : "",
      a.average_heartrate ? `avg HR ${Math.round(a.average_heartrate)}` : "",
      a.max_heartrate ? `max HR ${a.max_heartrate}` : "",
      a.average_cadence ? `cadence ${Math.round(isRun(a) ? a.average_cadence * 2 : a.average_cadence)}${isRun(a) ? " spm" : " rpm"}` : "",
      a.total_elevation_gain ? `elevation +${Math.round(a.total_elevation_gain)} m` : "",
      a.icu_training_load ? `load ${a.icu_training_load}` : "",
    ]
      .filter(Boolean)
      .join(", "),
  ];
  const zones = a.icu_hr_zone_times ?? [];
  const total = zones.reduce((s, v) => s + v, 0);
  if (total > 0) {
    lines.push(
      `Time in HR zones: ${zones
        .map((v, i) => [ZONE_NAMES[i] ?? `Z${i + 1}`, Math.round((100 * v) / total)] as const)
        .filter(([, pct]) => pct > 0)
        .map(([z, pct]) => `${z} ${pct}%`)
        .join(", ")}`,
    );
  }
  const laps = (a.icu_intervals ?? []).filter((l) => (l.moving_time ?? 0) >= 30).slice(0, 15);
  if (laps.length > 1) {
    lines.push("Laps (distance, time, pace, avg/max HR, climb):");
    laps.forEach((l, i) => {
      const d = l.distance ?? 0;
      const t = l.moving_time ?? 0;
      lines.push(
        `- ${i + 1}: ${(d / 1000).toFixed(2)} km, ${duration(t)}${isRun(a) && d > 50 ? `, ${pace(d, t)}` : ""}, HR ${l.average_heartrate ? Math.round(l.average_heartrate) : "–"}/${l.max_heartrate ?? "–"}${l.total_elevation_gain ? `, +${Math.round(l.total_elevation_gain)} m` : ""}`,
      );
    });
    const hr = laps.map((l) => l.average_heartrate).filter((v): v is number => typeof v === "number");
    if (hr.length >= 2) {
      const half = Math.floor(hr.length / 2);
      const first = hr.slice(0, half).reduce((s, v) => s + v, 0) / half;
      const second = hr.slice(half).reduce((s, v) => s + v, 0) / (hr.length - half);
      lines.push(`Heart-rate drift (first half → second half of laps): ${Math.round(first)} → ${Math.round(second)} bpm`);
    }
  }
  return lines.join("\n");
}

async function groupsFor(env: Env, userId: number): Promise<Group[]> {
  const { results } = await env.DB.prepare(
    "SELECT g.* FROM groups g JOIN group_members m ON m.chat_id = g.chat_id WHERE m.user_id = ?",
  )
    .bind(userId)
    .all<Group>();
  return results;
}

/** Cron: announce each user's new activities. */
export async function runWorkoutPosts(env: Env): Promise<void> {
  const now = localNow(env.COACH_TZ);
  const { results: users } = await env.DB.prepare(
    "SELECT * FROM users WHERE intervals_athlete_id IS NOT NULL AND intervals_api_key IS NOT NULL",
  ).all<db.User>();

  for (const user of users) {
    try {
      // Only announce activities that start after the bot first looked, so linking doesn't dump history.
      const sinceKey = `workouts_since:${user.telegram_id}`;
      let since = await db.getState(env.DB, sinceKey);
      if (!since) {
        since = new Date(Date.now() - 3 * 3600_000).toISOString();
        await db.setState(env.DB, sinceKey, since);
      }

      const account = { athleteId: user.intervals_athlete_id!, apiKey: user.intervals_api_key! };
      const monday = addDays(now.date, -weekdayIndex(now.weekday));
      const oldest = addDays(now.date, -2) < monday ? addDays(now.date, -2) : monday;
      const activities = await fetchActivities(account, oldest, now.date);
      const fresh = activities
        .filter((a) => (a.start_date ?? `${a.start_date_local}Z`) >= since)
        .sort((a, b) => a.start_date_local.localeCompare(b.start_date_local));

      let posted = 0;
      for (const a of fresh) {
        if (posted >= MAX_PER_TICK) break;
        const claim = await env.DB.prepare("INSERT OR IGNORE INTO posted_activities (user_id, activity_id) VALUES (?, ?)")
          .bind(user.telegram_id, a.id)
          .run();
        if (!claim.meta.changes) continue; // already announced
        posted++;
        try {
          const week = daysTrained(activities, now.date, now.weekday);
          for (const g of await groupsFor(env, user.telegram_id)) {
            await sendMessage(env, g.chat_id, publicPost(user.name, a, week, g.weekly_target), g.workouts_thread_id ?? undefined);
          }
          if (user.chat_id) {
            const detail = await fetchActivityDetail(account, a.id).catch(() => a as ActivityDetail);
            const breakdown = await workoutBreakdown(env, user, workoutDetailText(detail));
            await sendMessage(env, user.chat_id, breakdown);
          }
        } catch (err) {
          // Let the next tick try again rather than silently skipping it.
          await env.DB.prepare("DELETE FROM posted_activities WHERE user_id = ? AND activity_id = ?")
            .bind(user.telegram_id, a.id)
            .run();
          throw err;
        }
      }
    } catch (err) {
      console.error("workout posts failed", user.telegram_id, err);
    }
  }
}
