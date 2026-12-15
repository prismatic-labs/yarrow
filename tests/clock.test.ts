import { describe, expect, it } from "vitest";
import { applyClockOverride, watchFromLog } from "../scripts/lib/clock.mjs";

const base = { days: 60, from: "2026-12-10", checked: "2026-12-14", happened: false, text: "No cyber attack has been reported cutting UK water, food or power supplies since the warning." };

describe("the 60-day clock's last check", () => {
  it("keeps the committed answer when no repository variables are set", () => {
    expect(applyClockOverride(base, {})).toEqual(base);
  });
  it("takes the check time from the repository variables", () => {
    const w = applyClockOverride(base, { CLOCK_CHECKED: "2026-12-20T09:30Z", CLOCK_HAPPENED: "false" });
    expect(w.checked).toBe("2026-12-20T09:30Z");
    expect(w.happened).toBe(false);
    expect(w.text).toBe(base.text);
  });
  it("records that it happened, with what happened", () => {
    const w = applyClockOverride(base, { CLOCK_CHECKED: "2026-12-21", CLOCK_HAPPENED: "true", CLOCK_TEXT: "A cyber attack cut water to part of a UK city." });
    expect(w.happened).toBe(true);
    expect(w.text).toContain("cut water");
  });
  it("refuses a malformed date, a date before the warning, or 'happened' without a sentence", () => {
    expect(() => applyClockOverride(base, { CLOCK_CHECKED: "20 December" })).toThrow();
    expect(() => applyClockOverride(base, { CLOCK_CHECKED: "2026-12-01" })).toThrow();
    expect(() => applyClockOverride(base, { CLOCK_HAPPENED: "yes" })).toThrow();
    expect(() => applyClockOverride(base, { CLOCK_HAPPENED: "true" })).toThrow();
  });
});

describe("the clock and the daily log", () => {
  const entry = { checked: "2026-12-16T09:00Z", happened: false, summary: "Nothing new was found in the second check." };
  it("takes its answer from the newest entry", () => {
    expect(watchFromLog(base, [entry])).toEqual({ ...base, checked: entry.checked, happened: false, text: entry.summary });
  });
  it("ignores repository variables left over from an earlier check", () => {
    const w = applyClockOverride(watchFromLog(base, [entry]), { CLOCK_CHECKED: "2026-12-15T13:54Z", CLOCK_HAPPENED: "false", CLOCK_TEXT: "Yesterday's text." });
    expect(w.checked).toBe(entry.checked);
    expect(w.text).toBe(entry.summary);
  });
  it("lets a later check in the repository variables win", () => {
    expect(applyClockOverride(watchFromLog(base, [entry]), { CLOCK_CHECKED: "2026-12-16T18:00Z" }).checked).toBe("2026-12-16T18:00Z");
  });
});
