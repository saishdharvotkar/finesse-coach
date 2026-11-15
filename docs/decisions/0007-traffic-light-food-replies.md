# 0007: Traffic-light food replies with a code-calculated counter

- **Status:** Accepted
- **Date:** 2026-11-15

## Context
Replies listing kcal and grams of saturated fat for every meal felt intense. Other
apps keep food feedback simple (Noom's colours), and AI summaries get criticised for
repeating numbers people can already see (Strava). Photo-based estimates are also
inaccurate, especially for fat.

## Decision
Food replies: 🟢/🟡/🔴, the dish, one line of why, one swap or next step, no
numbers unless asked. The model still fills numeric estimates in the `meal` field;
the code adds a one-line counter under logged meals (a dot per meal, saturated fat
as a budget bar, fibre as a goal bar). `/food` or "details" shows the numbers. Code
guards: recipe ideas from links/searches and "should I…?" questions aren't logged;
requested numbers are added from the logged estimate; a wrong first emoji on a
logged meal is corrected.

## Consequences
- Food uses only 🟢🟡🔴; ✅⚠️🛑 are for training and readiness.
- Targets are per person (`state` key `targets:<user>`).
