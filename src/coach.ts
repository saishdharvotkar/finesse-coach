import * as db from "./db";
import type { Env } from "./env";
import type { Content, Part } from "./gemini";
import { fetchRecent } from "./intervals";
import { complete, type LlmResult } from "./llm";
import { BASE_PROMPT, MORNING_BRIEF_INSTRUCTION, RESPONSE_SCHEMA } from "./prompt";
import { CONTEXT, type Kind } from "./routes";
import { garminSummary } from "./summary";
import { addDays, localNow, weekdayIndex } from "./time";
import { findUrls, readLink, search, wantsSearch, webEnabled } from "./tools";
import { dailyCounter, getTargets } from "./food";

type CoachResponse = {
  reply: string;
  meal: db.Meal | null;
  weight_kg: number | null;
  note: string | null;
  search_query: string | null;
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
      return {
        reply: r.reply,
        meal: r.meal ?? null,
        weight_kg: r.weight_kg ?? null,
        note: r.note ?? null,
        search_query: typeof r.search_query === "string" && r.search_query.trim() ? r.search_query.trim() : null,
      };
    }
  } catch {
    // Fall through: treat the raw text as the reply.
  }
  return { reply: raw, meal: null, weight_kg: null, note: null, search_query: null };
}

const TURN_BUDGET_MS = 25_000; // Workers allow ~30 s of work after answering Telegram.

export type TurnInput = {
  text: string;
  image?: { mime: string; base64: string };
  /** Extra context already fetched for this turn, e.g. a video transcript. */
  attachments?: string[];
};

export type TurnOptions = {
  forceBackup?: boolean;
  /** Run this web search before answering (the /search command). */
  forceSearch?: string;
  /** Sends a short progress message ("Looking up …") while the turn runs. */
  notify?: (text: string) => Promise<unknown>;
  /** Absolute time (ms) the reply must be ready by; defaults to TURN_BUDGET_MS from now. */
  deadline?: number;
};

/**
 * One chat turn: runs any web tools the message needs (links, searches), builds
 * context, runs the model route, does one model-requested search if asked,
 * applies logging and stores history. Returns the reply.
 */
export async function coachTurn(env: Env, user: db.User, input: TurnInput, opts: TurnOptions = {}): Promise<string> {
  const deadline = opts.deadline ?? Date.now() + TURN_BUDGET_MS;
  const now = localNow(env.COACH_TZ);

  // 1. Tools before the model: read any links, and search if the message clearly asks for it.
  const urls = findUrls(input.text);
  const autoSearch = !input.image && urls.length === 0 && webEnabled(env) && wantsSearch(input.text);
  const query = opts.forceSearch ?? (autoSearch ? input.text.slice(0, 300) : null);
  const kind: Kind = input.image ? "photo" : urls.length || query ? "web" : "text";
  const tools: Promise<string>[] = [
    ...urls.map((u) => readLink(env, u, now.date).catch((e: Error) => `[Couldn't open ${u}: ${e.message}]`)),
    ...(query ? [search(env, query, now.date).catch((e: Error) => `[Web search failed: ${e.message}]`)] : []),
  ];

  const [system, history, ...fetched] = await Promise.all([
    buildSystemPrompt(env, user, kind),
    db.recentMessages(env.DB, user.telegram_id, CONTEXT[kind].history),
    ...tools,
  ]);

  const said = input.text || (input.image ? "(photo, no caption)" : "");
  const userText = [said, ...(input.attachments ?? []), ...fetched].join("\n\n");
  const parts: Part[] = [];
  if (input.image) parts.push({ inline_data: { mime_type: input.image.mime, data: input.image.base64 } });
  parts.push({ text: userText });

  const past = toContents(history);
  const contents: Content[] =
    past.at(-1)?.role === "user"
      ? [...past.slice(0, -1), { role: "user", parts: [...past.at(-1)!.parts, ...parts] }]
      : [...past, { role: "user", parts }];

  const ask = (c: Content[], k: Kind = kind, sys = system) =>
    complete(env, { system: sys, contents: c, responseSchema: RESPONSE_SCHEMA }, k, {
      userId: user.telegram_id,
      forceBackup: opts.forceBackup,
      budgetMs: deadline - Date.now(),
    });

  let res = parse(await ask(contents));

  // 2. The model asked for a search it wasn't given: run it once and ask again.
  if (res.search_query && !query) {
    if (webEnabled(env) && deadline - Date.now() > 9_000) {
      await opts.notify?.(`🔎 Looking up: ${res.search_query}`);
      // Second pass: slimmer "web" context so the search results fit every model's limits.
      const [found, webSystem, webHistory] = await Promise.all([
        search(env, res.search_query, now.date).catch((e: Error) => `[Web search failed: ${e.message}]`),
        buildSystemPrompt(env, user, "web"),
        db.recentMessages(env.DB, user.telegram_id, CONTEXT.web.history),
      ]);
      const webPast = toContents(webHistory);
      const turn: Content = { role: "user", parts: [...parts, { text: found }] };
      const webContents =
        webPast.at(-1)?.role === "user"
          ? [...webPast.slice(0, -1), { role: "user" as const, parts: [...webPast.at(-1)!.parts, ...turn.parts] }]
          : [...webPast, turn];
      res = parse(await ask(webContents, "web", webSystem));
    } else {
      res = { ...res, reply: `${res.reply}\n\n(I couldn't search just now. Try /search ${res.search_query})` };
    }
  }

  // Question before answer: these two must be written in order, or history reads back scrambled.
  const stored = [input.image ? "[photo]" : "", said, ...(input.attachments ?? []).map((a) => a.slice(0, 1_500))]
    .filter(Boolean)
    .join("\n");
  await db.addMessage(env.DB, user.telegram_id, "user", stored);
  await db.addMessage(env.DB, user.telegram_id, "model", res.reply.replace(BACKUP_FOOTER, ""));
  const writes: Promise<unknown>[] = [];
  // Recipes from links and searches are usually ideas, not meals: only log those if they say they ate it.
  const ateIt = /\b(i (had|ate|made|cooked)|just (had|ate)|eating|for (breakfast|lunch|dinner))\b/i.test(said);
  if (res.meal?.description && kind === "web" && !ateIt) res = { ...res, meal: null };
  if (res.meal?.description) writes.push(db.addMeal(env.DB, user.telegram_id, now.date, res.meal));
  if (res.weight_kg && res.weight_kg > 30 && res.weight_kg < 250) {
    writes.push(db.upsertWeight(env.DB, user.telegram_id, now.date, res.weight_kg));
  }
  if (res.note?.trim()) writes.push(db.addNote(env.DB, user.telegram_id, now.date, res.note.trim()));
  await Promise.all(writes);

  // When a meal was logged, add the code-calculated daily counter under the reply (above any backup label).
  if (!res.meal?.description) return res.reply;
  const [meals, targets] = await Promise.all([
    db.mealsOn(env.DB, user.telegram_id, now.date),
    getTargets(env.DB, user.telegram_id),
  ]);
  const label = res.reply.match(BACKUP_FOOTER)?.[0] ?? "";
  return `${res.reply.replace(BACKUP_FOOTER, "")}\n\n${dailyCounter(meals, targets)}${label}`;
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
