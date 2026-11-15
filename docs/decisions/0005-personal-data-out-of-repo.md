# 0005: Personal health data stays out of the repo

- **Status:** Accepted
- **Date:** 2026-11-13

## Context
The repo is shared with collaborators. The coach depends on very personal data:
lab results, medications, family history, weight, food habits.

## Decision
General coaching rules live in code (`src/prompt.ts`). Each person's profile, labs,
plan and personal coach rules live in D1 `documents`, loaded from a private folder
on the owner's machine with `scripts/seed.mjs` (the original PDF of lab results is
never stored; only the values). Secrets live in Cloudflare secrets and a gitignored
`.dev.vars`.

## Consequences
- Updating someone's profile currently means editing their files and re-seeding;
  onboarding and memory (planned) should let the coach update these itself.
- Exception to resolve: the benchmark's judge prompt and some case expectations
  describe the owner (see 0010).
