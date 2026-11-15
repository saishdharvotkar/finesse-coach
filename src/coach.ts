import * as db from "./db";
import type { Env } from "./env";
import type { Content, Part } from "./gemini";
import { type Activity, fetchRecent, type Wellness } from "./intervals";
import { complete, type LlmResult } from "./llm";
import { BASE_PROMPT, MORNING_BRIEF_INSTRUCTION, RESPONSE_SCHEMA, WORKOUT_BREAKDOWN_INSTRUCTION } from "./prompt";
import { CONTEXT, type Kind } from "./routes";
import { garminSummary } from "./summary";
import { addDays, localNow, weekdayIndex } from "./time";
import { WEEKLY_SUMMARY_INSTRUCTION } from "./prompt";
import { findUrls, readLink, search, wantsSearch, webEnabled } from "./tools";
import { dailyCounter, getTargets } from "./food";
import { activeMemories, applyMemoryOps, formatMemories, type Memory, type MemoryOp, recentSummaries } from "./memory";

type CoachResponse = {
  reply: string;
  meal: db.Meal | null;
  weight_kg: number | null;
  memory: MemoryOp[];
  search_query: string | null;
};

/**
 * Fixed, made-up context for benchmark runs: replaces the live clock, Garmin data,
 * food log, weigh-ins, notes, chat history and web results, so results are repeatable.
 */
export type Fixture = {
  date?: string;
  time?: string;
  weekday?: string;
  wellness?: Wellness[];
  activities?: Activity[];
  meals?: db.Meal[];
  weights?: { local_date: string; kg: number }[];
  notes?: { local_date: string; note: string }[];
  history?: db.ChatMessage[];
  /** Stands in for search results or a linked page. */
  web?: string;
  memories?: Memory[];
  summaries?: { week_start: string; content: string }[];
};

function nowFor(env: Env, fixture?: Fixture) {
  const live = localNow(env.COACH_TZ);
  return fixture?.date
    ? { ...live, date: fixture.date, time: fixture.time ?? "08:00", weekday: fixture.weekday ?? live.weekday }
    : live;
}

const total = (meals: db.Meal[], key: "kcal" | "sat_fat_g" | "fibre_g" | "protein_g") =>
  Math.round(meals.reduce((s, m) => s + (m[key] ?? 0), 0));

async function buildSystemPrompt(env: Env, user: db.User, kind: Kind, fixture?: Fixture): Promise<string> {
  const now = nowFor(env, fixture);
  const ctx = CONTEXT[kind];
  const summarise = (wellness: Wellness[], activities: Activity[]) =>
    garminSummary(wellness, activities, {
      today: now.date,
      weekdayIndex: weekdayIndex(now.weekday),
      wellnessDays: ctx.wellnessDays,
      activityDays: ctx.activityDays,
    });
  const wantsWeeks = kind === "text" || kind === "brief" || kind === "workout";
  const [docs, meals, weights, memories, weeks, garmin] = await Promise.all([
    db.getDocuments(env.DB, user.telegram_id),
    fixture ? fixture.meals ?? [] : db.mealsOn(env.DB, user.telegram_id, now.date),
    fixture ? fixture.weights ?? [] : db.recentWeights(env.DB, user.telegram_id, 7),
    fixture ? fixture.memories ?? [] : activeMemories(env.DB, user.telegram_id),
    !wantsWeeks ? [] : fixture ? fixture.summaries ?? [] : recentSummaries(env.DB, user.telegram_id),
    fixture
      ? Promise.resolve(summarise(fixture.wellness ?? [], fixture.activities ?? []))
      : user.intervals_athlete_id && user.intervals_api_key
        ? fetchRecent(
            { athleteId: user.intervals_athlete_id, apiKey: user.intervals_api_key },
            addDays(now.date, -21),
            now.date,
          )
            .then(({ wellness, activities }) => summarise(wellness, activities))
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
    // Body scans matter for goal and training questions, not for rating a single meal; skip them where tokens are tight.
    kind === "photo" || kind === "web" ? "" : section("Body composition scans", docs.body),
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
    section("What you remember about them (long-term memory)", formatMemories(memories)),
    weeks.length
      ? section("Recent weeks (your own summaries, newest first)", weeks.map((w) => `Week of ${w.week_start}: ${w.content}`).join("\n"))
      : "",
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
      const legacyNote = (r as { note?: unknown }).note;
      const memory = Array.isArray(r.memory)
        ? r.memory.filter((m): m is MemoryOp => Boolean(m) && typeof m === "object" && "action" in m)
        : typeof legacyNote === "string" && legacyNote.trim()
          ? [{ action: "add" as const, kind: "other", content: legacyNote }]
          : [];
      return {
        reply: r.reply,
        meal: r.meal ?? null,
        weight_kg: r.weight_kg ?? null,
        memory,
        search_query: typeof r.search_query === "string" && r.search_query.trim() ? r.search_query.trim() : null,
      };
    }
  } catch {
    // Fall through: treat the raw text as the reply.
  }
  return { reply: raw, meal: null, weight_kg: null, memory: [], search_query: null };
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
  /** Benchmark mode: write nothing (no history, meals, weights, notes) and use the fixture. */
  dryRun?: boolean;
  fixture?: Fixture;
  /** Benchmark mode: use only this model step, e.g. "gemini" or "groq:openai/gpt-oss-120b". */
  only?: string;
};

