// Checks on the base geography in data/geo/, built by scripts/build-geo.mjs.
import { readFileSync, statSync } from "node:fs";
import type { Feature, FeatureCollection, Geometry, Position } from "geojson";
import { describe, expect, it } from "vitest";

type Meta = { source_id: string; licence: string; attribution: string; generated_by: string };
type Collection = FeatureCollection & { yarrow: Meta };

const GEO_DIR = new URL("../data/geo/", import.meta.url);

const FILES: Record<string, { source: string; maxBytes?: number }> = {
  "areas.geojson": { source: "ons-lad-2024-bgc", maxBytes: 260_000 },
  "london.geojson": { source: "ons-lad-2024-bgc" },
  "dno.geojson": { source: "neso-dno-areas-2024" },
  "dno-lines.geojson": { source: "neso-dno-areas-2024" },
  "m25.geojson": { source: "osm-m25-thames-2026-12-13", maxBytes: 60_000 },
  "thames.geojson": { source: "osm-m25-thames-2026-12-13", maxBytes: 60_000 },
};

function load(name: string): Collection {
  return JSON.parse(readFileSync(new URL(name, GEO_DIR), "utf8")) as Collection;
}

function positions(g: Geometry): Position[] {
  switch (g.type) {
    case "Point":
      return [g.coordinates];
    case "MultiPoint":
    case "LineString":
      return g.coordinates;
    case "MultiLineString":
    case "Polygon":
      return g.coordinates.flat();
    case "MultiPolygon":
      return g.coordinates.flat(2);
    case "GeometryCollection":
      return g.geometries.flatMap(positions);
  }
}

function rings(g: Geometry): Position[][] {
  if (g.type === "Polygon") return g.coordinates;
  if (g.type === "MultiPolygon") return g.coordinates.flat();
  throw new Error(`expected a polygon, got ${g.type}`);
}

// Even-odd test over all rings, so a point in a hole counts as outside.
function inside([x, y]: Position, rs: Position[][]): boolean {
  let hit = false;
  for (const ring of rs) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
    }
  }
  return hit;
}

const ids = (fc: Collection) => fc.features.map((f) => f.properties?.id as string);

describe.each(Object.entries(FILES))("%s", (name, spec) => {
  const fc = load(name);

  it("is a FeatureCollection with the yarrow source block", () => {
    expect(fc.type).toBe("FeatureCollection");
    expect(fc.features.length).toBeGreaterThan(0);
    expect(Object.keys(fc.yarrow)).toEqual(["source_id", "licence", "attribution", "generated_by"]);
    expect(fc.yarrow.source_id).toBe(spec.source);
    expect(fc.yarrow.generated_by).toBe("scripts/build-geo.mjs");
    expect(fc.yarrow.licence.length).toBeGreaterThan(0);
    expect(fc.yarrow.attribution.length).toBeGreaterThan(0);
  });

  it("keeps every coordinate inside the study area, in [lng, lat] order, at 4 decimals", () => {
    for (const f of fc.features) {
      const pts = positions(f.geometry);
      if (Array.isArray(f.properties?.label)) pts.push(f.properties.label as Position);
      for (const [lng, lat] of pts) {
        expect(lng).toBeGreaterThanOrEqual(-1.15);
        expect(lng).toBeLessThanOrEqual(0.7);
        expect(lat).toBeGreaterThanOrEqual(51.0);
        expect(lat).toBeLessThanOrEqual(51.9);
        expect(Math.round(lng * 1e4) / 1e4).toBe(lng);
        expect(Math.round(lat * 1e4) / 1e4).toBe(lat);
      }
    }
  });

  it("has unique ids, sorted", () => {
    const list = ids(fc);
    expect(new Set(list).size).toBe(list.length);
    expect([...list].sort()).toEqual(list);
  });

  if (spec.maxBytes) {
    it(`is under ${spec.maxBytes} bytes`, () => {
      expect(statSync(new URL(name, GEO_DIR)).size).toBeLessThan(spec.maxBytes as number);
    });
  }
});

