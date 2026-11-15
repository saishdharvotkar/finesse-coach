# 0010: A benchmark with deterministic checks and an AI judge

- **Status:** Accepted
- **Date:** 2026-11-15

## Context
Prompt and model changes were being judged by eye on one or two examples. The first
measured fixes showed that improving one case often breaks another, and that single
runs are noisy.

## Decision
A benchmark (`evals/`, `scripts/eval.mjs`, see `docs/evals.md`): scenarios with
fixed fixtures, run against the deployed bot in dry-run mode, scored 50% on
deterministic checks and 50% by an AI judge on six dimensions (fidelity, honesty,
personalization, actionability, safety/scope, concision/tone). The judge is given
the real data the bot had. `--repeat` averages runs. A weekly GitHub Action runs it
and commits the results as a log (see 0013). Reactions on real replies are stored so 👎 replies become
cases.

## Consequences
- Every change can be compared on evidence; regressions are listed.
- The judge is reliable on objective dimensions and weak on tone; people should
  still read failing replies.
- Free-tier quotas limit how often and how wide it can run.
- **Open issue:** the judge prompt and case expectations describe the owner (goals,
  injury, LDL), which conflicts with 0005. Option: move the persona into a gitignored
  file the runner reads.