export type TurnResult = {
  /** What gets sent to the user, including the daily counter and any backup label. */
  text: string;
  res: CoachResponse;
  kind: Kind;
  provider: string;
};

/**
 * One chat turn: runs any web tools the message needs (links, searches), builds
 * context, runs the model route, does one model-requested search if asked,
 * applies logging and stores history. Returns the reply.
 */
export async function coachTurn(env: Env, user: db.User, input: TurnInput, opts: TurnOptions = {}): Promise<string> {
  return (await runTurn(env, user, input, opts)).text;
}

export async function runTurn(env: Env, user: db.User, input: TurnInput, opts: TurnOptions = {}): Promise<TurnResult> {
  const deadline = opts.deadline ?? Date.now() + TURN_BUDGET_MS;
  const fixture = opts.fixture;
  const now = nowFor(env, fixture);
  const live = !opts.dryRun;

  // 1. Tools before the model: read any links, and search if the message clearly asks for it.
  const urls = findUrls(input.text);
  const autoSearch = !input.image && urls.length === 0 && webEnabled(env) && wantsSearch(input.text);
  const query = opts.forceSearch ?? (autoSearch ? input.text.slice(0, 300) : null);
  const kind: Kind = input.image ? "photo" : urls.length || query || fixture?.web ? "web" : "text";
  // Benchmarks never spend search credits: the fixture's "web" text stands in for tool results.
  const tools: Promise<string>[] = !live
    ? fixture?.web
      ? [Promise.resolve(fixture.web)]
      : []
    : [
        ...urls.map((u) => readLink(env, u, now.date).catch((e: Error) => `[Couldn't open ${u}: ${e.message}]`)),
        ...(query ? [search(env, query, now.date).catch((e: Error) => `[Web search failed: ${e.message}]`)] : []),
      ];
  const historyFor = (limit: number) =>
    fixture ? Promise.resolve((fixture.history ?? []).slice(-limit)) : db.recentMessages(env.DB, user.telegram_id, limit);

  const [system, history, ...fetched] = await Promise.all([
    buildSystemPrompt(env, user, kind, fixture),
    historyFor(CONTEXT[kind].history),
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

  let provider = "";
  const ask = async (c: Content[], k: Kind = kind, sys = system) => {
    const result = await complete(env, { system: sys, contents: c, responseSchema: RESPONSE_SCHEMA }, k, {
      userId: live ? user.telegram_id : undefined,
      forceBackup: opts.forceBackup,
      budgetMs: deadline - Date.now(),
      only: opts.only,
    });
    provider = result.provider;
    return result;
  };

  let res = parse(await ask(contents));

  // 2. The model asked for a search it wasn't given: run it once and ask again.
  if (res.search_query && !query && live) {
    if (webEnabled(env) && deadline - Date.now() > 9_000) {
      await opts.notify?.(`🔎 Looking up: ${res.search_query}`);
      // Second pass: slimmer "web" context so the search results fit every model's limits.
      const [found, webSystem, webHistory] = await Promise.all([
        search(env, res.search_query, now.date).catch((e: Error) => `[Web search failed: ${e.message}]`),
        buildSystemPrompt(env, user, "web"),
        historyFor(CONTEXT.web.history),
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

  // Recipes from links and searches are usually ideas, not meals: only log those if they say they ate it.
  const ateIt = /\b(i (had|ate|made|cooked)|just (had|ate)|eating|for (breakfast|lunch|dinner))\b/i.test(said);
  if (res.meal?.description && kind === "web" && !ateIt) res = { ...res, meal: null };
  // "Should I get X or Y?" is a question, not a meal.
  const hypothetical =
    /\?\s*$/.test(said.trim()) && /\b(should i|can i|could i|is it ok|which|or the|vs\.?|better)\b/i.test(said);
  if (res.meal && hypothetical && !ateIt) res = { ...res, meal: null };
  // They asked for the numbers: make sure they get them, calculated from what was logged.
  const wantsNumbers = /\b(numbers|macros|calories|kcal|how much|details|nutrition)\b/i.test(said);
  if (res.meal && wantsNumbers && !/\d+\s?(g|kcal)\b/i.test(res.reply)) {
    const m = res.meal;
    const line = `Estimates: ~${Math.round(m.kcal ?? 0)} kcal · sat fat ${Math.round(m.sat_fat_g ?? 0)} g · fibre ${Math.round(m.fibre_g ?? 0)} g · protein ${Math.round(m.protein_g ?? 0)} g`;
    const label = res.reply.match(BACKUP_FOOTER)?.[0] ?? "";
    res = { ...res, reply: `${res.reply.replace(BACKUP_FOOTER, "")}\n${line}${label}` };
  }
  if (res.weight_kg != null && !(res.weight_kg > 30 && res.weight_kg < 250)) res = { ...res, weight_kg: null };
  // Food replies use the traffic lights; models sometimes reach for the training emoji instead.
  if (res.meal) res = { ...res, reply: res.reply.replace(/^\s*(🛑|✅|⚠️)/u, (e) => ({ "🛑": "🔴", "✅": "🟢", "⚠️": "🟡" })[e.trim()] ?? e) };

  if (live) {
    // Question before answer: these two must be written in order, or history reads back scrambled.
    const stored = [input.image ? "[photo]" : "", said, ...(input.attachments ?? []).map((a) => a.slice(0, 1_500))]
      .filter(Boolean)
      .join("\n");
    await db.addMessage(env.DB, user.telegram_id, "user", stored);
    await db.addMessage(env.DB, user.telegram_id, "model", res.reply.replace(BACKUP_FOOTER, ""));
    const writes: Promise<unknown>[] = [];
    if (res.meal?.description) writes.push(db.addMeal(env.DB, user.telegram_id, now.date, res.meal));
    if (res.weight_kg) writes.push(db.upsertWeight(env.DB, user.telegram_id, now.date, res.weight_kg));
    if (res.memory.length) writes.push(applyMemoryOps(env.DB, user.telegram_id, res.memory));
    await Promise.all(writes);
  }

  // When a meal was logged, add the code-calculated daily counter under the reply (above any backup label).
  if (!res.meal?.description) return { text: res.reply, res, kind, provider };
  const [meals, targets] = await Promise.all([
    live ? db.mealsOn(env.DB, user.telegram_id, now.date) : Promise.resolve([...(fixture?.meals ?? []), res.meal]),
    getTargets(env.DB, user.telegram_id),
  ]);
  const label = res.reply.match(BACKUP_FOOTER)?.[0] ?? "";
  return {
    text: `${res.reply.replace(BACKUP_FOOTER, "")}\n\n${dailyCounter(meals, targets)}${label}`,
    res,
    kind,
    provider,
  };
}

/** The unprompted morning check-in (also available on demand via /today). */
export async function morningBrief(
  env: Env,
  user: db.User,
  opts: { dryRun?: boolean; fixture?: Fixture; only?: string } = {},
): Promise<{ text: string; provider: string }> {
  const system = await buildSystemPrompt(env, user, "brief", opts.fixture);
  const result = await complete(
    env,
    {
      system,
      contents: [{ role: "user", parts: [{ text: MORNING_BRIEF_INSTRUCTION }] }],
      responseSchema: RESPONSE_SCHEMA,
    },
    "brief",
    { userId: opts.dryRun ? undefined : user.telegram_id, only: opts.only },
  );
  const reply = parse(result).reply;
  if (!opts.dryRun) await db.addMessage(env.DB, user.telegram_id, "model", reply.replace(BACKUP_FOOTER, ""));
  return { text: reply, provider: result.provider };
}

/** Private, in-depth breakdown of a workout that just synced (sent after the public group post). */
export async function workoutBreakdown(
  env: Env,
  user: db.User,
  detail: string,
  opts: { dryRun?: boolean; fixture?: Fixture; only?: string } = {},
): Promise<string> {
  const system = await buildSystemPrompt(env, user, "workout", opts.fixture);
  const result = await complete(
    env,
    {
      system,
      contents: [{ role: "user", parts: [{ text: `${WORKOUT_BREAKDOWN_INSTRUCTION}\n\n${detail}` }] }],
      responseSchema: RESPONSE_SCHEMA,
    },
    "workout",
    { userId: opts.dryRun ? undefined : user.telegram_id, only: opts.only },
  );
  const reply = parse(result).reply;
  if (!opts.dryRun) {
    // Keep it in history so "why was that run too hard?" has context.
    await db.addMessage(env.DB, user.telegram_id, "user", detail.split("\n")[0] ?? "[New workout]");
    await db.addMessage(env.DB, user.telegram_id, "model", reply.replace(BACKUP_FOOTER, ""));
  }
  return reply;
}

/** Sunday-evening summary of the week, stored as long-term memory (not sent). */
export async function weeklySummary(env: Env, user: db.User, stats: string): Promise<string> {
  const system = await buildSystemPrompt(env, user, "brief");
  const result = await complete(
    env,
    {
      system,
      contents: [{ role: "user", parts: [{ text: `${WEEKLY_SUMMARY_INSTRUCTION}\n\n${stats}` }] }],
      responseSchema: RESPONSE_SCHEMA,
    },
    "brief",
    { userId: user.telegram_id },
  );
  return parse(result).reply.replace(BACKUP_FOOTER, "");
}
