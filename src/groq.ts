import type { Env } from "./env";
import type { LlmRequest } from "./llm";
import { toChatMessages } from "./openai-format";

export class RateLimitError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}

/** Groq's OpenAI-compatible chat endpoint, in JSON mode with reasoning hidden. */
export async function generateGroq(env: Env, req: LlmRequest, model: string, timeoutMs: number): Promise<string> {
  const reasoning = model.startsWith("openai/gpt-oss")
    ? { reasoning_effort: "low", include_reasoning: false }
    : { reasoning_format: "hidden" };
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.GROQ_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      messages: toChatMessages(req.system, req.contents),
      // Groq's free tier counts max_tokens against its 8k tokens-a-minute limit, so keep it modest.
      max_tokens: 1400,
      temperature: 0.4,
      ...(req.responseSchema ? { response_format: { type: "json_object" } } : {}),
      ...reasoning,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.status === 429) {
    const seconds = Number(res.headers.get("retry-after"));
    throw new RateLimitError(`groq ${model} 429`, Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 60_000);
  }
  if (!res.ok) throw new Error(`groq ${model} ${res.status}: ${(await res.text()).slice(0, 160)}`);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const text = data.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error(`groq ${model} returned no text`);
  return text;
}
