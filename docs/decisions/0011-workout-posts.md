# 0011: Workout posts: short in the group, in-depth in the DM

- **Status:** Accepted
- **Date:** 2026-11-15

## Context
Finesse's best feature was announcing workouts in the crew channel. The coach can
add a private, personal analysis.

## Decision
On the 15-minute cron, new Intervals activities are announced once
(`posted_activities`): a short public post in each crew group the person is in
(🏃 Workouts topic) with distance, time, pace, average HR and the weekly count; and
a private breakdown in the DM from laps, zones, cadence and heart-rate drift
calculated in code. Only activities that start after the bot first checked are
announced, so linking doesn't post a backlog.

## Consequences
- Public posts contain workout stats only (no HRV, food or weight).
- Up to two activities per person per tick; failures are retried next tick.
