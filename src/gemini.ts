import type { Env } from "./env";

export type Part = { text: string } | { inline_data: { mime_type: string; data: string } };
export type Content = { role: "user" | "model"; parts: Part[] };

const RACE_WIDTH = 2;

type Attempt = { model: string; signal: AbortSignal; timeoutMs: number };

async function callModel(env: Env, body: string, a: Attempt): Promise<string> {
  // An overloaded model can hang instead of returning 503, so every call has a timeout.
  const signal = AbortSignal.any([a.signal, AbortSignal.timeout(a.timeoutMs)]);
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${a.model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
    body,
    signal,
  });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 160).replace(/\s+/g, " ");
    const err = new Error(`${a.model} ${res.status}: ${detail}`);
    // Bad request or bad key: no point trying other models. 404 (retired model) just moves on.
    (err as Error & { fatal?: boolean }).fatal = [400, 401, 403].includes(res.status);
    throw err;
  }
  const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] };
  const text = data.candidates?.[0]?.content?.parts
    ?.filter((p) => !p.thought)
    .map((p) => p.text ?? "")
    .join("")
    .trim();
  if (!text) throw new Error(`${a.model} returned no text`);
  return text;
}

/**
 * Calls Gemini and returns the response text. Free-tier capacity swings minute to
 * minute, so models are raced in pairs (first good answer wins, the other is
 * cancelled), moving down the list until one answers or the deadline passes.
 * Workers allow ~30 s of work after we've answered Telegram's webhook.
 */
export async function generate(
  env: Env,
  req: { system: string; contents: Content[]; responseSchema?: object },
  deadlineMs = 22_000,
  perRequestMs = 9_000,
): Promise<string> {
  const models = [env.GEMINI_MODEL, ...(env.GEMINI_FALLBACK_MODELS ?? "").split(",")]
    .map((m) => m.trim())
    .filter((m, i, all) => m && all.indexOf(m) === i);
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: req.system }] },
    contents: req.contents,
    generationConfig: req.responseSchema
      ? { responseMimeType: "application/json", responseSchema: req.responseSchema }
      : {},
  });

  const deadline = Date.now() + deadlineMs;
  const errors: string[] = [];
  for (let i = 0; i < models.length; i += RACE_WIDTH) {
    const remaining = deadline - Date.now();
    if (remaining < 2_000) break;
    const batch = models.slice(i, i + RACE_WIDTH);
    const controller = new AbortController();
    try {
      const text = await Promise.any(
        batch.map((model) =>
          callModel(env, body, { model, signal: controller.signal, timeoutMs: Math.min(perRequestMs, remaining) }),
        ),
      );
      controller.abort(); // Cancel the slower model.
      return text;
    } catch (err) {
      for (const e of (err as AggregateError).errors ?? [err]) {
        errors.push((e as Error).message);
        if ((e as Error & { fatal?: boolean }).fatal) throw e;
      }
      console.warn("gemini batch failed", batch.join(","), errors.slice(-batch.length));
    }
  }
  throw new Error(`Gemini unavailable: ${errors.join(" | ")}`);
}
