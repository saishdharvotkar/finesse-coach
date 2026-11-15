# 0006: Calculate numbers in code, let the model explain

- **Status:** Accepted
- **Date:** 2026-11-15

## Context
Smaller fallback models got arithmetic and comparisons wrong (HRV vs baseline,
weekly km), and research on other coaches shows invented or misread numbers are the
most common failure.

## Decision
The code calculates and labels everything numeric that the coach states:
readiness (last night vs baselines with a ✅/⚠️/🛑 verdict and an explicit
"NOT SYNCED" when data is missing), weekly training totals, food totals and the
daily counter, workout laps, zones and heart-rate drift. The prompt tells the model
to use these as given.

## Consequences
- Answers are consistent across models, and the benchmark can check them.
- Thresholds (HRV −10, resting HR +5, sleep < 6 h) are in code
  (`src/summary.ts`), not per person yet.
