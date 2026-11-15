# Finesse Coach docs

Start here if you're new to the project, human or LLM. These docs explain **how the
system works and why it's built this way**, so you can change it without
re-deciding things that were already settled.

## Read in this order

1. [`product.md`](product.md): what the coach is for, who uses it, how it should
   sound, what's private and what's shared.
2. [`architecture.md`](architecture.md): the moving parts, how a message flows
   through them, the data model and where things live in the code.
3. [`evals.md`](evals.md): the benchmark and the **AI judge**: how coach quality
   is measured, how to run it, how to add cases, and the judge's limits.
4. [`decisions/`](decisions/): one short record per significant decision
   (context, decision, consequences). Read the ones that touch the area you're
   changing.

## Rules for changing things

- **Don't commit personal health data.** Profiles, lab results, plans and personal
  coach rules live in the database, loaded from a private folder with
  `scripts/seed.mjs`. See [decision 0005](decisions/0005-personal-data-out-of-repo.md).
- **Run the benchmark before and after a prompt or model change**
  (`npm run eval -- --repeat 2`). Keep a change only if the score holds or improves
  with no new regressions. See [`evals.md`](evals.md).
- **Numbers the coach states should be calculated in code** where possible
  (readiness, totals, counters), not left to the model. See
  [decision 0006](decisions/0006-calculate-numbers-in-code.md).
- **The model order lives in `src/routes.ts` only.** Change it there.
- **A new decision gets a new file** in `decisions/` (copy the template). Don't
  rewrite old ones. If a decision is reversed, add a new record that supersedes it
  and mark the old one "Superseded by …".

## Decision records

| # | Decision |
|---|---|
| [0001](decisions/0001-telegram-as-the-platform.md) | Telegram as the platform |
| [0002](decisions/0002-cloudflare-workers-and-d1.md) | Cloudflare Workers + D1, webhook-driven |
| [0003](decisions/0003-intervals-icu-as-the-data-source.md) | Intervals.icu as the wearable data source |
| [0004](decisions/0004-free-model-route.md) | A free multi-provider model route |
| [0005](decisions/0005-personal-data-out-of-repo.md) | Personal health data stays out of the repo |
| [0006](decisions/0006-calculate-numbers-in-code.md) | Calculate numbers in code, let the model explain |
| [0007](decisions/0007-traffic-light-food-replies.md) | Traffic-light food replies with a code-calculated counter |
| [0008](decisions/0008-web-tools.md) | Web search, links and videos via APIs, not a headless browser |
| [0009](decisions/0009-plain-dm-topics-only-in-groups.md) | Plain coach DM; topics only in crew groups |
| [0010](decisions/0010-benchmark-with-ai-judge.md) | A benchmark with deterministic checks and an AI judge |
| [0011](decisions/0011-workout-posts.md) | Workout posts: short in the group, in-depth in the DM |
| [0012](decisions/0012-long-term-memory.md) | Long-term memory per person |
| [0013](decisions/0013-sunday-review-and-crew-recap.md) | Sunday review for each person, crew recap for each group |
