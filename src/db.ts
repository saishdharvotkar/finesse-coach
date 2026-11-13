export type User = {
  telegram_id: number;
  name: string;
  chat_id: number | null;
  intervals_athlete_id: string | null;
  intervals_api_key: string | null;
  morning_brief: number;
};

export type Meal = {
  description: string;
  kcal: number | null;
  sat_fat_g: number | null;
  fibre_g: number | null;
  protein_g: number | null;
  verdict: string | null;
};

export type ChatMessage = { role: "user" | "model"; content: string };

export const getUser = (db: D1Database, telegramId: number) =>
  db.prepare("SELECT * FROM users WHERE telegram_id = ?").bind(telegramId).first<User>();

export const usersWithMorningBrief = async (db: D1Database) =>
  (await db.prepare("SELECT * FROM users WHERE morning_brief = 1 AND chat_id IS NOT NULL").all<User>()).results;

export const setChatId = (db: D1Database, telegramId: number, chatId: number) =>
  db.prepare("UPDATE users SET chat_id = ? WHERE telegram_id = ?").bind(chatId, telegramId).run();

export async function getDocuments(db: D1Database, userId: number): Promise<Record<string, string>> {
  const { results } = await db
    .prepare("SELECT kind, content FROM documents WHERE user_id = ?")
    .bind(userId)
    .all<{ kind: string; content: string }>();
  return Object.fromEntries(results.map((r) => [r.kind, r.content]));
}

export async function recentMessages(db: D1Database, userId: number, limit: number): Promise<ChatMessage[]> {
  const { results } = await db
    .prepare("SELECT role, content FROM messages WHERE user_id = ? ORDER BY id DESC LIMIT ?")
    .bind(userId, limit)
    .all<ChatMessage>();
  return results.reverse();
}

export const addMessage = (db: D1Database, userId: number, role: ChatMessage["role"], content: string) =>
  db.prepare("INSERT INTO messages (user_id, role, content) VALUES (?, ?, ?)").bind(userId, role, content).run();

export const clearMessages = (db: D1Database, userId: number) =>
  db.prepare("DELETE FROM messages WHERE user_id = ?").bind(userId).run();

export const addMeal = (db: D1Database, userId: number, date: string, m: Meal) =>
  db
    .prepare(
      "INSERT INTO meals (user_id, local_date, description, kcal, sat_fat_g, fibre_g, protein_g, verdict) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(userId, date, m.description, m.kcal, m.sat_fat_g, m.fibre_g, m.protein_g, m.verdict)
    .run();

export async function mealsOn(db: D1Database, userId: number, date: string): Promise<Meal[]> {
  const { results } = await db
    .prepare(
      "SELECT description, kcal, sat_fat_g, fibre_g, protein_g, verdict FROM meals WHERE user_id = ? AND local_date = ? ORDER BY id",
    )
    .bind(userId, date)
    .all<Meal>();
  return results;
}

export const upsertWeight = (db: D1Database, userId: number, date: string, kg: number) =>
  db
    .prepare(
      "INSERT INTO weigh_ins (user_id, local_date, kg) VALUES (?, ?, ?) ON CONFLICT (user_id, local_date) DO UPDATE SET kg = excluded.kg",
    )
    .bind(userId, date, kg)
    .run();

export async function recentWeights(db: D1Database, userId: number, limit = 14) {
  const { results } = await db
    .prepare("SELECT local_date, kg FROM weigh_ins WHERE user_id = ? ORDER BY local_date DESC LIMIT ?")
    .bind(userId, limit)
    .all<{ local_date: string; kg: number }>();
  return results;
}

export const addNote = (db: D1Database, userId: number, date: string, note: string) =>
  db.prepare("INSERT INTO notes (user_id, local_date, note) VALUES (?, ?, ?)").bind(userId, date, note).run();

export async function recentNotes(db: D1Database, userId: number, sinceDate: string) {
  const { results } = await db
    .prepare("SELECT local_date, note FROM notes WHERE user_id = ? AND local_date >= ? ORDER BY id")
    .bind(userId, sinceDate)
    .all<{ local_date: string; note: string }>();
  return results;
}

/** Returns true the first time an update id is seen. */
export async function claimUpdate(db: D1Database, updateId: number): Promise<boolean> {
  const res = await db.prepare("INSERT OR IGNORE INTO processed_updates (update_id) VALUES (?)").bind(updateId).run();
  return (res.meta.changes ?? 0) > 0;
}

export const getState = async (db: D1Database, key: string) =>
  (await db.prepare("SELECT value FROM state WHERE key = ?").bind(key).first<{ value: string }>())?.value ?? null;

export const setState = (db: D1Database, key: string, value: string) =>
  db
    .prepare("INSERT INTO state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value")
    .bind(key, value)
    .run();
