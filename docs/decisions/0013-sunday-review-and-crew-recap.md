# 0013: Sunday review for each person, crew recap for each group

- **Status:** Accepted
- **Date:** 2026-11-15

## Context
The Sunday 20:00 weekly summary (0012) was stored silently as memory, and the
weekly benchmark messaged the owner, which mixed "building the bot" with "being
coached". The owner wanted the Sunday message to be about the person's week, and a
light group-level view of how the crew is going.

## Decision
Sunday 20:00 local (cron, once per week, guarded in D1):
- **Each person** gets a coach-curated weekly review in their DM: headline,
  training, food, recovery, weight, and a focus for next week. The code totals the
  week; the model writes it from those numbers only. The same text is stored in
  `weekly_summaries` as memory.
- **Each crew group** gets a recap in its 📊 Weekly Recap topic: per member, days
  trained against the group's weekly target, sessions and running km; crew totals;
  everyone-hit-target and most-days lines. **Built by code, no model call**, and
  workout data only (no food, weight or recovery).
- The **weekly benchmark** (Sunday 21:00) runs and commits its results as a log;
  it messages no one.

Previews: `/week` in the DM, `/recap` in a group (approved admins).

## Consequences
- The review is the one unprompted message besides the morning check-in and
  workout breakdowns; keep it short to avoid notification fatigue.
- No streak history yet: the recap covers this week only. Streaks (consecutive
  weeks on target) need a per-week record per member.
