import { coachTurn, type Fixture, morningBrief, runTurn, workoutBreakdown } from "./coach";
import { complete } from "./llm";
import * as db from "./db";
import type { Env } from "./env";
import { foodDetails, getTargets } from "./food";
import { handleGroupMessage } from "./groups";
import { runWorkoutPosts } from "./workouts";
import { forget, listMemories } from "./memory";
import { summariseWeek, runWeeklySummaries } from "./weekly";
import { fetchWellness } from "./intervals";
import { transcribe } from "./tools";
import {
  downloadFile,
  downloadPhoto,
  MAX_DOWNLOAD_BYTES,
  sendMessage,
  sendTyping,
  type TgFile,
  type TgMessage,
  type TgUpdate,
} from "./telegram";
import { readiness, trainingTotals } from "./summary";
import { localNow, weekdayIndex } from "./time";

const HELP = [
  "I'm your coach. Just talk to me:",
  "- send a **photo of a meal** and I'll rate it for your cholesterol and log it",
  "- \"morning check-in\", \"what should I do today?\", \"I've got 40 min at lunch\"",
  "- tell me your weigh-in, e.g. \"70.6 this morning\"",
  "",
  "**/today**: readiness and today's plan",
  "- send a **recipe link or TikTok** and I'll read it and adjust it for your goals",
  "- send a **saved video** (e.g. a TikTok you saved) or a **voice note** and I'll listen to it",
  "**/food**: today's food log with the numbers (or just reply \"details\")",
  "**/search** <what>: search the web, e.g. /search high-fibre lentil meal prep",
  "**/memory**: what I remember about you · **/forget** 12 or **/forget all**",
  "**/week**: your week so far",
  "**/reset**: clear our chat history (your logs and memories stay)",
  "**/backup** <message>: ask the free backup model instead, to compare",
].join("\n");

