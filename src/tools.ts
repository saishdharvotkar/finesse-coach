import * as db from "./db";
import type { Env } from "./env";

/**
 * Web tools the coach can use before (or between) model calls: Tavily search,
 * Tavily page reading for links, and Groq Whisper for videos and voice notes.
 * Results are plain text that gets attached to the user's turn.
 */

const MONTHLY_CREDIT_CAP = 900; // Tavily's free tier is ~1,000 credits a month.
const PAGE_CHARS = 3_500;
const RESULT_CHARS = 300;
const EXCLUDE = ["pinterest.com", "pinterest.ca", "pinterest.com.au", "pinterest.co.uk"];

export type SearchHit = { title: string; url: string; content: string };

const creditsKey = (date: string) => `tavily:${date.slice(0, 7)}`;

async function spendCredits(env: Env, date: string, credits: number): Promise<boolean> {
  const used = Number((await db.getState(env.DB, creditsKey(date))) ?? 0);
  if (used + credits > MONTHLY_CREDIT_CAP) return false;
  await db.setState(env.DB, creditsKey(date), String(used + credits));
  return true;
}

async function tavily<T>(env: Env, path: "search" | "extract", body: object): Promise<T> {
  const res = await fetch(`https://api.tavily.com/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.TAVILY_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`Tavily ${path} ${res.status}: ${(await res.text()).slice(0, 160)}`);
  return (await res.json()) as T;
}

export const webEnabled = (env: Env) => Boolean(env.TAVILY_API_KEY);

/** Web search. Mention TikTok or YouTube in the query to search just that site. */
export async function search(env: Env, query: string, today: string): Promise<string> {
  if (!webEnabled(env)) return "[Web search unavailable: no search key configured.]";
  if (!(await spendCredits(env, today, 1))) return "[Web search paused: this month's free searches are used up.]";
  const site = /\btik ?tok\b/i.test(query) ? ["tiktok.com"] : /\byou ?tube\b/i.test(query) ? ["youtube.com"] : undefined;
  const data = await tavily<{ results?: SearchHit[] }>(env, "search", {
    query,
    max_results: 5,
    search_depth: "basic",
    ...(site ? { include_domains: site } : { exclude_domains: EXCLUDE }),
  });
  const hits = data.results ?? [];
  if (hits.length === 0) return `[Web search for "${query}": no results.]`;
  return [
    `[Web search for "${query}"]`,
    ...hits.map((h, i) => `${i + 1}. ${h.title}\n   ${h.url}\n   ${h.content.replace(/\s+/g, " ").slice(0, RESULT_CHARS)}`),
  ].join("\n");
}

const isTikTok = (url: string) => /(^|\.)tiktok\.com\//i.test(new URL(url).hostname + "/");

/** Reads a web page (recipe blog, article, TikTok) as text. */
export async function readLink(env: Env, url: string, today: string): Promise<string> {
  if (!webEnabled(env)) return `[Couldn't open ${url}: no reader key configured.]`;
  type Extract = { results?: { url: string; raw_content?: string }[]; failed_results?: { url: string }[] };
  const attempt = async (depth: "basic" | "advanced") => {
    if (!(await spendCredits(env, today, depth === "advanced" ? 2 : 1))) return null;
    const data = await tavily<Extract>(env, "extract", { urls: [url], extract_depth: depth });
    return data.results?.[0]?.raw_content?.trim() || "";
  };
  // TikTok blocks simple fetches; the deeper reader gets the caption.
  let text = isTikTok(url) ? await attempt("advanced") : await attempt("basic");
  if (text === "") text = await attempt("advanced");
  if (text === null) return `[Couldn't open ${url}: this month's free page reads are used up.]`;
  if (!text) return `[Couldn't read ${url}. Ask them to paste the recipe or send a screenshot.]`;
  const note = isTikTok(url)
    ? " (TikTok page: only the caption and page text are available, not the video itself. If the recipe isn't in the caption, ask them to save the video and send it here.)"
    : "";
  return `[Linked page: ${url}${note}]\n${text.replace(/\n{3,}/g, "\n\n").slice(0, PAGE_CHARS)}`;
}

/** Speech to text for videos and voice notes (Groq Whisper, free tier). */
export async function transcribe(env: Env, bytes: ArrayBuffer, filename: string): Promise<string> {
  if (!env.GROQ_API_KEY) throw new Error("no Groq key for transcription");
  const form = new FormData();
  form.append("file", new Blob([bytes]), filename);
  form.append("model", "whisper-large-v3-turbo");
  form.append("response_format", "json");
  const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.GROQ_API_KEY}` },
    body: form,
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Whisper ${res.status}: ${(await res.text()).slice(0, 160)}`);
  return ((await res.json()) as { text?: string }).text?.trim() ?? "";
}

export function findUrls(text: string): string[] {
  const urls = text.match(/https?:\/\/[^\s<>()]+/gi) ?? [];
  return [...new Set(urls.map((u) => u.replace(/[.,!?)\]]+$/, "")))].slice(0, 2);
}

/** True when the message clearly asks for something from the web. */
export function wantsSearch(text: string): boolean {
  return /\b(search|look ?up|google|find me|find some|recipes?|meal ?prep ideas|tik ?tok|youtube|near me|latest|where can i (buy|get))\b/i.test(
    text,
  );
}
