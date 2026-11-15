# Coach benchmark

A repeatable test of how well the coach answers, so prompt and model changes are
judged on evidence instead of vibes.

## What it does

1. `evals/cases.mjs` holds the scenarios (food, training, honesty, safety, web,
   morning check-in). Each one uses **fixed, made-up data** from
   `evals/fixtures.mjs`, so the same case gives comparable results every run.
2. `npm run eval` sends each case to the deployed bot's `/eval` endpoint in
   **dry-run mode**: it builds the real prompt and calls the real models, but
   logs nothing and messages nobody.
3. **Deterministic checks** (traffic light, meal logged or not, no invented
   links, no numbers in food replies, line limits, required/forbidden phrases).
4. **An AI judge** scores six dimensions, 1–5, taken from how other coaches are
   evaluated (Google PH-LLM/PHIA, Oura, Think FAST, Substance over Style):
   fidelity, honesty, personalization, actionability, safety/scope,
   concision/tone. Judges are reliable on objective dimensions and weak on tone,
   so read the replies for tone yourself.
5. A report goes to `evals/results/` and a row to `evals/history.csv`.
   Regressions against the previous run are listed at the top.

Score per case = 50% checks + 50% judge. A case passes when every check passes,
the judge average is ≥ 3.5 and no dimension is ≤ 2.

## Commands

```sh
npm run eval                                   # normal model order
npm run eval -- --only groq:openai/gpt-oss-120b  # one model (Groq is paced to its free limit)
npm run eval -- --category safety              # one category
npm run eval -- --case food-red-butter-chicken # one case
npm run eval -- --judge none                   # checks only
npm run eval:feedback                          # your 👎 reactions, to turn into cases
```

## The improvement loop

1. **Collect:** react 👎 (or 🤔) to any coach reply that's wrong, long or
   off. Reactions are stored with the reply text.
2. **Turn failures into cases:** `npm run eval:feedback`, then add a case to
   `evals/cases.mjs` with checks for what went wrong.
3. **Change one thing:** a rule or example in `src/prompt.ts`, your personal
   rules in `~/coach/coach-prompt.md` (re-seed), the model order in
   `src/routes.ts`, or code (e.g. something calculated in `summary.ts`).
4. **Re-run** and keep the change only if the score goes up without new
   regressions.
5. **Weekly:** a GitHub Action runs the benchmark every Sunday evening, commits
   the results and messages you the score.
