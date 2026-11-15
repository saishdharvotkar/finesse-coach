# 0012: Long-term memory per person

- **Status:** Accepted
- **Date:** 2026-11-15

## Context
The coach forgot anything older than its last 10 messages and 30-day notes. Notes
couldn't be updated or removed, so they went stale and duplicated ("goal 69 kg"
next to "goal 68 kg"). Profile documents only change by re-seeding. Food was only
visible for today, so patterns across weeks were invisible.

## Decision
Two layers, both keyed by Telegram id so nobody can see or change anyone else's:

1. **Memories** (`memories` table): lasting facts, each with a kind (goal,
   preference, health, injury, schedule, habit, equipment, people, other). The
   model returns `memory` operations in its JSON (`add`, `update` by id, `forget`
   by id, at most 2 a turn); the code applies them scoped to the user and skips
   exact duplicates. The 30 most recently updated are in every prompt with their
   ids. Old notes were migrated in.
2. **Weekly summaries** (`weekly_summaries`): Sunday 20:00 local, the code totals
   the week (sessions, running km, cap breaks, sleep/HRV averages, 🟢🟡🔴 meals,
   saturated-fat days, weight change, memory changes) and the model writes a 4–6
   line summary. (Since 0013 this is a curated review that is also sent to the
   person.) The last 4 are in text, brief and workout prompts.

People control it: `/memory` lists memories, `/forget <id>` or `/forget all`
removes them, `/week` shows the week so far.

## Alternatives considered
- **Bigger chat history:** expensive in tokens and still forgets.
- **Embedding search over all history:** better recall at scale, but needs a
  vector store and is overkill for a handful of users. Revisit if memories outgrow
  ~30.
- **Letting the model rewrite the profile document:** risky (silent loss of lab
  values); memories are additive and reversible instead.

## Consequences
- ~600–900 more prompt tokens; text messages now get 5 days of wellness and 7 days
  of activities (was 7 and 10) to stay under Groq's free limit.
- Memory quality depends on the model following the rules (no one-off events, no
  duplicates); the benchmark's `memory` cases measure it.
- Old `notes` table is no longer written.
