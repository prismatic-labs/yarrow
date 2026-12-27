// The log map: one dot for each organisation the daily log reports on, grouped by country.
// Each dot goes as near its country's centre as it can, on that country's land where there is room, and marks
// no town. Everything here runs at build time.
import type { FeatureCollection, Geometry, Position } from "geojson";
import type { LogEntry, LogOrganisation, Source } from "./types";

// The view: the whole world, from the north of Greenland to Tierra del Fuego, without Antarctica.
export const WEST = -180;
export const EAST = 180;
export const NORTH = 84;
export const SOUTH = -58;
export const W = 1000;
const K = W / (EAST - WEST);
export const H = Math.round((NORTH - SOUTH) * K);
export const DOT = 2.6; // dot radius, in map units (the map is 1,000 units wide)
export const RING = 4.4; // radius of the ring for "said attackers used AI"
// The room each dot keeps clear around its centre, so that no two dots or rings touch.
const room = (o: LogOrganisation) => (o.ai_said ? RING + 0.7 : DOT + 1.2);
// How much worse a spot is, in map units of distance, when it is not on the organisation's own country.
const IN_SEA = 14;
const IN_OTHER_COUNTRY = 45;

const round = (v: number) => Math.round(v * 10) / 10;
export const px = ([lng, lat]: Position): [number, number] => [(lng - WEST) * K, (NORTH - lat) * K];

function polygonsOf(g: Geometry | null): Position[][][] {
  if (!g) return [];
  if (g.type === "Polygon") return [g.coordinates];
  if (g.type === "MultiPolygon") return g.coordinates;
  return [];
}
const pathOf = (polys: Position[][][]) =>
  polys.flat().map((ring) => `M${ring.map((p) => px(p).map(round).join(",")).join("L")}Z`).join("");

