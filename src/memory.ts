/**
 * Long-term memory per person. The model proposes operations in its JSON answer
 * ("memory": [{action, id?, kind, content}]); the code applies them, scoped to the
 * user, so one person's memories can never touch another's.
 */

export type Memory = { id: number; kind: string; content: string; updated_at: string };
export type MemoryOp = { action: "add" | "update" | "forget"; id?: number | null; kind?: string | null; content?: string | null };

export const MEMORY_KINDS = ["goal", "preference", "health", "injury", "schedule", "habit", "equipment", "people", "other"];
const MAX_IN_CONTEXT = 30;
const MAX_OPS_PER_TURN = 3;

export async function activeMemories(d1: D1Database, userId: number, limit = MAX_IN_CONTEXT): Promise<Memory[]> {
  const { results } = await d1
    .prepare(
      "SELECT id, kind, content, updated_at FROM memories WHERE user_id = ? AND active = 1 ORDER BY updated_at DESC LIMIT ?",
    )
    .bind(userId, limit)
    .all<Memory>();
  return results;
}

/** How memories appear in the prompt: the id lets the model update or forget one. */
export const formatMemories = (ms: Memory[]) =>
  ms.length ? ms.map((m) => `- [#${m.id} ${m.kind}] ${m.content}`).join("\n") : "- nothing yet";

/** Applies the model's memory operations for this user. Returns a short description of what changed. */
export async function applyMemoryOps(d1: D1Database, userId: number, ops: MemoryOp[]): Promise<string[]> {
  const done: string[] = [];
  for (const op of ops.slice(0, MAX_OPS_PER_TURN)) {
    const kind = MEMORY_KINDS.includes(op.kind ?? "") ? op.kind! : "other";
    const content = op.content?.trim().slice(0, 240);
    if (op.action === "add" && content) {
      // Skip exact duplicates of an active memory.
      const dup = await d1
        .prepare("SELECT id FROM memories WHERE user_id = ? AND active = 1 AND lower(content) = lower(?)")
        .bind(userId, content)
        .first();
      if (!dup) {
        await d1.prepare("INSERT INTO memories (user_id, kind, content) VALUES (?, ?, ?)").bind(userId, kind, content).run();
        done.push(`added: ${content}`);
      }
    } else if (op.action === "update" && op.id && content) {
      const r = await d1
        .prepare(
          "UPDATE memories SET content = ?, kind = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ? AND active = 1",
        )
        .bind(content, kind, op.id, userId)
        .run();
      if (r.meta.changes) done.push(`updated #${op.id}: ${content}`);
    } else if (op.action === "forget" && op.id) {
      const r = await d1
        .prepare("UPDATE memories SET active = 0, updated_at = datetime('now') WHERE id = ? AND user_id = ? AND active = 1")
        .bind(op.id, userId)
        .run();
      if (r.meta.changes) done.push(`forgot #${op.id}`);
    }
  }
  return done;
}

/** /forget <id> or /forget all. */
export async function forget(d1: D1Database, userId: number, what: string): Promise<string> {
  if (what === "all") {
    const r = await d1.prepare("UPDATE memories SET active = 0 WHERE user_id = ? AND active = 1").bind(userId).run();
    return `Forgot ${r.meta.changes ?? 0} memories. Your profile, food log and weigh-ins are unchanged.`;
  }
  const id = Number(what.replace("#", ""));
  if (!id) return "Usage: /forget 12 (the number from /memory), or /forget all";
  const r = await d1
    .prepare("UPDATE memories SET active = 0 WHERE id = ? AND user_id = ? AND active = 1")
    .bind(id, userId)
    .run();
  return r.meta.changes ? `Forgot #${id}.` : `I don't have a memory #${id}.`;
}

export async function listMemories(d1: D1Database, userId: number): Promise<string> {
  const ms = await activeMemories(d1, userId, 100);
  if (ms.length === 0) return "I don't have any long-term memories about you yet. I'll pick them up as we talk.";
  return [
    "**What I remember about you**",
    ...ms.map((m) => `#${m.id} · ${m.kind}: ${m.content}`),
    "",
    "Remove one with /forget 12, or all with /forget all. Your profile, labs and plan aren't affected.",
  ].join("\n");
}

export async function recentSummaries(d1: D1Database, userId: number, limit = 4) {
  const { results } = await d1
    .prepare("SELECT week_start, content FROM weekly_summaries WHERE user_id = ? ORDER BY week_start DESC LIMIT ?")
    .bind(userId, limit)
    .all<{ week_start: string; content: string }>();
  return results;
}
