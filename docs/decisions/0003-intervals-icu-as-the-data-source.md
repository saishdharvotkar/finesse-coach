# 0003: Intervals.icu as the wearable data source

- **Status:** Accepted
- **Date:** 2026-11-12

## Context
The coach needs workouts and daily wellness (sleep, HRV, resting HR, VO2 max).
Garmin has no free personal API, and unofficial Garmin login libraries break when
Garmin changes its sign-in.

## Decision
Users connect their watch to Intervals.icu (free), with wellness sync on, and give
the bot their Intervals API key. The bot reads `wellness` and `activities` (and
activity detail with laps) from Intervals. This also covers Amazfit, Strava and
Apple Watch (via HealthFit or Strava), as Finesse found.

## Alternatives considered
- **Garmin Health API:** needs business approval.
- **python-garminconnect / Garmin MCP servers:** unofficial, credential handling,
  fragile.

## Consequences
- An extra account per user, and data arrives only after the watch → Garmin →
  Intervals sync (the morning check-in polls for it).
- API keys are stored in D1; before onboarding friends, prefer Intervals OAuth.
