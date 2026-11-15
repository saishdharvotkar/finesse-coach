import type { Env } from "./env";
import { chunk, toTelegramHtml } from "./format";

export type TgPhotoSize = { file_id: string; width: number; height: number; file_size?: number };
export type TgMessage = {
  message_id: number;
  /** Set when the message was sent inside a topic (groups with Topics, or bot DMs in threaded mode). */
  message_thread_id?: number;
  from?: { id: number; first_name: string };
  chat: { id: number; type: "private" | "group" | "supergroup" | "channel"; title?: string };
  text?: string;
  caption?: string;
  photo?: TgPhotoSize[];
  video?: TgFile & { duration?: number };
  video_note?: TgFile & { duration?: number };
  voice?: TgFile & { duration?: number };
  audio?: TgFile & { duration?: number };
  document?: TgFile & { file_name?: string };
};
export type TgFile = { file_id: string; file_size?: number; mime_type?: string };
export type TgReactionUpdate = {
  chat: { id: number };
  message_id: number;
  user?: { id: number };
  new_reaction: { type: string; emoji?: string }[];
};
export type TgUpdate = { update_id: number; message?: TgMessage; message_reaction?: TgReactionUpdate };

async function call<T>(env: Env, method: string, body: object): Promise<T> {
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as { ok: boolean; result?: T; description?: string };
  if (!data.ok) throw new Error(`Telegram ${method}: ${data.description}`);
  return data.result as T;
}

/** Sends a message (split if long) and returns the id of each Telegram message sent. */
export async function sendMessage(env: Env, chatId: number, markdown: string, threadId?: number): Promise<number[]> {
  const thread = threadId ? { message_thread_id: threadId } : {};
  const ids: number[] = [];
  for (const part of chunk(markdown)) {
    let sent: { message_id: number };
    try {
      sent = await call(env, "sendMessage", { chat_id: chatId, text: toTelegramHtml(part), parse_mode: "HTML", ...thread });
    } catch {
      // Malformed entities: fall back to plain text rather than dropping the reply.
      sent = await call(env, "sendMessage", { chat_id: chatId, text: part, ...thread });
    }
    ids.push(sent.message_id);
  }
  return ids;
}

export const sendTyping = (env: Env, chatId: number, threadId?: number) =>
  call(env, "sendChatAction", {
    chat_id: chatId,
    action: "typing",
    ...(threadId ? { message_thread_id: threadId } : {}),
  }).catch(() => undefined);


/** Creates a topic in a group with Topics on (the bot needs the "Manage Topics" admin right). */
export const createTopic = (env: Env, chatId: number, name: string) =>
  call<{ message_thread_id: number; name: string }>(env, "createForumTopic", { chat_id: chatId, name });

/** Telegram lets bots download files up to 20 MB. */
export const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;

/** Downloads any file the user sent (video, voice note) as raw bytes. */
export async function downloadFile(env: Env, fileId: string): Promise<{ bytes: ArrayBuffer; path: string }> {
  const file = await call<{ file_path: string; file_size?: number }>(env, "getFile", { file_id: fileId });
  const res = await fetch(`https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${file.file_path}`);
  if (!res.ok) throw new Error(`File download failed: ${res.status}`);
  return { bytes: await res.arrayBuffer(), path: file.file_path };
}

/** Downloads a photo at a size good enough to judge food, without blowing the Worker CPU budget. */
export async function downloadPhoto(env: Env, sizes: TgPhotoSize[]): Promise<{ mime: string; base64: string }> {
  const sorted = [...sizes].sort((a, b) => a.width - b.width);
  const pick = [...sorted].reverse().find((s) => Math.max(s.width, s.height) <= 1280) ?? sorted[0]!;
  const file = await call<{ file_path: string }>(env, "getFile", { file_id: pick.file_id });
  const res = await fetch(`https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${file.file_path}`);
  if (!res.ok) throw new Error(`Photo download failed: ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return { mime: "image/jpeg", base64: btoa(binary) };
}
