import { describe, expect, it } from "vitest";
import { chunk, toTelegramHtml } from "../src/format";
import { garminSummary } from "../src/summary";
import { addDays, localNow } from "../src/time";
import { toJsonSchema } from "../src/workers-ai";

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

describe("garminSummary", () => {
  it("includes baselines, newest wellness first, and run pace", () => {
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
    );
    expect(text).toContain("HRV 55 ms, resting HR 52, sleep 6.7 h");
    expect(text.indexOf("2026-11-13: 49")).toBeLessThan(text.indexOf("2026-11-12: 55"));
    expect(text).toContain("3.4 km, 24 min, 7:05/km, avg HR 148 (max 161), HR zones % 73/27/0/0/0/0/0");
  });
});
