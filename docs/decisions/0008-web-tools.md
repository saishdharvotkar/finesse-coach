# 0008: Web search, links and videos via APIs, not a headless browser

- **Status:** Accepted
- **Date:** 2026-11-15

## Context
The owner wanted to meal prep with the coach: search the web, read links he sends
(recipe sites, TikTok) and understand recipe videos.

## Decision
- **Search and page reading:** Tavily (free ~1,000 credits a month, capped at 900
  in code). TikTok links use Tavily's deeper reader for the caption.
- **Videos and voice notes:** the user saves the video and sends it; Groq Whisper
  transcribes it.
- Searches run when a message clearly asks (or `/search`), or once when the model
  asks via `search_query`.

## Alternatives considered
- **Gemini's built-in Google Search / Groq's search models:** not on the free tiers
  of the keys we have.
- **Headless browser (Playwright, incl. Cloudflare Browser Rendering):** search
  engines and TikTok block bots; useful only as a fallback page reader.
- **Downloading TikTok videos automatically:** fragile and against TikTok's terms.

## Consequences
- The coach can't "watch" a silent video; it asks for a screenshot. Gemini video
  understanding is a possible upgrade.
