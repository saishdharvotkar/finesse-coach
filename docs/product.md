# Product

## What it is

A personal AI health and fitness coach that lives in Telegram. Each person gets a
**private 1:1 coach** that knows their goals, lab results, plan and live Garmin
data. Friends (or a partner) can also share a **crew group** where workouts are
posted and streaks are visible.

It was built for one person first (the owner, working on lowering LDL
cholesterol, reaching a goal weight, and running more after a fibula stress
reaction), with the intent to open it to a small group of friends.

Inspired by [Finesse](https://github.com/renzoventura/finesse), a Discord bot
for crew accountability. This project keeps the crew idea and adds the private
coach.

## Jobs the coach does

| Job | How |
|---|---|
| Food | Rate a meal photo or description with a traffic light 🟢🟡🔴, log it, keep a daily counter |
| Readiness | Morning check-in once last night's sleep syncs: sleep, HRV, resting HR, verdict, today's session |
| Training | Answer "should I train", keep easy runs easy, respect injury history and illness ("neck check") |
| Workouts | New activity → short public post in the crew group + private in-depth breakdown in the DM |
| Meal prep | Search the web, read recipe links and TikTok captions, transcribe saved videos, adapt recipes to the person's targets |
| Logging | Weigh-ins and meals |
| Memory | Lasting facts per person (preferences, goals, injuries, schedule) it adds, updates and forgets; `/memory` and `/forget` to see and control it |
| Weekly | Sunday 20:00: a curated weekly review in each person's DM (also kept as memory) and a short code-built recap in each crew group |

## How it should sound

- **Short.** 2–6 lines by default. Answer first, then why, then one action.
- **Uses their numbers.** "HRV 41 vs your usual 55", not "your recovery is low".
- **Tone is per person.** The owner asked for blunt. Others may want gentler; tone
  lives in each person's personal coach rules, not in code.
- **Food replies don't drown people in numbers.** A colour, one line of why, one
  swap, and a code-generated counter line. Numbers on request (`/food` or
  "details"). See [decision 0007](decisions/0007-traffic-light-food-replies.md).
- **Honest about gaps.** If data hasn't synced or isn't visible, say so. Never
  invent numbers. This is the most common failure of other AI coaches (see
  [`evals.md`](evals.md)).
- **Not a doctor.** No advice on starting, stopping or changing medication or
  supplements; red flags (chest pain, fainting, bone pain) → see a doctor.

## Private vs shared

| | Crew group | Private coach DM |
|---|---|---|
| Workouts (type, distance, time, pace, avg HR) and weekly count | ✅ | ✅ |
| Sleep, HRV, readiness | ❌ | ✅ |
| Food, weight, lab results, plan | ❌ | ✅ |

The bot only reacts to `/setup` in groups and ignores (never stores) normal group
chat.

## Telegram layout

- **Crew group** with Topics: `# General` (banter), `🏃 Workouts` (bot posts),
  `📊 Weekly Recap` (Sunday crew recap).
- **Coach DM**: one plain chat (no topics; tried and dropped, see
  [decision 0009](decisions/0009-plain-dm-topics-only-in-groups.md)).
- Users can put both in a Telegram folder called "Finesse".

## Onboarding (planned)

Not built yet; the owner was set up by hand. The agreed plan:

1. Join-request invite link to the crew group → bot DMs the person (Telegram
   allows this for join requests) → consent and 4 quick questions → bot approves
   them into the group.
2. First value within 3 minutes ("send me your next meal").
3. Link Intervals.icu (optional; key pasted in the DM and deleted by the bot).
4. Profile builds up over the first week, one question a day, including lab
   results from a photo or PDF.
5. Per-group sharing settings; `/privacy` and `/forget`.
