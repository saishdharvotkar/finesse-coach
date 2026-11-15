import type { Env } from "./env";
import { createTopic, sendMessage, type TgMessage } from "./telegram";

export type Group = {
  chat_id: number;
  title: string;
  owner_id: number;
  workouts_thread_id: number | null;
  recap_thread_id: number | null;
  weekly_target: number;
};

const TOPICS = {
  workouts: { name: "🏃 Workouts", intro: "Everyone's sessions get posted here automatically once their watch is linked." },
  recap: { name: "📊 Weekly Recap", intro: "The daily crew board and the Sunday recap land here. Streaks live here too." },
} as const;

export const getGroup = (db: D1Database, chatId: number) =>
  db.prepare("SELECT * FROM groups WHERE chat_id = ?").bind(chatId).first<Group>();

/**
 * Group messages: the bot only reacts to /setup from an approved admin and
 * ignores (and never stores) everything else said in the group.
 */
export async function handleGroupMessage(env: Env, msg: TgMessage, isApprovedAdmin: boolean): Promise<void> {
  const text = (msg.text ?? "").trim();
  const command = text.startsWith("/") ? text.split(/[\s@]/)[0]!.toLowerCase() : null;
  if (command !== "/setup" && command !== "/recap") return;

  const reply = (t: string) => sendMessage(env, msg.chat.id, t, msg.message_thread_id);
  if (!isApprovedAdmin || !msg.from) {
    await reply("Only an approved Finesse admin can do that.");
    return;
  }
  if (command === "/recap") {
    const group = await getGroup(env.DB, msg.chat.id);
    if (!group) return void (await reply("Run /setup first."));
    const { groupRecap } = await import("./weekly");
    await sendMessage(env, msg.chat.id, await groupRecap(env, group), group.recap_thread_id ?? undefined);
    return;
  }

  const title = msg.chat.title ?? "Crew";
  await env.DB.prepare(
    `INSERT INTO groups (chat_id, title, owner_id) VALUES (?, ?, ?)
     ON CONFLICT (chat_id) DO UPDATE SET title = excluded.title`,
  )
    .bind(msg.chat.id, title, msg.from.id)
    .run();
  await env.DB.prepare("INSERT OR IGNORE INTO group_members (chat_id, user_id) VALUES (?, ?)")
    .bind(msg.chat.id, msg.from.id)
    .run();
  const group = (await getGroup(env.DB, msg.chat.id))!;

  const created: string[] = [];
  try {
    if (!group.workouts_thread_id) {
      const t = await createTopic(env, msg.chat.id, TOPICS.workouts.name);
      await env.DB.prepare("UPDATE groups SET workouts_thread_id = ? WHERE chat_id = ?").bind(t.message_thread_id, msg.chat.id).run();
      await sendMessage(env, msg.chat.id, TOPICS.workouts.intro, t.message_thread_id);
      created.push(TOPICS.workouts.name);
    }
    if (!group.recap_thread_id) {
      const t = await createTopic(env, msg.chat.id, TOPICS.recap.name);
      await env.DB.prepare("UPDATE groups SET recap_thread_id = ? WHERE chat_id = ?").bind(t.message_thread_id, msg.chat.id).run();
      await sendMessage(env, msg.chat.id, TOPICS.recap.intro, t.message_thread_id);
      created.push(TOPICS.recap.name);
    }
  } catch (err) {
    console.error("group topic setup failed", err);
    await reply(
      `I couldn't create topics (${(err as Error).message}). Check that Topics is on for this group and that I'm an admin with "Manage Topics".`,
    );
    return;
  }

  await reply(
    created.length
      ? `**${title}** is set up. Created ${created.join(" and ")}. Workout posts and the weekly recap come next.`
      : `**${title}** is already set up.`,
  );
}
