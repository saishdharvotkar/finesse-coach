# Architecture

## Overview

```
Telegram ──webhook──▶ Cloudflare Worker (src/index.ts)
                        │
                        ├─ tools (src/tools.ts): Tavily search + page reader, Groq Whisper
                        ├─ context (src/coach.ts): personal docs, Garmin summary, food log,
                        │   weigh-ins, notes, chat history
                        ├─ model route (src/llm.ts + src/routes.ts):
                        │   Gemini → Groq → Workers AI, first valid answer wins
                        └─ D1 (SQLite): users, documents, messages, meals, weigh-ins, notes,
                            groups, feedback, llm_calls, state …

Cron, every 15 min (scheduled() in src/index.ts):
  ├─ morning check-in: from 05:00, polls Intervals for last night's sleep, sends once
  ├─ workout posts: new activities → public group post + private breakdown
  └─ Sunday 20:00: each person's weekly review (DM, also stored as memory)
                  + each crew group's recap (Weekly Recap topic, code only)

Intervals.icu ◀── Garmin (wellness + activities sync into Intervals, the bot reads Intervals)
GitHub Actions: push to main → typecheck, tests, D1 migrations, deploy
                Sundays 21:00 → benchmark, results committed as a log (not sent anywhere)
```

Everything runs on free tiers: Cloudflare Workers + D1 + Workers AI, Gemini API
free tier, Groq free tier, Tavily free tier, Telegram Bot API.

## A chat message, step by step

1. Telegram POSTs the update to `/telegram`. The Worker checks the secret header,
   answers `200` immediately and does the work in `ctx.waitUntil` (about 30 s
   allowed).
2. Duplicate updates are dropped (`processed_updates`). Only allowlisted Telegram
   ids are served (`ALLOWED_TELEGRAM_IDS`).
3. Commands are handled directly (`/today`, `/food`, `/search`, `/memory`,
   `/forget`, `/week`, `/reset`, `/backup`, `/help`; `/setup` and `/recap` in groups).
4. Videos and voice notes are downloaded (≤ 20 MB) and transcribed by Groq
   Whisper.
5. `runTurn` (src/coach.ts):
   - reads any links (Tavily extract) and runs a search if the message clearly
     asks for one (or `/search`),
   - picks a **kind**: `photo`, `text`, `web` (each gets a different amount of
     context; see `CONTEXT` in routes.ts),
   - builds the system prompt: general rules (src/prompt.ts) + personal coach
     rules + profile + labs + plan + **code-calculated** readiness and training
     totals + today's food + weigh-ins + long-term memories (with ids) + the last
     4 weekly summaries,
   - runs the model route for that kind,
   - if the model asks for a search (`search_query`), runs it once and asks again,
   - applies code guards (no logging recipe ideas or "should I…?" questions,
     traffic-light emoji fix, numbers added when asked),
   - saves question then answer to history, logs meal / weight, applies memory
     operations (scoped to the user),
   - adds the daily counter line under logged meals.
6. The reply is converted to Telegram HTML, split if long, sent, and recorded in
   `bot_messages` so reactions (👍/👎) can be traced to it.

## Model route (src/routes.ts, src/llm.ts)

| Kind | 1st | 2nd | 3rd | 4th |
|---|---|---|---|---|
| photo | Gemini | Groq Qwen 3.8 (vision) | Workers AI Llama 4 Scout | — |
| text / web | Gemini | Groq GPT-OSS 120B | Groq Qwen 3.8 | Workers AI |
| brief / workout | Gemini | Groq GPT-OSS 120B | Workers AI | — |

Rules: per-step timeout (`STEP_TIMEOUT_MS`), total budget (`TOTAL_BUDGET_MS`),
a step that returns 429 is skipped for a cooldown (Groq honours `retry-after`),
an answer that isn't valid JSON with a `reply` counts as a failure, non-first
answers get a "(backup: …)" label, and every attempt is logged in `llm_calls`.
"Gemini" itself races its model list in pairs (`GEMINI_MODEL` +
`GEMINI_FALLBACK_MODELS` in wrangler.toml).

