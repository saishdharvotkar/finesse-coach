#!/usr/bin/env node
// Lists your reactions on coach replies (newest first) so 👎 ones can become
// benchmark cases in evals/cases.mjs.  npm run eval:feedback [-- --all]

import { execFileSync } from "node:child_process";

const all = process.argv.includes("--all");
const NEGATIVE = ["👎", "💩", "🤮", "😡", "🤬", "😢", "🤔", "🙄"];
const sql =
  "SELECT f.created_at, f.emoji, f.content FROM feedback f ORDER BY f.id DESC LIMIT 50";
const out = execFileSync("npx", ["wrangler", "d1", "execute", "finesse-coach", "--remote", "--json", "--command", sql], {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "ignore"],
});
const rows = JSON.parse(out)[0].results.filter((r) => all || NEGATIVE.some((e) => r.emoji.includes(e)));
if (rows.length === 0) {
  console.log(all ? "No reactions yet." : "No negative reactions yet. React 👎 to a reply you didn't like.");
}
for (const r of rows) {
  console.log(`${r.created_at} ${r.emoji}\n${(r.content ?? "(reply not found)").slice(0, 600)}\n${"-".repeat(60)}`);
}
