# 0001: Telegram as the platform

- **Status:** Accepted
- **Date:** 2026-11-13

## Context
The coach needs a private 1:1 chat per person *and* a shared crew group, on phones,
with photos, voice and notifications, for free. Friends mostly use WhatsApp; the
original Finesse bot used Discord.

## Decision
Use a Telegram bot: one private chat per person for coaching, and crew groups
(with Topics) for workout posts and streaks. Users can put both in a "Finesse"
chat folder.

## Alternatives considered
- **WhatsApp (official Cloud API):** 1:1 works, but bots can't post in normal groups
  (Groups API needs a verified Official Business Account and caps at 8 people), and
  messages the bot starts cost money. The unofficial route (Baileys) breaks the
  terms of service and risks bans.
- **Discord:** private channels per person in one sidebar would be the exact layout,
  but natural chat needs an always-on gateway connection, which means paid hosting.
  That's what broke Finesse (Railway trial ended).
- **Own web app:** full control, but we'd rebuild login, chat, groups and push
  notifications (unreliable on iPhone web apps). Revisit later as a Telegram Mini App,
  which reuses Telegram login and notifications.
- **Slack, Messenger, Signal, iMessage, LINE, Viber:** work-feel, no group bots, no
  bot API, or paid.

## Consequences
- Everyone needs Telegram installed.
- The DM can't sit "inside" the group in Telegram's UI; a chat folder is the
  workaround (see 0009).
