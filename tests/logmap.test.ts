import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { buildLogMap, datesByOrganisation, DOT, H, placeLabels, RING, sourcesByCountry, W } from "../src/lib/logmap";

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
    // It places every organisation the log names, which passed 5 seconds on the CI runner at day 21.
  }, 60_000);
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
  it("names every organisation on each day's map without any name touching a dot, another name or the edge", () => {
    // Each day's map places only that day's organisations.
    const touch = (a: number[], b: number[]) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
    for (const e of log.entries) {
      const ids = new Set([...e.items, ...(e.also ?? [])].flatMap((x: any) => x.org_ids ?? []));
      const { dots } = buildLogMap(world, log.organisations.filter((o: { id: string }) => ids.has(o.id)), log.entries, sources);
      const today = dots.filter((d) => d.dates.includes(e.date)).map((d) => ({ id: d.org.id, text: d.org.name, x: d.x, y: d.y, r: d.org.ai_said ? RING : DOT }));
      const labels = placeLabels(today, today);
      expect(labels.map((l) => l.id).sort(), e.date).toEqual(today.map((d) => d.id).sort());
      for (const l of labels) {
        expect(l.box[0] >= 0 && l.box[1] >= 0 && l.box[2] <= W && l.box[3] <= H, `${e.date} ${l.id} inside`).toBe(true);
        for (const d of today) {
          const nx = Math.max(l.box[0], Math.min(d.x, l.box[2]));
          const ny = Math.max(l.box[1], Math.min(d.y, l.box[3]));
          expect(Math.hypot(d.x - nx, d.y - ny), `${e.date} ${l.id} clear of ${d.id}`).toBeGreaterThan(d.r);
        }
        for (const m of labels) if (m !== l) expect(touch(l.box, m.box), `${e.date} ${l.id} and ${m.id}`).toBe(false);
      }
    }
    // It builds every day's map, which takes several seconds on the CI runner.
  }, 60_000);
});
