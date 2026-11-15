import * as db from "./db";
import type { Env } from "./env";
import type { Content, Part } from "./gemini";
import { fetchRecent } from "./intervals";
import { complete, type LlmResult } from "./llm";
import { BASE_PROMPT, MORNING_BRIEF_INSTRUCTION, RESPONSE_SCHEMA } from "./prompt";
import { CONTEXT, type Kind } from "./routes";
import { garminSummary } from "./summary";
import { addDays, localNow, weekdayIndex } from "./time";

type CoachResponse = {
  reply: string;
  meal: db.Meal | null;
  weight_kg: number | null;
  note: string | null;
};

const total = (meals: db.Meal[], key: "kcal" | "sat_fat_g" | "fibre_g" | "protein_g") =>
  Math.round(meals.reduce((s, m) => s + (m[key] ?? 0), 0));

async function buildSystemPrompt(env: Env, user: db.User, kind: Kind): Promise<string> {
  const now = localNow(env.COACH_TZ);
  const ctx = CONTEXT[kind];
  const [docs, meals, weights, notes, garmin] = await Promise.all([
    db.getDocuments(env.DB, user.telegram_id),
    db.mealsOn(env.DB, user.telegram_id, now.date),
    db.recentWeights(env.DB, user.telegram_id, 7),
    db.recentNotes(env.DB, user.telegram_id, addDays(now.date, -30)),
    user.intervals_athlete_id && user.intervals_api_key
      ? fetchRecent(
          { athleteId: user.intervals_athlete_id, apiKey: user.intervals_api_key },
          addDays(now.date, -21),
          now.date,
        )
          .then(({ wellness, activities }) =>
            garminSummary(wellness, activities, {
              today: now.date,
              weekdayIndex: weekdayIndex(now.weekday),
              wellnessDays: ctx.wellnessDays,
              activityDays: ctx.activityDays,
            }),
          )
          .catch((err: Error) => `Garmin data unavailable right now (${err.message}).`)
      : Promise.resolve("No Intervals.icu account linked."),
  ]);

  const mealLines = meals.length
    ? meals.map(
        (m) =>
          `- ${m.description}: ~${m.kcal} kcal, sat fat ${m.sat_fat_g} g, fibre ${m.fibre_g} g, protein ${m.protein_g} g (${m.verdict})`,
      )
    : ["- nothing logged yet"];
  const section = (title: string, body: string | undefined) => (body ? `\n\n# ${title}\n${body.trim()}` : "");

  return [
    BASE_PROMPT,
    section("Personal coach rules", docs.coach_rules),
    section("Profile", docs.profile),
    section("Lab results", docs.labs),
    section("Plan", docs.plan),
    section("Right now", `${now.weekday} ${now.date}, ${now.time} (${env.COACH_TZ}). Name: ${user.name}.`),
    section("Garmin data (Intervals.icu)", garmin),
    section(
      "Food logged today (totals calculated by code)",
      `${mealLines.join("\n")}\nTotals: ~${total(meals, "kcal")} kcal, sat fat ${total(meals, "sat_fat_g")} g, fibre ${total(meals, "fibre_g")} g, protein ${total(meals, "protein_g")} g.`,
    ),
    section(
      "Recent weigh-ins (kg)",
      weights.length ? weights.map((w) => `- ${w.local_date}: ${w.kg}`).join("\n") : "- none",
    ),
    section(
      "Notes from recent chats",
      notes.length ? notes.map((x) => `- ${x.local_date}: ${x.note}`).join("\n") : "- none",
    ),
  ].join("");
}

const BACKUP_FOOTER = /\n\n\(backup: [^)]+\)$/;

/** Starts history on a user turn and merges back-to-back turns from the same side, which some APIs reject. */
export function toContents(history: db.ChatMessage[]): Content[] {
  const out: Content[] = [];
  for (const m of history) {
    if (out.length === 0 && m.role !== "user") continue;
    const last = out[out.length - 1];
    if (last && last.role === m.role) {
      last.parts.push({ text: m.content });
    } else {
      out.push({ role: m.role, parts: [{ text: m.content }] });
    }
  }
  return out;
}

function parse(result: LlmResult): CoachResponse {
  const res = parseJson(result.text);
  return result.label ? { ...res, reply: `${res.reply}\n\n(backup: ${result.label})` } : res;
}

function parseJson(raw: string): CoachResponse {
  try {
    const r = JSON.parse(raw) as Partial<CoachResponse>;
    if (typeof r.reply === "string" && r.reply.trim()) {
      return { reply: r.reply, meal: r.meal ?? null, weight_kg: r.weight_kg ?? null, note: r.note ?? null };
    }
  } catch {
    // Fall through: treat the raw text as the reply.
  }
  return { reply: raw, meal: null, weight_kg: null, note: null };
}

/** One chat turn: builds context, runs the model route, applies any logging, stores history. Returns the reply. */
export async function coachTurn(
  env: Env,
  user: db.User,
  input: { text: string; image?: { mime: string; base64: string } },
  opts: { forceBackup?: boolean } = {},
): Promise<string> {
  const now = localNow(env.COACH_TZ);
  const kind: Kind = input.image ? "photo" : "text";
  const [system, history] = await Promise.all([
    buildSystemPrompt(env, user, kind),
    db.recentMessages(env.DB, user.telegram_id, CONTEXT[kind].history),
  ]);

  const parts: Part[] = [];
  if (input.image) parts.push({ inline_data: { mime_type: input.image.mime, data: input.image.base64 } });
  parts.push({ text: input.text || (input.image ? "(photo, no caption)" : "") });

  const past = toContents(history);
  const contents: Content[] =
    past.at(-1)?.role === "user"
      ? [...past.slice(0, -1), { role: "user", parts: [...past.at(-1)!.parts, ...parts] }]
      : [...past, { role: "user", parts }];

  const res = parse(
    await complete(env, { system, contents, responseSchema: RESPONSE_SCHEMA }, kind, {
      userId: user.telegram_id,
      forceBackup: opts.forceBackup,
    }),
  );

  // Question before answer: these two must be written in order, or history reads back scrambled.
  await db.addMessage(env.DB, user.telegram_id, "user", input.image ? `[photo] ${input.text}`.trim() : input.text);
  await db.addMessage(env.DB, user.telegram_id, "model", res.reply.replace(BACKUP_FOOTER, ""));
  const writes: Promise<unknown>[] = [];
  if (res.meal?.description) writes.push(db.addMeal(env.DB, user.telegram_id, now.date, res.meal));
  if (res.weight_kg && res.weight_kg > 30 && res.weight_kg < 250) {
    writes.push(db.upsertWeight(env.DB, user.telegram_id, now.date, res.weight_kg));
  }
  if (res.note?.trim()) writes.push(db.addNote(env.DB, user.telegram_id, now.date, res.note.trim()));
  await Promise.all(writes);

  return res.reply;
}

/** The unprompted morning check-in (also available on demand via /today). */
export async function morningBrief(env: Env, user: db.User): Promise<string> {
  const system = await buildSystemPrompt(env, user, "brief");
  const reply = parse(
    await complete(
      env,
      {
        system,
        contents: [{ role: "user", parts: [{ text: MORNING_BRIEF_INSTRUCTION }] }],
        responseSchema: RESPONSE_SCHEMA,
      },
      "brief",
      { userId: user.telegram_id },
    ),
  ).reply;
  await db.addMessage(env.DB, user.telegram_id, "model", reply.replace(BACKUP_FOOTER, ""));
  return reply;
}
