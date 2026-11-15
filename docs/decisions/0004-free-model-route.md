# 0004: A free multi-provider model route

- **Status:** Accepted
- **Date:** 2026-11-15

## Context
Everything must be free. Gemini's free tier is the strongest free option but was
often overloaded (503s, hangs) and has small daily caps; one hung call cost a whole
reply. The owner's work Claude login can't power a bot (no API key) and work API
keys shouldn't carry personal health data.

## Decision
A route per kind of message, defined in one place (`src/routes.ts`) and run by
`src/llm.ts`:
Gemini (races its model list in pairs) → Groq (GPT-OSS 120B for text, Qwen 3.8 for
photos) → Workers AI (Llama 4 Scout). Rules: per-step timeouts, a total budget, a
cooldown after rate limits, invalid JSON counts as a failure, non-first answers are
labelled "(backup: …)", and every attempt is logged in `llm_calls`.

## Alternatives considered
- **Paid Claude Haiku (personal key):** under ~$1/month and more reliable; declined
  for now to stay free. Easy to add as a step.
- **OpenRouter free models:** ~50 requests/day without credit and variable privacy;
  possible last resort.
- **Mistral free tier:** trains on inputs. **GitHub Models:** input limit too small.

## Consequences
- Answer quality varies by which step answered; the benchmark measures each step.
- Gemini's free tier may use inputs to improve Google's models. Groq and Workers AI
  don't train on inputs.
- Groq's ~8k tokens/minute limit caps prompt size (see 0006 and `CONTEXT`).
