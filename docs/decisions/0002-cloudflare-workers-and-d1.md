# 0002: Cloudflare Workers + D1, webhook-driven

- **Status:** Accepted
- **Date:** 2026-11-13

## Context
Finesse ran as an always-on Node process on Railway and went down when the trial
ended (around 19 Oct 2026). Hosting must be free and survive without anyone
babysitting it.

## Decision
Run the bot as a Cloudflare Worker. Telegram pushes updates to a webhook; the
Worker answers immediately and does the slow work in `ctx.waitUntil`. State lives
in D1 (SQLite). Scheduled work (morning check-ins, workout posts) uses a
15-minute Cron Trigger. GitHub Actions deploys on push to `main`.

## Alternatives considered
- **Railway / Fly / Render:** always-on costs money after trials.
- **Oracle Cloud free VM:** free but a server to maintain.
- **Supabase Edge Functions:** viable fallback (more CPU headroom), but would split
  hosting and data across two platforms.

## Consequences
- About 30 s of work per update after responding, and a small CPU budget per
  request on the free plan: keep work I/O-bound, pick small photo sizes, and keep
  prompts lean.
- No long-lived connections, so anything needing a gateway (e.g. Discord) is out.
