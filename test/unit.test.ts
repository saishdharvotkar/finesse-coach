import { describe, expect, it } from "vitest";
import { chunk, toTelegramHtml } from "../src/format";
import { toContents } from "../src/coach";
import { dailyCounter, foodDetails } from "../src/food";
import { garminSummary, readiness } from "../src/summary";
import { addDays, localNow } from "../src/time";
import { findUrls, wantsSearch } from "../src/tools";
import { toJsonSchema } from "../src/workers-ai";
import { formatMemories } from "../src/memory";
import { daysTrained, publicPost, workoutDetailText } from "../src/workouts";

describe("findUrls", () => {
  it("finds links, strips trailing punctuation, dedupes and caps at two", () => {
    expect(findUrls("try https://a.com/x, and https://b.com/y). also https://a.com/x and https://c.com")).toEqual([
      "https://a.com/x",
      "https://b.com/y",
    ]);
  });
});

describe("wantsSearch", () => {
  it("searches for clear web requests", () => {
    expect(wantsSearch("can you find me some lentil recipes")).toBe(true);
    expect(wantsSearch("any tiktok meal prep ideas?")).toBe(true);
  });
  it("doesn't search for normal coaching questions", () => {
    expect(wantsSearch("how did I sleep last night?")).toBe(false);
    expect(wantsSearch("70.4 this morning")).toBe(false);
  });
});

describe("toJsonSchema", () => {
  it("lowercases types and turns nullable into anyOf null", () => {
    expect(
      toJsonSchema({
        type: "OBJECT",
        properties: { reply: { type: "STRING" }, weight_kg: { type: "NUMBER", nullable: true } },
        required: ["reply"],
      }),
    ).toEqual({
      type: "object",
      required: ["reply"],
      properties: { reply: { type: "string" }, weight_kg: { anyOf: [{ type: "number" }, { type: "null" }] } },
    });
  });
});

describe("toTelegramHtml", () => {
  it("escapes HTML and converts bold, bullets and headings", () => {
    expect(toTelegramHtml("## Today\n- **HRV 59** < 62 & fine")).toBe("<b>Today</b>\n• <b>HRV 59</b> &lt; 62 &amp; fine");
  });
  it("does not turn bold markers into bullets", () => {
    expect(toTelegramHtml("**Go** run")).toBe("<b>Go</b> run");
  });
});

describe("chunk", () => {
  it("splits long text on line breaks under the limit", () => {
    const parts = chunk(`${"a".repeat(30)}\n${"b".repeat(30)}`, 40);
    expect(parts).toEqual(["a".repeat(30), "b".repeat(30)]);
  });
});

describe("time", () => {
  it("gives the Sydney date for a UTC instant that is already tomorrow there", () => {
    expect(localNow("Australia/Sydney", new Date("2026-11-13T14:00:00Z")).date).toBe("2026-11-14");
  });
  it("adds days across month ends", () => {
    expect(addDays("2026-11-30", 1)).toBe("2026-12-01");
  });
});

describe("readiness", () => {
  const base = [
    { id: "2026-11-10", restingHR: 52, hrv: 55, sleepSecs: 7 * 3600 },
    { id: "2026-11-11", restingHR: 52, hrv: 53, sleepSecs: 7 * 3600 },
    { id: "2026-11-12", restingHR: 54, hrv: 51, sleepSecs: 7 * 3600 },
  ];
  it("says go when last night is normal", () => {
    expect(readiness([...base, { id: "2026-11-13", restingHR: 51, hrv: 58, sleepSecs: 7.2 * 3600 }], "2026-11-13").verdict).toBe("✅ go");
  });
  it("flags an easy day for short sleep alone", () => {
    expect(readiness([...base, { id: "2026-11-13", restingHR: 52, hrv: 53, sleepSecs: 5.5 * 3600 }], "2026-11-13").verdict).toContain("short sleep");
  });
  it("says rest when HRV is low and resting HR is high together", () => {
    expect(readiness([...base, { id: "2026-11-13", restingHR: 60, hrv: 38, sleepSecs: 7 * 3600 }], "2026-11-13").verdict).toContain("🛑");
  });
  it("reports unsynced data instead of guessing", () => {
    expect(readiness(base, "2026-11-13").verdict).toContain("hasn't synced");
  });
});

describe("toContents", () => {
  it("drops leading model turns and merges same-side turns", () => {
    expect(
      toContents([
        { role: "model", content: "morning brief" },
        { role: "user", content: "a" },
        { role: "user", content: "b" },
        { role: "model", content: "c" },
      ]),
    ).toEqual([
      { role: "user", parts: [{ text: "a" }, { text: "b" }] },
      { role: "model", parts: [{ text: "c" }] },
    ]);
  });
});