Groq's free tier allows about 8k tokens a minute, so prompts are kept to about
5–6k tokens by sending only what each kind needs.

## Data model (D1)

| Table | Holds |
|---|---|
| `users` | Telegram id, name, chat id, Intervals athlete id + API key, morning-brief flag |
| `documents` | Per-user text the coach reads: `profile`, `labs`, `plan`, `coach_rules`, `body` (body-composition scans; not sent with food photos or web turns) |
| `messages` | Chat history (user/model), oldest → newest |
| `meals`, `weigh_ins` | What the coach logged |
| `memories` | Long-term facts per person (add / update / forget by the model, `/memory`, `/forget`) |
| `weekly_summaries` | Each person's Sunday review (sent to them, and read back as memory) |
| `notes` | Legacy (migrated into `memories`, no longer written) |
| `groups`, `group_members` | Crew groups (topic ids, weekly target) and who's in them |
| `posted_activities` | Which Intervals activities were already announced |
| `bot_messages`, `feedback` | Sent replies and reactions on them |
| `llm_calls` | Every model attempt: provider, ok, ms, error |
| `processed_updates` | Telegram update ids already handled |
| `state` | Small key/values: `brief:<user>:<date>`, `cooldown:<step>`, `tavily:<YYYY-MM>`, `targets:<user>`, `workouts_since:<user>` |

Migrations are in `migrations/` and applied by CI on deploy.

## HTTP endpoints

| Path | Purpose | Auth |
|---|---|---|
| `GET /health` | Liveness | none |
| `POST /telegram` | Telegram webhook | `X-Telegram-Bot-Api-Secret-Token` |
| `POST /eval` | Benchmark: answer one scenario in dry-run mode | `X-Eval-Secret` |
| `POST /judge` | Benchmark: one judge model call | `X-Eval-Secret` |
| `POST /notify` | Message the owner (optional; the benchmark's `--notify`, off by default) | `X-Eval-Secret` |

`X-Eval-Secret` is the same value as the Telegram webhook secret
(`TELEGRAM_WEBHOOK_SECRET`).

## Code map

| File | What's in it |
|---|---|
| `src/index.ts` | Webhook, commands, media, reactions, cron, eval endpoints |
| `src/coach.ts` | Context building, `runTurn`, morning check-in, workout breakdown, dry-run fixtures |
| `src/prompt.ts` | General coaching prompt, examples, JSON schema, check-in and breakdown instructions |
| `src/routes.ts` | **The model order and its rules**; context sizes per kind |
| `src/llm.ts` | Runs a route (timeouts, cooldowns, validation, logging) |
| `src/gemini.ts`, `src/groq.ts`, `src/workers-ai.ts` | Provider clients |
| `src/summary.ts` | Readiness verdict and training totals, calculated in code |
| `src/food.ts` | Targets, daily counter, `/food` details |
| `src/tools.ts` | Tavily search/extract, Whisper, link and search detection |
| `src/workouts.ts` | Public workout posts, breakdown input, the polling job |
| `src/memory.ts` | Long-term memories: read, apply model operations, `/memory`, `/forget` |
| `src/weekly.ts` | Weekly stats (code), the Sunday review and the crew recap |
| `src/groups.ts` | Group `/setup` and topic creation |
| `src/intervals.ts` | Intervals.icu client |
| `scripts/` | `seed.mjs` (load personal docs), `set-webhook.mjs`, `eval.mjs`, `feedback.mjs` |
| `evals/` | Benchmark cases, fixtures, results, history |

## Secrets and config

Secrets (Cloudflare, `wrangler secret put`): `TELEGRAM_BOT_TOKEN`,
`TELEGRAM_WEBHOOK_SECRET`, `GEMINI_API_KEY`, `GROQ_API_KEY` (optional),
`TAVILY_API_KEY` (optional). Locally they live in `.dev.vars` (gitignored).

GitHub Actions secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` (deploy),
`EVAL_SECRET` (weekly benchmark; same value as `TELEGRAM_WEBHOOK_SECRET`).

Non-secret config is in `wrangler.toml` (`[vars]`): timezone, Gemini model list,
Workers AI model, allowlist.