// Signed area and centroid of a ring (shoelace formula, in degrees).
function ringStats(ring: Position[]): { area: number; c: Position } {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
    a += f;
    cx += (ring[j][0] + ring[i][0]) * f;
    cy += (ring[j][1] + ring[i][1]) * f;
  }
  a /= 2;
  return { area: a, c: a ? [cx / (6 * a), cy / (6 * a)] : ring[0] };
}
function inRing([x, y]: Position, ring: Position[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const inPolygon = (p: Position, poly: Position[][]) => inRing(p, poly[0]) && !poly.slice(1).some((hole) => inRing(p, hole));

// Where a country's cluster goes: the centroid of its largest polygon, or the nearest point inside it
// when the centroid falls outside (a bay, or a curved country).
export function anchorOf(g: Geometry | null): Position | null {
  const polys = polygonsOf(g);
  if (!polys.length) return null;
  const main = polys.reduce((best, p) => (Math.abs(ringStats(p[0]).area) > Math.abs(ringStats(best[0]).area) ? p : best));
  const c = ringStats(main[0]).c;
  if (inPolygon(c, main)) return c;
  const xs = main[0].map((p) => p[0]);
  const ys = main[0].map((p) => p[1]);
  const [w, s, e, n] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const step = Math.min(e - w, n - s) / 30;
  let best: Position | null = null;
  let bestD = Infinity;
  for (let x = w; x <= e; x += step)
    for (let y = s; y <= n; y += step) {
      const d = (x - c[0]) ** 2 + (y - c[1]) ** 2;
      if (d < bestD && inPolygon([x, y], main)) [best, bestD] = [[x, y], d];
    }
  return best ?? c;
}

// The dates on which each organisation appears on a line of the log, oldest first.
export function datesByOrganisation(log: LogEntry[]): Map<string, string[]> {
  const m = new Map<string, Set<string>>();
  for (const e of log)
    for (const x of [...e.items, ...(e.also ?? [])])
      for (const id of x.org_ids ?? []) {
        if (!m.has(id)) m.set(id, new Set());
        m.get(id)!.add(e.date);
      }
  return new Map([...m].map(([id, s]) => [id, [...s].sort()]));
}

export interface MapDot {
  org: LogOrganisation;
  dates: string[];
  x: number;
  y: number;
}
// How many of the sources the log cites were written in each country.
export function sourcesByCountry(log: LogEntry[], sources: Pick<Source, "id" | "publisher_country">[]): Map<string, number> {
  const country = new Map(sources.map((s) => [s.id, s.publisher_country]));
  const cited = new Set(log.flatMap((e) => [...e.items, ...(e.also ?? [])].flatMap((x) => x.source_ids)));
  const m = new Map<string, number>();
  for (const id of cited) {
    const c = country.get(id);
    if (c) m.set(c, (m.get(c) ?? 0) + 1);
  }
  return m;
}

export interface LogMapModel {
  land: { id: string; d: string; sources: number }[];
  dots: MapDot[];
}

export function buildLogMap(world: FeatureCollection, orgs: LogOrganisation[], log: LogEntry[], sources: Pick<Source, "id" | "publisher_country">[]): LogMapModel {
  const dates = datesByOrganisation(log);
  const written = sourcesByCountry(log, sources);
  const byCountry = new Map<string, LogOrganisation[]>();
  for (const o of orgs) byCountry.set(o.country, [...(byCountry.get(o.country) ?? []), o]);
  const shapes = world.features.map((f) => {
    const polys = polygonsOf(f.geometry);
    const pts = polys.flatMap((p) => p[0]);
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return { id: String(f.properties?.id ?? ""), geometry: f.geometry, polys, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
  });
  const countryAt = (p: Position) =>
    shapes.find((c) => p[0] >= c.box[0] && p[0] <= c.box[2] && p[1] >= c.box[1] && p[1] <= c.box[3] && c.polys.some((poly) => inPolygon(p, poly)))?.id ?? null;
  const unproject = ([x, y]: [number, number]): Position => [x / K + WEST, NORTH - y / K];

  // Smallest countries first, so that they keep their own land; within a country, rings first.
  const area = (code: string) => {
    const s = shapes.find((c) => c.id === code);
    if (!s || !s.polys.length) throw new Error(`log map: no outline for country ${code}`);
    return Math.max(...s.polys.map((p) => Math.abs(ringStats(p[0]).area)));
  };
  const countries = [...byCountry.keys()].sort((a, b) => area(a) - area(b));
  const placed: { org: LogOrganisation; x: number; y: number }[] = [];
  for (const code of countries) {
    const home = px(anchorOf(shapes.find((c) => c.id === code)!.geometry)!);
    // Every spot on a fine grid near the country, scored by distance from its centre and by what lies under it.
    const spots: { x: number; y: number; score: number }[] = [];
    for (let dx = -60; dx <= 60; dx += 1)
      for (let dy = -60; dy <= 60; dy += 1) {
        const [x, y] = [home[0] + dx, home[1] + dy];
        if (x < 6 || x > W - 6 || y < 6 || y > H - 6 || Math.hypot(dx, dy) > 60) continue;
        const under = countryAt(unproject([x, y]));
        spots.push({ x, y, score: Math.hypot(dx, dy) + (under === code ? 0 : under === null ? IN_SEA : IN_OTHER_COUNTRY) });
      }
    spots.sort((a, b) => a.score - b.score);
    const list = [...byCountry.get(code)!].sort(
      (a, b) => Number(b.ai_said) - Number(a.ai_said) || Number(b.attack) - Number(a.attack) || a.name.localeCompare(b.name),
    );
    // Fill the country greedily from each of several first spots, and keep the arrangement that scores best,
    // so that two dots in a small country can sit side by side instead of one going to sea.
    const fill = (first: (typeof spots)[number]) => {
      const mine: { org: LogOrganisation; x: number; y: number }[] = [];
      let total = 0;
      for (const org of list) {
        const clear = (s: { x: number; y: number }) => [...placed, ...mine].every((p) => Math.hypot(p.x - s.x, p.y - s.y) >= room(p.org) + room(org));
        const spot = mine.length === 0 && clear(first) ? first : spots.find(clear);
        if (!spot) return null;
        mine.push({ org, x: spot.x, y: spot.y });
        total += spot.score;
      }
      return { mine, total };
    };
    const tries = (list.length > 1 ? spots.slice(0, 60) : spots.slice(0, 1)).map(fill).filter((t) => t !== null);
    if (!tries.length) throw new Error(`log map: no room for the organisations in ${code}`);
    placed.push(...tries.reduce((a, b) => (b.total < a.total ? b : a)).mine);
  }

  const dots = placed.map((p) => ({ org: p.org, dates: dates.get(p.org.id) ?? [], x: round(p.x), y: round(p.y) }));
  const land = shapes.map((c) => ({ id: c.id, d: pathOf(c.polys), sources: written.get(c.id) ?? 0 }));
  return { land, dots };
}
