#!/usr/bin/env node
// Loads a user's private coaching files into the remote D1 database.
// The files stay on your machine; nothing personal is committed to the repo.
//
//   node scripts/seed.mjs --telegram-id 123456 --name Saish --dir ~/coach
//
// Reads from --dir: profile.md, plan.md, coach-prompt.md (as coach_rules),
// labs/*.md and body/*.md (each concatenated), and .env (INTERVALS_API_KEY, INTERVALS_ATHLETE_ID).

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, cur, i, all) => (cur.startsWith("--") ? [...acc, [cur.slice(2), all[i + 1]]] : acc), []),
);
const telegramId = Number(args["telegram-id"]);
const name = args.name;
const dir = resolve((args.dir ?? "~/coach").replace(/^~/, homedir()));
if (!telegramId || !name) {
  console.error("Usage: node scripts/seed.mjs --telegram-id <id> --name <name> [--dir ~/coach] [--local]");
  process.exit(1);
}

const read = (p) => (existsSync(join(dir, p)) ? readFileSync(join(dir, p), "utf8") : null);
const env = Object.fromEntries(
  (read(".env") ?? "")
    .split("\n")
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
);
const labsDir = join(dir, "labs");
const labs = existsSync(labsDir)
  ? readdirSync(labsDir)
      .filter((f) => f.endsWith(".md"))
      .sort()
      .map((f) => readFileSync(join(labsDir, f), "utf8"))
      .join("\n\n")
  : null;

const bodyDir = join(dir, "body");
const body = existsSync(bodyDir)
  ? readdirSync(bodyDir)
      .filter((f) => f.endsWith(".md"))
      .sort()
      .map((f) => readFileSync(join(bodyDir, f), "utf8"))
      .join("\n\n")
  : null;

const docs = { profile: read("profile.md"), plan: read("plan.md"), coach_rules: read("coach-prompt.md"), labs, body };
const q = (v) => (v == null ? "NULL" : `'${String(v).replace(/'/g, "''")}'`);

const sql = [
  `INSERT INTO users (telegram_id, name, intervals_athlete_id, intervals_api_key) VALUES (${telegramId}, ${q(name)}, ${q(env.INTERVALS_ATHLETE_ID)}, ${q(env.INTERVALS_API_KEY)})
   ON CONFLICT (telegram_id) DO UPDATE SET name = excluded.name, intervals_athlete_id = excluded.intervals_athlete_id, intervals_api_key = excluded.intervals_api_key;`,
  ...Object.entries(docs)
    .filter(([, content]) => content)
    .map(
      ([kind, content]) =>
        `INSERT INTO documents (user_id, kind, content, updated_at) VALUES (${telegramId}, ${q(kind)}, ${q(content)}, datetime('now'))
         ON CONFLICT (user_id, kind) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at;`,
    ),
].join("\n");

const file = ".seed.sql"; // gitignored, deleted straight after
writeFileSync(file, sql);
try {
  execFileSync("npx", ["wrangler", "d1", "execute", "finesse-coach", args.local ? "--local" : "--remote", "--file", file], {
    stdio: "inherit",
  });
} finally {
  rmSync(file, { force: true });
}
console.log(`Seeded ${name} (${telegramId}): ${Object.keys(docs).filter((k) => docs[k]).join(", ")}; Intervals ${env.INTERVALS_ATHLETE_ID ? "linked" : "not linked"}.`);
