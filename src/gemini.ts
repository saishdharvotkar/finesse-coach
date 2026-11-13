import type { Env } from "./env";

export type Part = { text: string } | { inline_data: { mime_type: string; data: string } };
export type Content = { role: "user" | "model"; parts: Part[] };

const RETRYABLE = new Set([429, 500, 502, 503, 504]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Calls Gemini and returns the response text. Tries the primary model, then the
 * fallbacks, and keeps cycling with backoff while models are overloaded, until
 * the deadline (Workers give us ~30 s after responding to Telegram).
 */
export async function generate(
  env: Env,
  req: { system: string; contents: Content[]; responseSchema?: object },
  deadlineMs = 24_000,
): Promise<string> {
  const models = [env.GEMINI_MODEL, ...(env.GEMINI_FALLBACK_MODELS ?? "").split(",")]
    .map((m) => m.trim())
    .filter(Boolean);
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: req.system }] },
    contents: req.contents,
    generationConfig: req.responseSchema
      ? { responseMimeType: "application/json", responseSchema: req.responseSchema }
      : {},
  });

  const deadline = Date.now() + deadlineMs;
  let lastError = "no attempt made";
  for (let round = 0; Date.now() < deadline; round++) {
    for (const model of models) {
      if (Date.now() >= deadline) break;
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
        body,
      });
      if (res.ok) {
        const data = (await res.json()) as {
          candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
        };
        const text = data.candidates?.[0]?.content?.parts
          ?.filter((p) => !p.thought)
          .map((p) => p.text ?? "")
          .join("")
          .trim();
        if (text) return text;
        lastError = `${model} returned no text`;
        continue;
      }
      lastError = `${model} ${res.status}: ${(await res.text()).slice(0, 200)}`;
      if (!RETRYABLE.has(res.status)) throw new Error(lastError);
    }
    await sleep(Math.min(1000 * 2 ** round, 4000));
  }
  throw new Error(`Gemini unavailable: ${lastError}`);
}
