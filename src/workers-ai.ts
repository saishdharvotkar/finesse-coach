import type { Env } from "./env";
import type { Content } from "./gemini";

type ChatPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
type ChatMessage = { role: "system" | "user" | "assistant"; content: string | ChatPart[] };
type SchemaNode = {
  type?: string;
  nullable?: boolean;
  properties?: Record<string, SchemaNode>;
  required?: string[];
  enum?: string[];
  items?: SchemaNode;
};

/** Converts Gemini's OpenAPI-style schema (type "OBJECT", nullable) into plain JSON Schema. */
export function toJsonSchema(node: SchemaNode): object {
  const out: Record<string, unknown> = {};
  if (node.type) out.type = node.type.toLowerCase();
  if (node.enum) out.enum = node.enum;
  if (node.required) out.required = node.required;
  if (node.items) out.items = toJsonSchema(node.items);
  if (node.properties) {
    out.properties = Object.fromEntries(Object.entries(node.properties).map(([k, v]) => [k, toJsonSchema(v)]));
  }
  return node.nullable ? { anyOf: [out, { type: "null" }] } : out;
}

function toMessages(system: string, contents: Content[]): ChatMessage[] {
  return [
    { role: "system", content: system },
    ...contents.map((c): ChatMessage => {
      const role = c.role === "model" ? "assistant" : "user";
      const hasImage = c.parts.some((p) => "inline_data" in p);
      if (!hasImage) {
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

/** Free fallback that runs on Cloudflare's own GPUs (Workers AI binding). */
export async function generateWorkersAi(
  env: Env,
  req: { system: string; contents: Content[]; responseSchema?: object },
): Promise<string> {
  const ai = env.AI as unknown as { run(model: string, inputs: object): Promise<{ response?: unknown }> };
  const out = await ai.run(env.WORKERS_AI_MODEL, {
    messages: toMessages(req.system, req.contents),
    max_tokens: 1200,
    ...(req.responseSchema
      ? { response_format: { type: "json_schema", json_schema: toJsonSchema(req.responseSchema as SchemaNode) } }
      : {}),
  });
  const r = out?.response;
  if (r == null || r === "") throw new Error(`${env.WORKERS_AI_MODEL} returned nothing`);
  return typeof r === "string" ? r : JSON.stringify(r);
}
