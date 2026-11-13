# Finesse Coach

A private AI health and fitness coach on Telegram. It reads your Garmin data through
[Intervals.icu](https://intervals.icu) (HRV, resting HR, sleep, activities), knows your goals, labs
and plan, rates food photos, logs meals and weigh-ins, and sends a morning check-in.

Inspired by [Finesse](https://github.com/renzoventura/finesse), the crew Discord bot. Group
accountability is next.

## How it works

```
Telegram ──webhook──▶ Cloudflare Worker ──▶ Intervals.icu (Garmin data)
                         │   │            └─▶ Gemini (coach + food photos)
                         │   └─ D1 (SQLite): users, documents, meals, weigh-ins, notes, chat
                         └─ 15-min cron: morning brief as soon as last night's sleep syncs (05:00–11:00)
```

All free tier: Cloudflare Workers + D1, Gemini API free tier, Telegram Bot API.

- `src/index.ts`: webhook + cron entry points, commands, allowlist
- `src/coach.ts`: builds the context (docs, Garmin, food, weight, notes, history) and runs a turn
- `src/prompt.ts`: generic coach prompt + JSON response schema (reply, meal, weight, note)
- `src/intervals.ts`, `src/summary.ts`: Intervals.icu client and the Garmin summary the model reads
- `src/gemini.ts`: Gemini REST client with model fallback and retry on overload
- `src/telegram.ts`, `src/format.ts`: Telegram client, photo download, markdown → Telegram HTML

**Personal data never lives in this repo.** Each user's profile, labs, plan and personal coach
rules are loaded into D1 with `scripts/seed.mjs` from a private folder on your machine.

## Setup (once)

```sh
npm install
npx wrangler login
npx wrangler d1 create finesse-coach          # paste database_id into wrangler.toml
npx wrangler d1 migrations apply finesse-coach --remote
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET   # any long random string; also put it in .dev.vars
npx wrangler deploy
npm run webhook -- https://finesse-coach.<subdomain>.workers.dev
```

Message the bot: it replies with your Telegram ID. Add it to `ALLOWED_TELEGRAM_IDS` in
`wrangler.toml`, deploy, then seed yourself:

```sh
npm run seed -- --telegram-id <id> --name <name> --dir ~/coach
```

Re-run the seed whenever you edit your profile, plan, labs or coach rules.

## Deploys

Pushing to `main` runs typecheck, tests, D1 migrations and `wrangler deploy` via GitHub Actions.
Repo secrets needed: `CLOUDFLARE_API_TOKEN` (template "Edit Cloudflare Workers" plus D1 edit) and
`CLOUDFLARE_ACCOUNT_ID`.

## Commands

- `/today`: readiness and today's plan
- `/reset`: clear chat history (food, weight and notes stay)
- `/help`
