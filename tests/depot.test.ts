import { describe, expect, it } from "vitest";
import {
  DEFAULT_CONDITIONS,
  FORECAST,
  RECENT_ORDERS_TOTAL,
  SHOP_ORDERS,
  anchorShift,
  evaluateDepotOutcome,
} from "../src/lib/depot";
import { CONSEQUENCES, CONSEQUENCE_ORDER } from "../src/lib/consequences";
import { loadData, loadSchemas, schemaProblems, integrityProblems, securityProblems, styleProblems } from "../scripts/lib/checks.mjs";

const EM_DASH = String.fromCharCode(0x2014);

interface LoadedYarrowData {
  entities: { entities: { type: string; name: string }[] };
  routes: {
    routes: { id: string }[];
    steps: { id: string; separate_from_prev?: boolean; transition_note?: string }[];
  };
}

function getData(): LoadedYarrowData {
  return loadData() as unknown as LoadedYarrowData;
}

describe("Route 07 depot decision exercise", () => {
  it("creates a disagreement between the AI forecast and recent shop orders", () => {
    expect(FORECAST.recommendedCases).toBe(180);
    expect(RECENT_ORDERS_TOTAL).toBe(240);
    expect(RECENT_ORDERS_TOTAL - FORECAST.recommendedCases).toBe(60);
    expect(SHOP_ORDERS).toHaveLength(3);
  });

  it("produces a shortage when approving 180 cases under default conditions", () => {
    const out = evaluateDepotOutcome(180, false, DEFAULT_CONDITIONS);
    expect(out.tone).toBe("shortage");
    expect(out.availableCases).toBe(190);
    expect(out.shortfallCases).toBe(50);
    expect(out.surplusCases).toBe(0);
  });

  it("shows how depot spare stock absorbs the smaller order when a buffer is available", () => {
    const out = evaluateDepotOutcome(180, false, {
      demand: "steady",
      reserve: "buffer",
      delivery: "monday",
    });
    expect(out.tone).toBe("buffer_absorbs");
    expect(out.availableCases).toBe(240);
    expect(out.shortfallCases).toBe(0);
  });

  it("shows how an extra Sunday delivery narrows a shortfall", () => {
    const out = evaluateDepotOutcome(180, false, {
      demand: "steady",
      reserve: "limited",
      delivery: "sunday_extra",
    });
    expect(out.tone).toBe("strained");
    expect(out.shortfallCases).toBe(50);
  });

  it("shows when the AI forecast matches a quiet weekend", () => {
    const out = evaluateDepotOutcome(180, false, {
      demand: "drops",
      reserve: "limited",
      delivery: "monday",
    });
    expect(out.tone).toBe("forecast_matched");
    expect(out.shortfallCases).toBe(0);
    expect(out.surplusCases).toBe(0);
  });

  it("shows steady coverage and keeps the call caveat when calling shops and amending to 240", () => {
    const out = evaluateDepotOutcome(240, true, DEFAULT_CONDITIONS);
    expect(out.tone).toBe("stocked");
    expect(out.shortfallCases).toBe(0);
    expect(out.callCaveat).toMatch(/does not guarantee a full shelf/i);
  });

  it("shows surplus trade-off when amending to 240 and weekend demand drops", () => {
    const out = evaluateDepotOutcome(240, true, {
      demand: "drops",
      reserve: "limited",
      delivery: "monday",
    });
    expect(out.tone).toBe("surplus");
    expect(out.surplusCases).toBe(60);
    expect(out.shortfallCases).toBe(0);
  });

  it("never uses named operators or em-dashes in depot copy", () => {
    const data = getData();
    const orgNames = data.entities.entities
      .filter((e) => e.type === "organisation")
      .map((e) => e.name);
    const allStrings = [
      FORECAST.headline,
      FORECAST.explanation,
      ...FORECAST.metadata.flatMap((m) => [m.label, m.value]),
      ...SHOP_ORDERS.flatMap((s) => [s.shop, s.note, s.callReply]),
      evaluateDepotOutcome(180, false, DEFAULT_CONDITIONS).summary,
      evaluateDepotOutcome(240, true, DEFAULT_CONDITIONS).summary,
      evaluateDepotOutcome(240, true, DEFAULT_CONDITIONS).callCaveat,
    ];
    for (const text of allStrings) {
      expect(text).not.toContain(EM_DASH);
      for (const org of orgNames) expect(text).not.toContain(org);
    }
  });
});

