import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, calculationText, hasModelQuery, settingsFromQuery, settingsToQuery } from "../src/lib/share";

const SCOPES = ["ring", "west", "east"];

describe("route 04 settings in the link", () => {
  it("round-trips the settings through the query string", () => {
    const s = { scope: "west", approvedShare: 0.5, proposedShare: 0.2, utilisation: 0.62, pue: 1.33 };
    expect(settingsFromQuery(settingsToQuery(s), SCOPES)).toEqual(s);
  });
  it("reads the way the sliders do", () => {
    expect(settingsToQuery({ scope: "ring", approvedShare: 1, proposedShare: 0, utilisation: 0.55, pue: 1.4 })).toBe("area=ring&approved=100&proposed=0&util=55&pue=1.40");
  });
  it("falls back to the defaults for missing, unknown or broken values", () => {
    expect(settingsFromQuery("area=mars&approved=abc", SCOPES)).toEqual(DEFAULT_SETTINGS);
    expect(settingsFromQuery("", SCOPES)).toEqual(DEFAULT_SETTINGS);
  });
  it("clamps and snaps values to what the sliders allow", () => {
    const s = settingsFromQuery("approved=103&proposed=-20&util=99&pue=9", SCOPES);
    expect(s.approvedShare).toBe(1);
    expect(s.proposedShare).toBe(0);
    expect(s.utilisation).toBe(0.7);
    expect(s.pue).toBe(1.6);
    expect(settingsFromQuery("approved=47", SCOPES).approvedShare).toBe(0.45);
  });
  it("only treats a link as carrying settings when it names one", () => {
    expect(hasModelQuery("impact=power")).toBe(false);
    expect(hasModelQuery("area=west")).toBe(true);
  });
});

describe("copy this calculation", () => {
  const text = calculationText({
    settings: { scope: "west", approvedShare: 0.5, proposedShare: 0.2, utilisation: 0.62, pue: 1.33 },
    itMw: 707,
    annualGwh: 5100,
    addedAnnualGwh: 1500,
    addedShareOfLocalUse: 0.15,
    localGwh: 9500,
    laCount: 6,
    sitesLeftOut: 4,
    sitesTotal: 40,
    reviewedTo: "December 2026",
    url: "https://example.org/yarrow/risks/ai-demands-more/?area=west#model",
  });
  it("keeps the area, the baseline year, the assumptions and the exclusions with the number", () => {
    expect(text).toContain("the west of the London Compute Ring");
    expect(text).toContain("5.1 TWh");
    expect(text).toContain("in 2024 (DESNZ)");
    expect(text).toContain("50% of approved and 20% of proposed");
    expect(text).toContain("62% utilisation and a PUE of 1.33");
    expect(text).toContain("the AI share is not published");
    expect(text).toContain("4 of 40 sites are left out");
    expect(text).toContain("?area=west#model");
  });
  it("says when there is no local comparison", () => {
    const t = calculationText({ settings: DEFAULT_SETTINGS, itMw: 1, annualGwh: 1, addedAnnualGwh: 0, addedShareOfLocalUse: null, localGwh: null, laCount: 0, sitesLeftOut: 0, sitesTotal: 1, reviewedTo: "December 2026", url: "u" });
    expect(t).toContain("no comparison");
  });
});
