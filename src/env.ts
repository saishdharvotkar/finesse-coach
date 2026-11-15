export interface Env {
  DB: D1Database;
  /** Workers AI binding, the free fallback model. */
  AI: Ai;
  /** e.g. @cf/meta/llama-4-scout-17b-16e-instruct */
  WORKERS_AI_MODEL: string;
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_WEBHOOK_SECRET: string;
  GEMINI_API_KEY: string;
  /** Optional: Groq free tier, used as the second step in routes.ts when set. */
  GROQ_API_KEY?: string;
  /** Optional: Tavily web search and page reading (free ~1,000 credits a month). */
  TAVILY_API_KEY?: string;
  /** Primary model, e.g. gemini-3.8-flash. */
  GEMINI_MODEL: string;
  /** Comma-separated models to try when the primary is overloaded. */
  GEMINI_FALLBACK_MODELS: string;
  /** Comma-separated Telegram user ids allowed to use the bot. */
  ALLOWED_TELEGRAM_IDS: string;
  /** IANA timezone for dates, the morning brief and "today". */
  COACH_TZ: string;
}
