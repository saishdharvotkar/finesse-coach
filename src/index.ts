import { coachTurn, morningBrief } from "./coach";
import * as db from "./db";
import type { Env } from "./env";
import { fetchRecent } from "./intervals";
import { createTopic, downloadPhoto, sendMessage, sendTyping, type TgMessage, type TgUpdate } from "./telegram";
import { localNow } from "./time";

/** Private topics the bot creates in a user's DM (threaded mode). Keys are stable; names are what users see. */
const TOPICS = [
  { key: "coach", name: "💬 Coach", intro: "Ask me anything here: training, recovery, what to do today." },
  { key: "food", name: "🥗 Food Log", intro: "Send meal photos or descriptions here and I'll rate and log them." },
  { key: "checkins", name: "☀️ Check-ins", intro: "Your morning check-in lands here every day after your sleep syncs." },
  { key: "plan", name: "📋 My Plan", intro: "Ask about your plan, or tell me what to change." },
] as const;
type TopicIds = Partial<Record<(typeof TOPICS)[number]["key"], number>>;

const topicsKey = (userId: number) => `topics:${userId}`;
async function getTopics(env: Env, userId: number): Promise<TopicIds> {
  const raw = await db.getState(env.DB, topicsKey(userId));
  return raw ? (JSON.parse(raw) as TopicIds) : {};
}

async function setupTopics(env: Env, user: db.User, chatId: number): Promise<string> {
  const existing = await getTopics(env, user.telegram_id);
  const created: string[] = [];
  for (const t of TOPICS) {
    if (existing[t.key]) continue;
    const topic = await createTopic(env, chatId, t.name);
    existing[t.key] = topic.message_thread_id;
    await sendMessage(env, chatId, t.intro, topic.message_thread_id);
    created.push(t.name);
  }
  await db.setState(env.DB, topicsKey(user.telegram_id), JSON.stringify(existing));
  return created.length ? `Created: ${created.join(", ")}.` : "Your topics are already set up.";
}

const HELP = [
  "I'm your coach. Just talk to me:",
  "- send a **photo of a meal** and I'll rate it for your cholesterol and log it",
  "- \"morning check-in\", \"what should I do today?\", \"I've got 40 min at lunch\"",
  "- tell me your weigh-in, e.g. \"70.6 this morning\"",
  "",
  "**/today**: readiness and today's plan",
  "**/reset**: clear our chat history (your logs stay)",
  "**/topics**: set up your private topics (Coach, Food Log, Check-ins, My Plan)",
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
  if (!from || msg.chat.type !== "private") return; // Groups come later.
  const reply = (text: string) => sendMessage(env, msg.chat.id, text, msg.message_thread_id);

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
  if (command === "/reset") {
    await db.clearMessages(env.DB, user.telegram_id);
    return reply("Chat history cleared. Your food, weight and notes are still logged.");
  }

  if (command === "/topics") {
    try {
      return reply(await setupTopics(env, user, msg.chat.id));
    } catch (err) {
      console.error("topics failed", err);
      return reply(
        "I couldn't create topics. Threaded mode probably isn't on yet: @BotFather → /mybots → pick the bot → Bot Settings → turn on Threaded Mode / Topics, then send /topics again.",
      );
    }
  }

  await sendTyping(env, msg.chat.id, msg.message_thread_id);
  if (command === "/today") return reply(await morningBrief(env, user));

  const topicIds = await getTopics(env, user.telegram_id);
  const topic = TOPICS.find((t) => topicIds[t.key] === msg.message_thread_id)?.name;

  // "/backup <message>" (or a photo captioned "/backup ...") forces the free fallback model, to compare quality.
  const forceBackup = command === "/backup";
  const body = forceBackup ? text.replace(/^\/backup(@\S+)?\s*/i, "") : text;

  if (msg.photo?.length) {
    const image = await downloadPhoto(env, msg.photo);
    return reply(await coachTurn(env, user, { text: body, image, topic }, { forceBackup }));
  }
  if (body) return reply(await coachTurn(env, user, { text: body, topic }, { forceBackup }));
  if (forceBackup) return reply("Usage: /backup how was my run?");
  return reply("I can read text and photos for now.");
}

async function handleUpdate(env: Env, update: TgUpdate): Promise<void> {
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

/**
 * Runs hourly. Between 07:00 and 10:59 local time, sends each user one morning
 * brief, waiting (up to 10:00) until last night's sleep and HRV have synced.
 */
async function runMorningBriefs(env: Env): Promise<void> {
  const now = localNow(env.COACH_TZ);
  if (now.hour < 7 || now.hour > 10) return;
  for (const user of await db.usersWithMorningBrief(env.DB)) {
    const key = `brief:${user.telegram_id}:${now.date}`;
    if (await db.getState(env.DB, key)) continue;
    try {
      if (now.hour < 10 && user.intervals_athlete_id && user.intervals_api_key) {
        const { wellness } = await fetchRecent(
          { athleteId: user.intervals_athlete_id, apiKey: user.intervals_api_key },
          now.date,
          now.date,
        );
        const today = wellness.find((w) => w.id === now.date);
        if (!today?.hrv && !today?.sleepSecs) continue; // Watch hasn't synced yet; try next hour.
      }
      const topics = await getTopics(env, user.telegram_id);
      await sendMessage(env, user.chat_id!, await morningBrief(env, user), topics.checkins);
      await db.setState(env.DB, key, new Date().toISOString());
    } catch (err) {
      console.error("morning brief failed", user.telegram_id, err);
    }
  }
}

export default {
  async fetch(req, env, ctx): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/health") return new Response("ok");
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
    ctx.waitUntil(runMorningBriefs(env));
  },
} satisfies ExportedHandler<Env>;
