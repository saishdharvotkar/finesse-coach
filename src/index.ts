import { coachTurn, morningBrief } from "./coach";
import * as db from "./db";
import type { Env } from "./env";
import { handleGroupMessage } from "./groups";
import { fetchRecent } from "./intervals";
import { downloadPhoto, sendMessage, sendTyping, type TgMessage, type TgUpdate } from "./telegram";
import { localNow } from "./time";

const HELP = [
  "I'm your coach. Just talk to me:",
  "- send a **photo of a meal** and I'll rate it for your cholesterol and log it",
  "- \"morning check-in\", \"what should I do today?\", \"I've got 40 min at lunch\"",
  "- tell me your weigh-in, e.g. \"70.6 this morning\"",
  "",
  "**/today**: readiness and today's plan",
  "**/reset**: clear our chat history (your logs stay)",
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

  await sendTyping(env, msg.chat.id, msg.message_thread_id);
  if (command === "/today") return reply(await morningBrief(env, user));

  // "/backup <message>" (or a photo captioned "/backup ...") forces the free fallback model, to compare quality.
  const forceBackup = command === "/backup";
  const body = forceBackup ? text.replace(/^\/backup(@\S+)?\s*/i, "") : text;

  if (msg.photo?.length) {
    const image = await downloadPhoto(env, msg.photo);
    return reply(await coachTurn(env, user, { text: body, image }, { forceBackup }));
  }
  if (body) return reply(await coachTurn(env, user, { text: body }, { forceBackup }));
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
      await sendMessage(env, user.chat_id!, await morningBrief(env, user));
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
