import { describe, expect, it } from "vitest";
import { HOURS_PER_YEAR, PRESETS, PUE, UTILISATION, annualGwh, runModel } from "../src/lib/model";

const base = { installedItMw: 100, approvedMw: 50, proposedMw: 200, sitesTotal: 10, sitesWithoutFigure: 2, localConsumptionGwh: 1000 };

describe("route 04 model", () => {
  it("converts MW to GWh a year", () => {
    expect(annualGwh(100, 1, 1)).toBeCloseTo((100 * HOURS_PER_YEAR) / 1000);
    expect(annualGwh(100, 0.55, 1.4)).toBeCloseTo(674.52, 2);
  });
  it("adds only the chosen shares of the pipeline", () => {
    const r = runModel(base, { approvedShare: 1, proposedShare: 0.5, utilisation: 0.55, pue: 1.4 });
    expect(r.itMw).toBe(250);
    expect(r.addedItMw).toBe(150);
    expect(r.facilityMw).toBeCloseTo(250 * 0.55 * 1.4);
  });
  it("separates new demand from today's", () => {
    const r = runModel(base, { approvedShare: 0, proposedShare: 0, utilisation: 0.55, pue: 1.4 });
    expect(r.addedAnnualGwh).toBe(0);
    expect(r.addedShareOfLocalUse).toBe(0);
  });
  it("is deterministic and clamps out-of-range inputs", () => {
    const a = runModel(base, { approvedShare: 2, proposedShare: -1, utilisation: 3, pue: 0.5 });
    const b = runModel(base, { approvedShare: 1, proposedShare: 0, utilisation: 1, pue: 1 });
    expect(a).toEqual(b);
  });
  it("returns no share when local use is unknown", () => {
    const r = runModel({ ...base, localConsumptionGwh: null }, { approvedShare: 1, proposedShare: 1, utilisation: 0.55, pue: 1.4 });
    expect(r.shareOfLocalUse).toBeNull();
  });
  it("keeps the Cloud Kettle Index assumptions and named presets", () => {
    expect(UTILISATION).toEqual({ low: 0.4, central: 0.55, high: 0.7 });
    expect(PUE).toEqual({ low: 1.2, central: 1.4, high: 1.6 });
    expect(PRESETS.map((p) => p.id)).toEqual(["today", "approved", "everything"]);
  });
});
