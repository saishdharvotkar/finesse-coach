# 0009: Plain coach DM; topics only in crew groups

- **Status:** Accepted (supersedes an experiment with topics in the DM)
- **Date:** 2026-11-14

## Context
The owner wanted a topic-style layout. Telegram topics are visible to every group
member, so a private per-person topic inside the group isn't possible. Bot DMs can
have topics ("threaded mode"); we tried Coach / Food Log / Check-ins / My Plan.

## Decision
Turn threaded mode off: the coach DM is one plain chat. Topics live in crew groups
(`# General`, `🏃 Workouts`, `📊 Weekly Recap`), created by the bot on `/setup`.
Replies go back to the topic a message came from.

## Consequences
- One place to talk to the coach; no tab-hopping.
- Group and DM sit side by side (chat folder), not nested.
