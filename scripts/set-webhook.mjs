#!/usr/bin/env node
// Points Telegram at the deployed Worker and registers the bot's commands.
//
//   node scripts/set-webhook.mjs https://finesse-coach.<you>.workers.dev
//
// Reads TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET from .dev.vars.

import { readFileSync } from "node:fs";

const base = process.argv[2]?.replace(/\/$/, "");
if (!base?.startsWith("https://")) {
  console.error("Usage: node scripts/set-webhook.mjs https://<worker-url>");
  process.exit(1);
}
const vars = Object.fromEntries(
  readFileSync(".dev.vars", "utf8")
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]),
);

async function tg(method, body) {
  const res = await fetch(`https://api.telegram.org/bot${vars.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(`${method}: ${data.description}`);
  return data.result;
}

await tg("setWebhook", {
  url: `${base}/telegram`,
  secret_token: vars.TELEGRAM_WEBHOOK_SECRET,
  allowed_updates: ["message", "message_reaction"],
  drop_pending_updates: true,
});
await tg("setMyCommands", {
  scope: { type: "all_private_chats" },
  commands: [
    { command: "today", description: "Readiness and today's plan" },
    { command: "food", description: "Today's food log with the numbers" },
    { command: "search", description: "Search the web, e.g. /search lentil meal prep" },
    { command: "memory", description: "What I remember about you" },
    { command: "forget", description: "Forget a memory: /forget 12 or /forget all" },
    { command: "week", description: "Your week so far" },
    { command: "reset", description: "Clear chat history (logs and memories stay)" },
    { command: "backup", description: "Ask the free backup model (to compare)" },
    { command: "help", description: "What I can do" },
  ],
});
// In groups, only admins see the setup command.
await tg("setMyCommands", { scope: { type: "all_group_chats" }, commands: [] });
await tg("setMyCommands", {
  scope: { type: "all_chat_administrators" },
  commands: [
    { command: "setup", description: "Set up this crew group (approved admins)" },
    { command: "recap", description: "Post this week's crew recap now (approved admins)" },
  ],
});
await tg("deleteMyCommands", {}); // clear the old default-scope list
console.log("Webhook set:", (await tg("getWebhookInfo", {})).url);
