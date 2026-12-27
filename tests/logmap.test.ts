import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { buildLogMap, datesByOrganisation, DOT, H, RING, sourcesByCountry, W } from "../src/lib/logmap";

const world = JSON.parse(readFileSync("data/geo/world.geojson", "utf8"));
const log = JSON.parse(readFileSync("data/v1/log.json", "utf8"));
const sources = JSON.parse(readFileSync("data/v1/sources.json", "utf8")).sources;

describe("log map", () => {
  it("has an outline on the world map for every organisation's country", () => {
    const codes = new Set(world.features.map((f: { properties: { id: string } }) => f.properties.id));
    for (const o of log.organisations) expect(codes.has(o.country), `${o.id}: ${o.country}`).toBe(true);
  });
  it("places one dot per organisation, inside the map, with no two dots touching", () => {
    const { dots } = buildLogMap(world, log.organisations, log.entries, sources);
    expect(dots.map((d) => d.org.id).sort()).toEqual(log.organisations.map((o: { id: string }) => o.id).sort());
    for (const d of dots) {
      expect(d.x).toBeGreaterThan(0);
      expect(d.x).toBeLessThan(W);
      expect(d.y).toBeGreaterThan(0);
      expect(d.y).toBeLessThan(H);
    }
    const r = (d: (typeof dots)[number]) => (d.org.ai_said ? RING : DOT);
    for (let i = 0; i < dots.length; i++)
      for (let j = i + 1; j < dots.length; j++)
        expect(Math.hypot(dots[i].x - dots[j].x, dots[i].y - dots[j].y), `${dots[i].org.id} and ${dots[j].org.id}`).toBeGreaterThan(r(dots[i]) + r(dots[j]));
  });
  it("counts every source the log cites once, in a country on the world map", () => {
    const counts = sourcesByCountry(log.entries, sources);
    const cited = new Set(log.entries.flatMap((e: any) => [...e.items, ...(e.also ?? [])].flatMap((x: any) => x.source_ids)));
    expect([...counts.values()].reduce((a, b) => a + b, 0)).toBe(cited.size);
    const codes = new Set(world.features.map((f: { properties: { id: string } }) => f.properties.id));
    for (const code of counts.keys()) expect(codes.has(code), code).toBe(true);
  });
  it("lists each organisation's days oldest first, once each", () => {
    const dates = datesByOrganisation(log.entries);
    for (const [, ds] of dates) expect(ds).toEqual([...new Set(ds)].sort());
    expect(dates.get("woolworths")?.[0]).toBe("2026-12-15");
  });
});