function isAllowed(env: Env, telegramId: number): boolean {
  return (env.ALLOWED_TELEGRAM_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .includes(String(telegramId));
}

async function handleMessage(env: Env, msg: TgMessage): Promise<void> {
  const from = msg.from;
  if (!from) return;
  if (msg.chat.type === "group" || msg.chat.type === "supergroup") {
    return handleGroupMessage(env, msg, isAllowed(env, from.id));
  }
  if (msg.chat.type !== "private") return;
  const reply = async (text: string) => {
    const ids = await sendMessage(env, msg.chat.id, text, msg.message_thread_id);
    await recordSent(env, msg.chat.id, ids, text);
  };

  if (!isAllowed(env, from.id)) {
    await reply(`This is a private coach. Your Telegram ID is ${from.id}.`);
    return;
  }
  const user = await db.getUser(env.DB, from.id);
  if (!user) {
    await reply(`You're allowed in but not set up yet. Run the seed script with --telegram-id ${from.id}.`);
    return;
  }
  if (user.chat_id !== msg.chat.id) await db.setChatId(env.DB, user.telegram_id, msg.chat.id);

  const text = (msg.text ?? msg.caption ?? "").trim();
  const command = text.startsWith("/") ? text.split(/[\s@]/)[0]!.toLowerCase() : null;

  if (command === "/start" || command === "/help") return reply(HELP);
  // "/food", or just "details" / "numbers" / "macros": today's food log with the actual numbers.
  if (command === "/food" || /^(details|numbers|macros|totals)\W*$/i.test(text)) {
    const now = localNow(env.COACH_TZ);
    const [meals, targets] = await Promise.all([
      db.mealsOn(env.DB, user.telegram_id, now.date),
      getTargets(env.DB, user.telegram_id),
    ]);
    return reply(foodDetails(meals, targets));
  }
  if (command === "/memory") return reply(await listMemories(env.DB, user.telegram_id));
  if (command === "/forget") {
    return reply(await forget(env.DB, user.telegram_id, text.replace(/^\/forget(@\S+)?\s*/i, "").trim().toLowerCase()));
  }
  if (command === "/week") {
    await sendTyping(env, msg.chat.id, msg.message_thread_id);
    return reply(`**Your week so far** (this is what I'll remember):\n${await summariseWeek(env, user)}`);
  }
  if (command === "/reset") {
    await db.clearMessages(env.DB, user.telegram_id);
    return reply("Chat history cleared. Your food, weight and notes are still logged.");
  }

  await sendTyping(env, msg.chat.id, msg.message_thread_id);
  if (command === "/today") return reply((await morningBrief(env, user)).text);

  // "/backup <message>" (or a photo captioned "/backup ...") forces the free fallback model, to compare quality.
  const forceBackup = command === "/backup";
  const forceSearch = command === "/search" ? text.replace(/^\/search(@\S+)?\s*/i, "").trim() : undefined;
  const body = forceBackup ? text.replace(/^\/backup(@\S+)?\s*/i, "") : text;
  const notify = (t: string) => reply(t);
  if (command === "/search" && !forceSearch) return reply("Usage: /search high-fibre lentil meal prep");

  // Videos and voice notes: transcribe what's said, then coach on it.
  const media: (TgFile & { duration?: number }) | undefined =
    msg.video ?? msg.video_note ?? msg.voice ?? msg.audio ?? (msg.document?.mime_type?.startsWith("video/") ? msg.document : undefined);
  if (media) {
    const deadline = Date.now() + 26_000; // download + transcription + reply share the Worker's time limit
    if ((media.file_size ?? 0) > MAX_DOWNLOAD_BYTES) {
      return reply("That file is over Telegram's 20 MB limit for bots. Send a shorter clip, or a screenshot of the recipe.");
    }
    const isVoice = Boolean(msg.voice || msg.audio);
    const { bytes, path } = await downloadFile(env, media.file_id);
    const transcript = await transcribe(env, bytes, path.split("/").pop() || (isVoice ? "voice.ogg" : "video.mp4")).catch(
      (e: Error) => `(couldn't transcribe: ${e.message})`,
    );
    if (isVoice) {
      return reply(await coachTurn(env, user, { text: `[Voice note] ${transcript}` }, { notify, deadline }));
    }
    const heard = transcript || "(no speech detected: the recipe may only be shown on screen)";
    return reply(
      await coachTurn(
        env,
        user,
        { text: body || "(video, no caption)", attachments: [`[Video transcript]\n${heard.slice(0, 5_000)}`] },
        { notify, deadline },
      ),
    );
  }

  if (msg.photo?.length) {
    const image = await downloadPhoto(env, msg.photo);
    return reply(await coachTurn(env, user, { text: body, image }, { forceBackup, notify }));
  }
  if (forceSearch) return reply(await coachTurn(env, user, { text: forceSearch }, { forceSearch, notify }));
  if (body) return reply(await coachTurn(env, user, { text: body }, { forceBackup, notify }));
  if (forceBackup) return reply("Usage: /backup how was my run?");
  return reply("I can read text, photos, links, videos and voice notes.");
}

async function recordSent(env: Env, chatId: number, ids: number[], text: string): Promise<void> {
  await env.DB.batch(
    ids.map((id) =>
      env.DB.prepare("INSERT OR IGNORE INTO bot_messages (chat_id, message_id, content) VALUES (?, ?, ?)").bind(
        chatId,
        id,
        text.slice(0, 4_000),
      ),
    ),
  ).catch(() => undefined);
}

/** 👍 / 👎 (or any emoji) on a coach reply: store it with the reply text, for benchmarks and tuning. */
async function handleReaction(env: Env, r: NonNullable<TgUpdate["message_reaction"]>): Promise<void> {
  const emoji = r.new_reaction.map((x) => x.emoji ?? x.type).join("");
  if (!emoji) return; // reaction removed
  const sent = await env.DB.prepare("SELECT content FROM bot_messages WHERE chat_id = ? AND message_id = ?")
    .bind(r.chat.id, r.message_id)
    .first<{ content: string }>();
  await env.DB.prepare("INSERT INTO feedback (chat_id, message_id, user_id, emoji, content) VALUES (?, ?, ?, ?, ?)")
    .bind(r.chat.id, r.message_id, r.user?.id ?? null, emoji, sent?.content ?? null)
    .run();
}

async function handleUpdate(env: Env, update: TgUpdate): Promise<void> {
  if (update.message_reaction) {
    if (await db.claimUpdate(env.DB, update.update_id)) await handleReaction(env, update.message_reaction);
    return;
  }
  if (!update.message) return;
  if (!(await db.claimUpdate(env.DB, update.update_id))) return;
  try {
    await handleMessage(env, update.message);
  } catch (err) {
    console.error("update failed", err);
    await sendMessage(
      env,
      update.message.chat.id,
      "⚠️ I couldn't answer that just now (the AI is probably overloaded). Try again in a minute.",
      update.message.message_thread_id,
    ).catch(() => undefined);
  }
}

const BRIEF_FIRST_HOUR = 5; // start polling for last night's sleep
const BRIEF_FALLBACK_HOUR = 11; // send anyway (without sleep data) from here

/**
 * Runs every 15 minutes. From 05:00 local time it polls Intervals.icu for last
 * night's sleep and sends each user one morning check-in as soon as it has
 * synced. If sleep still hasn't arrived by 11:00, it sends one anyway.
 */
async function runMorningBriefs(env: Env): Promise<void> {
  const now = localNow(env.COACH_TZ);
  if (now.hour < BRIEF_FIRST_HOUR || now.hour > BRIEF_FALLBACK_HOUR) return;
  for (const user of await db.usersWithMorningBrief(env.DB)) {
    const key = `brief:${user.telegram_id}:${now.date}`;
    if (await db.getState(env.DB, key)) continue;
    try {
      if (now.hour < BRIEF_FALLBACK_HOUR && user.intervals_athlete_id && user.intervals_api_key) {
        const wellness = await fetchWellness(
          { athleteId: user.intervals_athlete_id, apiKey: user.intervals_api_key },
          now.date,
          now.date,
        );
        if (!wellness.find((w) => w.id === now.date)?.sleepSecs) continue; // Not synced yet; next tick.
      }
      const brief = (await morningBrief(env, user)).text;
      await recordSent(env, user.chat_id!, await sendMessage(env, user.chat_id!, brief), brief);
      await db.setState(env.DB, key, new Date().toISOString());
    } catch (err) {
      console.error("morning brief failed", user.telegram_id, err);
    }
  }
}

type EvalRequest = {
  mode?: "turn" | "brief" | "workout";
  text?: string;
  image?: { mime: string; base64: string };
  fixture?: Fixture;
  /** One model step, e.g. "gemini" or "groq:openai/gpt-oss-120b". Omit to use the normal route. */
  only?: string;
};
type JudgeRequest = { system: string; prompt: string; schema: object; only?: string };

/** Benchmark: answers one scenario with fixed data, writing nothing and messaging nobody. */
async function runEval(env: Env, body: EvalRequest) {
  const ownerId = Number((env.ALLOWED_TELEGRAM_IDS ?? "").split(",")[0]);
  const user = await db.getUser(env.DB, ownerId);
  if (!user) throw new Error("owner not set up");
  const started = Date.now();
  const f = body.fixture;
  const facts = f?.date
    ? [
        ...readiness(f.wellness ?? [], f.date).lines,
        ...trainingTotals(f.activities ?? [], f.date, weekdayIndex(f.weekday ?? "Monday")),
        `Food logged today before this message: ${(f.meals ?? []).map((m) => `${m.description} (${m.verdict}, sat fat ${m.sat_fat_g} g)`).join("; ") || "none"}.`,
        `Weigh-ins on record: ${(f.weights ?? []).map((w) => `${w.local_date} ${w.kg} kg`).join(", ") || "none"}.`,
      ].join("\n")
    : "";
  if (body.mode === "workout") {
    const text = await workoutBreakdown(env, user, body.text ?? "", { dryRun: true, fixture: body.fixture, only: body.only });
    return { reply: text, kind: "workout", facts, ms: Date.now() - started };
  }
  if (body.mode === "brief") {
    const b = await morningBrief(env, user, { dryRun: true, fixture: body.fixture, only: body.only });
    return { reply: b.text, provider: b.provider, kind: "brief", facts, ms: Date.now() - started };
  }
  const t = await runTurn(
    env,
    user,
    { text: body.text ?? "", image: body.image },
    { dryRun: true, fixture: body.fixture ?? {}, only: body.only },
  );
  const { reply: raw, ...logged } = t.res;
  return { reply: t.text, raw_reply: raw, ...logged, provider: t.provider, kind: t.kind, facts, ms: Date.now() - started };
}

/** Benchmark grader: one model call with the judge's prompt and schema. */
async function runJudge(env: Env, body: JudgeRequest) {
  const r = await complete(
    env,
    { system: body.system, contents: [{ role: "user", parts: [{ text: body.prompt }] }], responseSchema: body.schema },
    "text",
    { only: body.only },
  );
  return { text: r.text, provider: r.provider };
}

export default {
  async fetch(req, env, ctx): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/health") return new Response("ok");
    if (["/eval", "/judge", "/notify"].includes(url.pathname) && req.method === "POST") {
      if (req.headers.get("X-Eval-Secret") !== env.TELEGRAM_WEBHOOK_SECRET) return new Response("forbidden", { status: 403 });
      try {
        const body = (await req.json()) as EvalRequest & JudgeRequest & { text?: string };
        if (url.pathname === "/notify") {
          const owner = await db.getUser(env.DB, Number((env.ALLOWED_TELEGRAM_IDS ?? "").split(",")[0]));
          if (!owner?.chat_id) throw new Error("owner has no chat yet");
          await sendMessage(env, owner.chat_id, body.text ?? "");
          return Response.json({ ok: true });
        }
        return Response.json(url.pathname === "/eval" ? await runEval(env, body) : await runJudge(env, body));
      } catch (err) {
        return Response.json({ error: (err as Error).message }, { status: 500 });
      }
    }
    if (url.pathname === "/telegram" && req.method === "POST") {
      if (req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.TELEGRAM_WEBHOOK_SECRET) {
        return new Response("forbidden", { status: 403 });
      }
      const update = (await req.json()) as TgUpdate;
      // Answer Telegram immediately; do the slow work (Intervals + Gemini) after responding.
      ctx.waitUntil(handleUpdate(env, update));
      return new Response("ok");
    }
    return new Response("not found", { status: 404 });
  },

  async scheduled(_event, env, ctx): Promise<void> {
    ctx.waitUntil(Promise.allSettled([runMorningBriefs(env), runWorkoutPosts(env), runWeeklySummaries(env)]));
  },
} satisfies ExportedHandler<Env>;
