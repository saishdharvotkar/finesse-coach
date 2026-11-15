import type { Content } from "./gemini";

export type ChatPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
export type ChatMessage = { role: "system" | "user" | "assistant"; content: string | ChatPart[] };

/** Converts our Gemini-style request into OpenAI-style chat messages (Workers AI, Groq). */
export function toChatMessages(system: string, contents: Content[]): ChatMessage[] {
  return [
    { role: "system", content: system },
    ...contents.map((c): ChatMessage => {
      const role = c.role === "model" ? "assistant" : "user";
      if (!c.parts.some((p) => "inline_data" in p)) {
        return { role, content: c.parts.map((p) => ("text" in p ? p.text : "")).join("\n") };
      }
      return {
        role,
        content: c.parts.map(
          (p): ChatPart =>
            "text" in p
              ? { type: "text", text: p.text }
              : { type: "image_url", image_url: { url: `data:${p.inline_data.mime_type};base64,${p.inline_data.data}` } },
        ),
      };
    }),
  ];
}