describe("areas.geojson", () => {
  const fc = load("areas.geojson");
  const byId = new Map(fc.features.map((f) => [f.properties?.id as string, f]));

  it("has exactly the agreed properties", () => {
    for (const f of fc.features) expect(Object.keys(f.properties ?? {})).toEqual(["id", "name", "group", "label"]);
  });

  it("contains the expected authorities", () => {
    expect(byId.get("E09000001")?.properties?.name).toBe("City of London");
    expect(byId.get("E06000039")?.properties?.name).toBe("Slough");
    expect(byId.get("E09000017")?.properties?.name).toBe("Hillingdon");
  });

  it("uses only the three groups, with all 33 London authorities in london", () => {
    const groups = fc.features.map((f) => f.properties?.group as string);
    expect(new Set(groups)).toEqual(new Set(["london", "ring", "context"]));
    const london = fc.features.filter((f) => f.properties?.group === "london");
    expect(london).toHaveLength(33);
    for (const f of london) expect((f.properties?.id as string).startsWith("E09")).toBe(true);
  });

  it("puts the named study authorities and the M25 authorities in the ring", () => {
    const ring = new Set(fc.features.filter((f) => f.properties?.group === "ring").map((f) => f.properties?.name));
    for (const name of ["Slough", "Buckinghamshire", "Three Rivers", "Dacorum", "Hertsmere", "Broxbourne",
      "Epping Forest", "Harlow", "Thurrock", "Crawley", "Woking", "Watford", "Epsom and Ewell", "Dartford",
      "Sevenoaks", "Runnymede"]) {
      expect(ring.has(name)).toBe(true);
    }
  });

  it("places each label point inside its own polygon", () => {
    for (const f of fc.features as Feature[]) {
      const label = f.properties?.label as Position;
      expect(label).toHaveLength(2);
      expect(inside(label, rings(f.geometry))).toBe(true);
    }
  });
});

describe("london.geojson", () => {
  it("is one Greater London polygon", () => {
    const fc = load("london.geojson");
    expect(ids(fc)).toEqual(["greater-london"]);
    expect(["Polygon", "MultiPolygon"]).toContain(fc.features[0].geometry.type);
  });
});

describe("dno.geojson and dno-lines.geojson", () => {
  const fc = load("dno.geojson");

  it("has the four DNO licence areas around London", () => {
    for (const id of ["ukpn-london", "ukpn-eastern", "ukpn-south-eastern", "ssen-southern"]) {
      expect(ids(fc)).toContain(id);
    }
  });

  it("has exactly the agreed properties", () => {
    for (const f of fc.features) expect(Object.keys(f.properties ?? {})).toEqual(["id", "dno", "dno_full", "area"]);
  });

  it("draws the shared boundaries as lines between known areas", () => {
    const known = new Set(ids(fc));
    const lines = load("dno-lines.geojson");
    for (const f of lines.features) {
      expect(["LineString", "MultiLineString"]).toContain(f.geometry.type);
      for (const id of f.properties?.between as string[]) expect(known.has(id)).toBe(true);
    }
  });
});

describe("m25.geojson", () => {
  it("is one closed loop", () => {
    const geom = load("m25.geojson").features[0].geometry;
    if (geom.type !== "MultiLineString") throw new Error(`expected a MultiLineString, got ${geom.type}`);
    expect(geom.coordinates).toHaveLength(1);
    const line = geom.coordinates[0];
    expect(line[line.length - 1]).toEqual(line[0]);
  });
});

describe.each([
  ["m25.geojson", "m25"],
  ["thames.geojson", "thames"],
])("%s", (name, id) => {
  it("is one MultiLineString feature", () => {
    const fc = load(name);
    expect(ids(fc)).toEqual([id]);
    expect(fc.features[0].geometry.type).toBe("MultiLineString");
  });
});