describe("Everyday consequences entry points", () => {
  const data = getData();
  const routeIds = new Set(data.routes.routes.map((r) => r.id));

  it("maps only valid route IDs and covers power, water and food", () => {
    expect(CONSEQUENCE_ORDER).toEqual(["power", "water", "food"]);
    for (const id of CONSEQUENCE_ORDER) {
      const entry = CONSEQUENCES[id];
      expect(entry.routeIds.length).toBeGreaterThanOrEqual(2);
      for (const rid of entry.routeIds) expect(routeIds.has(rid)).toBe(true);
      for (const story of entry.stories) {
        expect(routeIds.has(story.routeId)).toBe(true);
        expect(story.summary).not.toContain(EM_DASH);
        expect(story.interruption).not.toContain(EM_DASH);
      }
    }
  });

  it("contrasts Route 01 and Route 07 under the food consequence", () => {
    const shelves = CONSEQUENCES.food;
    expect(shelves.routeIds).toEqual(["someone-gets-in", "someone-acts-on-bad-advice"]);
    expect(shelves.stories.map((s) => s.routeId)).toEqual(["someone-gets-in", "someone-acts-on-bad-advice"]);
  });
});

describe("Route 07 evidence boundaries and dataset checks", () => {
  const data = getData();

  it("passes schema, integrity, security and style checks", () => {
    expect(schemaProblems(data, loadSchemas())).toEqual([]);
    expect(integrityProblems(data)).toEqual([]);
    expect(securityProblems(data)).toEqual([]);
    expect(styleProblems()).toEqual([]);
  });

  it("marks step 2 as a separate study and states the hypothetical boundary at step 3 on Route 07", () => {
    const byId = new Map(data.routes.steps.map((s) => [s.id, s]));
    expect(byId.get("s07-2")?.separate_from_prev).toBe(true);
    // The note must say what was observed and that everything after it is hypothetical; the exact wording may change.
    const note = byId.get("s07-3")?.transition_note ?? "";
    expect(note).toMatch(/^Researchers observed people accepting incorrect advice\./);
    expect(note).toContain("hypothetical");
  });
});

describe("make your own call first", () => {
  it("measures how far the forecast moved the reader", () => {
    expect(anchorShift(240, 240)).toEqual({ kind: "kept" });
    expect(anchorShift(240, 180)).toEqual({ kind: "took_forecast", cases: 60 });
    expect(anchorShift(240, 210)).toEqual({ kind: "toward", cases: 30 });
    expect(anchorShift(220, 250)).toEqual({ kind: "away", cases: 30 });
    expect(anchorShift(180, 180)).toEqual({ kind: "agreed" });
  });
  it("describes a large order against steady demand without claiming demand fell", () => {
    const out = evaluateDepotOutcome(280, false, DEFAULT_CONDITIONS);
    expect(out.tone).toBe("surplus");
    expect(out.surplusCases).toBe(40);
    expect(out.summary).toContain("held at 240");
    expect(out.summary).not.toContain("as the forecast expected");
  });
  it("handles an order between the forecast and the shops' average", () => {
    const out = evaluateDepotOutcome(210, false, DEFAULT_CONDITIONS);
    expect(out.tone).toBe("shortage");
    expect(out.shortfallCases).toBe(20);
  });
  it("lets a small order covered by reserve read as weekend demand, not steady demand", () => {
    const out = evaluateDepotOutcome(175, false, { ...DEFAULT_CONDITIONS, demand: "drops" });
    expect(out.tone).toBe("buffer_absorbs");
    expect(out.summary).toContain("weekend demand (180 cases)");
  });
});