describe("garminSummary", () => {
  it("includes readiness, newest wellness first, and run pace", () => {
    const text = garminSummary(
      [
        { id: "2026-11-12", restingHR: 55, hrv: 50, sleepSecs: 22800 },
        { id: "2026-11-13", restingHR: 49, hrv: 59, sleepSecs: 25200 },
      ],
      [
        {
          id: "i1",
          start_date_local: "2026-11-13T09:02:54",
          type: "Run",
          name: "Sydney Running",
          distance: 3423.77,
          moving_time: 1455,
          average_heartrate: 148,
          max_heartrate: 161,
          icu_hr_zone_times: [1060, 397, 0, 0, 0, 0, 0],
        },
      ],
      { today: "2026-11-13", weekdayIndex: 4, wellnessDays: 7, activityDays: 10 },
    );
    expect(text).toContain("HRV: 59 ms vs baseline 50 (+9)");
    expect(text).toContain("Resting HR: 49 vs baseline 55 (-6)");
    expect(text).toContain("Verdict: ✅ go");
    expect(text).toContain("This week (since Monday 2026-11-09): 1 sessions, running 3.4 km over 1 runs");
    expect(text.indexOf("2026-11-13: 49")).toBeLessThan(text.indexOf("2026-11-12: 55"));
    expect(text).toContain("3.4 km, 24 min, 7:05/km, avg HR 148 (max 161), HR zones % 73/27/0/0/0/0/0");
  });
});

describe("dailyCounter", () => {
  const t = { sat_fat_g: 20, fibre_g: 10, kcal: 2100, protein_g: 120 };
  const meal = (verdict: string, sat: number, fibre: number) => ({
    description: "x",
    kcal: 500,
    sat_fat_g: sat,
    fibre_g: fibre,
    protein_g: 30,
    verdict,
  });
  it("shows a dot per meal and bars without numbers", () => {
    expect(dailyCounter([meal("green", 4, 6), meal("amber", 4, 2)], t)).toBe(
      "Today 🟢🟡 · Sat fat budget ▰▰▱▱▱ · Fibre goal ▰▰▰▰▱",
    );
  });
  it("warns when saturated fat is nearly used or over, and ticks fibre when done", () => {
    expect(dailyCounter([meal("red", 17, 11)], t)).toContain("🟡 nearly used");
    expect(dailyCounter([meal("red", 25, 11)], t)).toContain("▰▰▰▰▰ 🔴 over");
    expect(dailyCounter([meal("green", 2, 11)], t)).toContain("Fibre goal ▰▰▰▰▰ ✅");
  });
  it("lists the actual numbers in the details view", () => {
    expect(foodDetails([meal("green", 4, 6)], t)).toContain("sat fat 4 of 20 g");
  });
});

describe("workout posts", () => {
  const runAct = {
    id: "i1",
    start_date_local: "2026-11-13T09:02:54",
    type: "Run",
    name: "Sydney Running",
    distance: 3423.77,
    moving_time: 1455,
    average_heartrate: 148,
    max_heartrate: 161,
    average_cadence: 83.8,
    icu_hr_zone_times: [1060, 397, 0, 0, 0, 0, 0],
  };
  it("writes a short public post with the weekly count", () => {
    expect(publicPost("Saish", runAct, 2, 3)).toBe("🏃 **Saish** ran **3.4 km** · 24:15 · 7:05/km · avg HR 148\n**2/3** this week");
    expect(publicPost("Saish", runAct, 3, 3)).toContain("**3/3** this week ✅");
  });
  it("counts distinct training days since Monday", () => {
    const acts = [
      { ...runAct, start_date_local: "2026-11-09T07:00:00" },
      { ...runAct, start_date_local: "2026-11-09T12:00:00" },
      { ...runAct, start_date_local: "2026-11-13T09:00:00" },
      { ...runAct, start_date_local: "2026-11-08T09:00:00" },
    ];
    expect(daysTrained(acts, "2026-11-13", "Friday")).toBe(2);
  });
  it("gives the coach laps, zones, cadence and drift", () => {
    const text = workoutDetailText({
      ...runAct,
      icu_intervals: [
        { distance: 1000, moving_time: 403, average_heartrate: 138, max_heartrate: 149 },
        { distance: 1000, moving_time: 412, average_heartrate: 147, max_heartrate: 157 },
        { distance: 1000, moving_time: 461, average_heartrate: 152, max_heartrate: 159 },
        { distance: 420, moving_time: 186, average_heartrate: 154, max_heartrate: 161 },
      ],
    });
    expect(text).toContain("cadence 168 spm");
    expect(text).toContain("Z1 73%, Z2 27%");
    expect(text).toContain("- 1: 1.00 km, 6:43, 6:43/km, HR 138/149");
    expect(text).toContain("143 → 153 bpm");
  });
});

describe("memory", () => {
  it("shows memories with ids so the model can update or forget them", () => {
    expect(formatMemories([{ id: 7, kind: "goal", content: "69 kg by 31 Dec", updated_at: "x" }])).toBe("- [#7 goal] 69 kg by 31 Dec");
    expect(formatMemories([])).toBe("- nothing yet");
  });
});
