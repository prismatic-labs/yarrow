// Build Yarrow's base geography (data/geo/) from the raw files in data/raw/.
//
// Inputs are listed, with hashes, in data/raw/MANIFEST.json. The script refuses
// to run if a raw file does not match its recorded sha256.
//
// Outputs (all WGS84, [lng, lat], 4 decimal places):
//   areas.geojson      local authority districts, clipped to the study bbox
//   london.geojson     the dissolved outline of Greater London
//   dno.geojson        DNO licence areas, clipped to the study bbox
//   dno-lines.geojson  shared boundaries between DNO licence areas
//   m25.geojson        the M25 as one line
//   thames.geojson     the River Thames as one line
//
// The build is deterministic: features are sorted by id, numbers are rounded to
// a fixed precision, keys are written in a fixed order and no timestamps are
// written. Run it twice and the files are byte-identical.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mapshaper from "mapshaper";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RAW_DIR = path.join(ROOT, "data", "raw");
const OUT_DIR = path.join(ROOT, "data", "geo");
const GENERATED_BY = "scripts/build-geo.mjs";

// Study area: west, south, east, north in degrees.
const BBOX = [-1.05, 51.05, 0.6, 51.85];
// Coordinates are written with 4 decimal places (0.0001 degrees, about 7 to 11 m here).
const DECIMALS = 4;
const PRECISION = "0.0001";

// Simplification settings (mapshaper weighted Visvalingam, distances in metres).
const SIMPLIFY = {
  areas: "interval=80",
  dno: "interval=100",
  lines: "interval=20",
};

// Non-London local authorities that are always part of the study ring. Any
// other authority crossed by the M25 is added to the ring by intersection.
const RING_NAMES = [
  "Slough",
  "Buckinghamshire",
  "Three Rivers",
  "Dacorum",
  "Hertsmere",
  "Broxbourne",
  "Epping Forest",
  "Harlow",
  "Thurrock",
  "Crawley",
  "Woking",
  "Watford",
  "Epsom and Ewell",
];

// DNO licence area slugs, keyed by the NESO "Area" field. The id of a licence
// area is "<dno>-<slug>", for example "ukpn-london".
const DNO_AREA_SLUGS = {
  London: "london",
  "East England": "eastern",
  "South East England": "south-eastern",
  "Southern England": "southern",
  "East Midlands": "east-midlands",
  "West Midlands": "west-midlands",
  "South West England": "south-western",
};

const SOURCES = {
  ons: {
    source_id: "ons-lad-2024-bgc",
    licence: "Open Government Licence v3.0",
    attribution:
      "Source: Office for National Statistics licensed under the Open Government Licence v.3.0. Contains OS data © Crown copyright and database right 2024",
    generated_by: GENERATED_BY,
  },
  neso: {
    source_id: "neso-dno-areas-2024",
    licence: "NESO Open Data Licence v1.0",
    attribution: "Supported by National Energy SO Open Data",
    generated_by: GENERATED_BY,
  },
  osm: {
    source_id: "osm-m25-thames-2026-12-13",
    licence: "Open Database Licence (ODbL) 1.0",
    attribution: "© OpenStreetMap contributors",
    generated_by: GENERATED_BY,
  },
};

// Mean Earth radius in metres (IUGG), used for line lengths.
const EARTH_RADIUS_M = 6371008.8;

// ---------------------------------------------------------------------------
// Raw inputs

function readRaw(file) {
  const manifest = JSON.parse(fs.readFileSync(path.join(RAW_DIR, "MANIFEST.json"), "utf8"));
  const entry = manifest.files.find((f) => f.file === file);
  if (!entry) throw new Error(`${file} is not listed in data/raw/MANIFEST.json`);
  const buf = fs.readFileSync(path.join(RAW_DIR, file));
  const sha = createHash("sha256").update(buf).digest("hex");
  if (sha !== entry.sha256) {
    throw new Error(`${file}: sha256 ${sha} does not match the manifest (${entry.sha256})`);
  }
  return buf.toString("utf8");
}

// ---------------------------------------------------------------------------
// Small geometry helpers

function round(x) {
  const f = 10 ** DECIMALS;
  const v = Math.round(x * f) / f;
  return v === 0 ? 0 : v; // no negative zero
}

function roundCoords(c) {
  return typeof c[0] === "number" ? c.map(round) : c.map(roundCoords);
}

function haversine([lng1, lat1], [lng2, lat2]) {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

// Polygon rings of a Polygon or MultiPolygon, as a flat list (outer and holes).
function ringsOf(geometry) {
  if (geometry.type === "Polygon") return geometry.coordinates;
  if (geometry.type === "MultiPolygon") return geometry.coordinates.flat();
  throw new Error(`expected a polygon, got ${geometry.type}`);
}

function bboxOfRings(rings) {
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const ring of rings) {
    for (const [x, y] of ring) {
      if (x < w) w = x;
      if (x > e) e = x;
      if (y < s) s = y;
      if (y > n) n = y;
    }
  }
  return [w, s, e, n];
}

// Even-odd point in polygon test over all rings (holes count as outside).
function pointInRings([x, y], rings) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

// Parameter t along segment a-b where it crosses segment c-d, or null.
function crossParam(a, b, c, d) {
  const rx = b[0] - a[0];
  const ry = b[1] - a[1];
  const sx = d[0] - c[0];
  const sy = d[1] - c[1];
  const den = rx * sy - ry * sx;
  if (den === 0) return null;
  const qx = c[0] - a[0];
  const qy = c[1] - a[1];
  const t = (qx * sy - qy * sx) / den;
  const u = (qx * ry - qy * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}

// Length in metres of the polyline segments that lie inside a polygon.
function lengthInside(segments, rings, bbox) {
  const [w, s, e, n] = bbox;
  let total = 0;
  for (const [a, b] of segments) {
    if (Math.max(a[0], b[0]) < w || Math.min(a[0], b[0]) > e) continue;
    if (Math.max(a[1], b[1]) < s || Math.min(a[1], b[1]) > n) continue;
    const ts = [0, 1];
    for (const ring of rings) {
      for (let i = 1; i < ring.length; i++) {
        const t = crossParam(a, b, ring[i - 1], ring[i]);
        if (t !== null) ts.push(t);
      }
    }
    ts.sort((p, q) => p - q);
    for (let i = 1; i < ts.length; i++) {
      const t0 = ts[i - 1];
      const t1 = ts[i];
      if (t1 === t0) continue;
      const lerp = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      if (pointInRings(lerp((t0 + t1) / 2), rings)) total += haversine(lerp(t0), lerp(t1));
    }
  }
  return total;
}

// ---------------------------------------------------------------------------
// OSM ways to one clean line

// Build an undirected graph of OSM nodes from Overpass "out geom" ways.
function wayGraph(ways) {
  const coord = new Map();
  const adj = new Map();
  const link = (p, q, len) => {
    if (!adj.has(p)) adj.set(p, new Map());
    const prev = adj.get(p).get(q);
    if (prev === undefined || len < prev) adj.get(p).set(q, len);
  };
  for (const way of ways) {
    way.nodes.forEach((id, i) => coord.set(id, [way.geometry[i].lon, way.geometry[i].lat]));
    for (let i = 1; i < way.nodes.length; i++) {
      const p = way.nodes[i - 1];
      const q = way.nodes[i];
      if (p === q) continue;
      const len = haversine(coord.get(p), coord.get(q));
      link(p, q, len);
      link(q, p, len);
    }
  }
  return { coord, adj };
}

// Dijkstra with a binary heap. Ties are broken by node id, so the result is stable.
function shortestPaths(adj, source) {
  const dist = new Map([[source, 0]]);
  const prev = new Map();
  const heap = [[0, source]];
  const less = (x, y) => x[0] < y[0] || (x[0] === y[0] && x[1] < y[1]);
  const push = (item) => {
    heap.push(item);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!less(heap[i], heap[p])) break;
      [heap[i], heap[p]] = [heap[p], heap[i]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length > 0) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && less(heap[l], heap[m])) m = l;
        if (r < heap.length && less(heap[r], heap[m])) m = r;
        if (m === i) break;
        [heap[i], heap[m]] = [heap[m], heap[i]];
        i = m;
      }
    }
    return top;
  };
  while (heap.length > 0) {
    const [d, u] = pop();
    if (d > dist.get(u)) continue;
    const neighbours = [...adj.get(u).entries()].sort((x, y) => x[0] - y[0]);
    for (const [v, len] of neighbours) {
      const nd = d + len;
      const old = dist.get(v);
      if (old === undefined || nd < old || (nd === old && u < prev.get(v))) {
        dist.set(v, nd);
        prev.set(v, u);
        push([nd, v]);
      }
    }
  }
  return { dist, prev };
}

// The main line through a set of ways: the longest of the shortest paths
// between dead ends. For the M25 this keeps one carriageway and drops the
// spurs; for the Thames it keeps one channel past each island and drops the
// side streams and lock cuts.
function mainLine(ways) {
  const { coord, adj } = wayGraph(ways);
  const deadEnds = [...adj.keys()].filter((id) => adj.get(id).size === 1).sort((x, y) => x - y);
  let best = null;
  for (const source of deadEnds) {
    const { dist, prev } = shortestPaths(adj, source);
    for (const target of deadEnds) {
      if (target <= source || !dist.has(target)) continue;
      const d = dist.get(target);
      if (best === null || d > best.length) best = { length: d, source, target, prev };
    }
  }
  if (best === null) throw new Error("no path between dead ends");
  const ids = [best.target];
  while (ids[ids.length - 1] !== best.source) ids.push(best.prev.get(ids[ids.length - 1]));
  ids.reverse();
  return { coordinates: ids.map((id) => coord.get(id)), length: best.length };
}

// The OSM M25 stops at junctions 1a and 31, where the A282 and the Dartford
// Crossing carry the orbital route over the Thames. The A282 ways are not in
// data/raw/ (see data/raw/MANIFEST.json), so a straight segment between the two ends
// stands in for them and closes the loop.
function closeLoop(line) {
  const coords = line.coordinates;
  const gap = haversine(coords[0], coords[coords.length - 1]);
  return { coordinates: [...coords, coords[0]], length: line.length + gap, gap };
}

// ---------------------------------------------------------------------------
// Output

function feature(properties, geometry) {
  return {
    type: "Feature",
    properties,
    geometry: { type: geometry.type, coordinates: roundCoords(geometry.coordinates) },
  };
}

function writeCollection(file, meta, features) {
  const sorted = [...features].sort((a, b) =>
    a.properties.id < b.properties.id ? -1 : a.properties.id > b.properties.id ? 1 : 0,
  );
  const text =
    `{"type":"FeatureCollection","yarrow":${JSON.stringify(meta)},"features":[\n` +
    sorted.map((f) => JSON.stringify(f)).join(",\n") +
    "\n]}\n";
  const target = path.join(OUT_DIR, file);
  fs.writeFileSync(target, text);
  return { file, bytes: Buffer.byteLength(text), features: sorted.length };
}

function asMulti(geometry) {
  if (geometry.type === "MultiLineString") return geometry;
  if (geometry.type === "LineString") return { type: "MultiLineString", coordinates: [geometry.coordinates] };
  throw new Error(`expected a line, got ${geometry.type}`);
}

async function runMapshaper(commands, input) {
  const output = await mapshaper.applyCommands(["-quiet", ...commands], input);
  const parsed = {};
  for (const [name, content] of Object.entries(output)) parsed[name] = JSON.parse(String(content));
  return parsed;
}

// ---------------------------------------------------------------------------
// Builders

function segmentsOf(lines) {
  const segments = [];
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) segments.push([line[i - 1], line[i]]);
  }
  return segments;
}

// Which local authorities the M25 crosses, from the full-detail raw data: every
// OSM way (both carriageways and the spurs) against the unsimplified BGC
// polygons. For the log it also measures the length of the drawn main line
// (one carriageway) inside each authority.
function m25Crossings(lad, m25Ways, m25Main) {
  const all = segmentsOf(m25Ways.map((w) => w.geometry.map((p) => [p.lon, p.lat])));
  const main = segmentsOf([m25Main]);
  const crossed = new Map();
  for (const f of lad.features) {
    const rings = ringsOf(f.geometry);
    const bbox = bboxOfRings(rings);
    if (lengthInside(all, rings, bbox) > 0) {
      crossed.set(f.properties.LAD24CD, { name: f.properties.LAD24NM, metres: lengthInside(main, rings, bbox) });
    }
  }
  return crossed;
}

async function buildAreas(ladText, m25Ways, m25Main) {
  const lad = JSON.parse(ladText);
  const names = new Set(lad.features.map((f) => f.properties.LAD24NM));
  for (const name of RING_NAMES) {
    if (!names.has(name)) throw new Error(`ring authority "${name}" is not in the LAD file`);
  }
  const crossed = m25Crossings(lad, m25Ways, m25Main);

  const out = await runMapshaper(
    [
      "-i", "lad.json", "name=areas",
      "-clip", `bbox=${BBOX.join(",")}`, "remove-slivers",
      "-simplify", SIMPLIFY.areas, "keep-shapes",
      "-points", "inner", "+", "name=labels", "target=areas",
      "-o", "target=areas", "areas.json", `precision=${PRECISION}`, "fix-geometry",
      "-o", "target=labels", "labels.json",
    ],
    { "lad.json": ladText },
  );

  const labels = new Map(
    out["labels.json"].features.map((f) => [f.properties.LAD24CD, f.geometry.coordinates.map(round)]),
  );
  const ring = [];
  const areas = out["areas.json"].features.map((f) => {
    const id = f.properties.LAD24CD;
    const name = f.properties.LAD24NM;
    let group = "context";
    if (id.startsWith("E09")) group = "london";
    else if (RING_NAMES.includes(name) || crossed.has(id)) group = "ring";
    if (group === "ring") ring.push({ id, name, listed: RING_NAMES.includes(name), m25_m: crossed.get(id)?.metres ?? 0 });
    if (!labels.has(id)) throw new Error(`no label point for ${id}`);
    return feature({ id, name, group, label: labels.get(id) }, f.geometry);
  });

  // The Greater London outline comes from the full-extent (BFE) boundaries, which run to the middle of
  // the tidal Thames. The clipped boundaries used for areas stop at mean high water, so dissolving them
  // leaves the river outside London and the outline would trace both banks.
  const londonOut = await runMapshaper(
    [
      "-i", "bfe.json", "name=london",
      "-dissolve",
      "-simplify", SIMPLIFY.areas, "keep-shapes",
      "-filter-islands", "min-area=50000",
      "-o", "london.json", `precision=${PRECISION}`, "fix-geometry", "geojson-type=FeatureCollection",
    ],
    { "bfe.json": readRaw("lad-bfe-london.geojson") },
  );
  const londonGeom = londonOut["london.json"].features;
  if (londonGeom.length !== 1) throw new Error(`London dissolve gave ${londonGeom.length} features`);
  const london = [feature({ id: "greater-london", name: "Greater London" }, londonGeom[0].geometry)];

  return {
    files: [
      writeCollection("areas.geojson", SOURCES.ons, areas),
      writeCollection("london.geojson", SOURCES.ons, london),
    ],
    ring,
    crossed,
  };
}

async function buildDno(dnoText) {
  const raw = JSON.parse(dnoText);
  // Give each licence area its Yarrow id before mapshaper runs, so the inner
  // lines can be selected by the pair of areas they separate. Areas without a
  // slug get a null id; the build stops if one of them reaches the study area.
  const input = JSON.stringify({
    type: "FeatureCollection",
    features: raw.features.map((f) => {
      const p = f.properties;
      const slug = DNO_AREA_SLUGS[p.Area];
      return {
        type: "Feature",
        properties: {
          id: slug ? `${p.DNO.toLowerCase()}-${slug}` : null,
          dno: p.DNO,
          dno_full: p.DNO_Full,
          area: p.Area,
        },
        geometry: f.geometry,
      };
    }),
  });
  // NESO ships British National Grid; mapshaper's EPSG:27700 uses the OSGB36
  // 7-parameter datum shift, good to a few metres.
  const prepare = [
    "-i", "dno.json", "name=dno",
    "-proj", "init=EPSG:27700", "crs=wgs84",
    "-clip", `bbox=${BBOX.join(",")}`, "remove-slivers",
    "-filter", "remove-empty",
    "-simplify", SIMPLIFY.dno, "keep-shapes",
  ];

  const first = await runMapshaper(
    [...prepare, "-o", "dno.json", `precision=${PRECISION}`, "fix-geometry"],
    { "dno.json": input },
  );
  const present = first["dno.json"].features;
  for (const f of present) {
    if (!f.properties.id) throw new Error(`DNO area "${f.properties.area}" reaches the study area but has no slug`);
  }
  const ids = present.map((f) => f.properties.id).sort();

  // One inner-line layer per pair of licence areas; pairs that do not touch come back empty.
  const pairs = [];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) pairs.push([ids[i], ids[j]]);
  }
  const commands = [...prepare];
  pairs.forEach(([a, b], k) => {
    const where = `(A.id === '${a}' && B.id === '${b}') || (A.id === '${b}' && B.id === '${a}')`;
    commands.push("-innerlines", `where=${where}`, "+", `name=pair${k}`, "target=dno");
  });
  pairs.forEach((_, k) => {
    commands.push("-dissolve", `target=pair${k}`);
    commands.push("-o", `target=pair${k}`, `pair${k}.json`, `precision=${PRECISION}`, "geojson-type=FeatureCollection");
  });
  const second = await runMapshaper(commands, { "dno.json": input });

  const lines = [];
  pairs.forEach(([a, b], k) => {
    const fc = second[`pair${k}.json`];
    const geoms = (fc?.features ?? []).filter((f) => f.geometry);
    if (geoms.length === 0) return;
    if (geoms.length !== 1) throw new Error(`inner line ${a}/${b} gave ${geoms.length} features`);
    lines.push(feature({ id: `${a}--${b}`, between: [a, b] }, asMulti(geoms[0].geometry)));
  });

  const areas = present.map((f) =>
    feature(
      { id: f.properties.id, dno: f.properties.dno, dno_full: f.properties.dno_full, area: f.properties.area },
      f.geometry,
    ),
  );
  return {
    files: [
      writeCollection("dno.geojson", SOURCES.neso, areas),
      writeCollection("dno-lines.geojson", SOURCES.neso, lines),
    ],
    ids,
    pairs: lines.map((l) => l.properties.id),
  };
}

async function buildLine(id, name, main) {
  const input = {
    type: "FeatureCollection",
    features: [{ type: "Feature", properties: { id }, geometry: { type: "LineString", coordinates: main.coordinates } }],
  };
  const out = await runMapshaper(
    [
      "-i", "line.json", "name=line",
      "-clip", `bbox=${BBOX.join(",")}`,
      "-simplify", SIMPLIFY.lines,
      "-o", "line.json", `precision=${PRECISION}`,
    ],
    { "line.json": JSON.stringify(input) },
  );
  const geoms = out["line.json"].features.filter((f) => f.geometry);
  if (geoms.length !== 1) throw new Error(`${id} gave ${geoms.length} features`);
  return writeCollection(`${id}.geojson`, SOURCES.osm, [feature({ id, name }, asMulti(geoms[0].geometry))]);
}

// ---------------------------------------------------------------------------

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const m25Ways = JSON.parse(readRaw("m25-raw.json")).elements.filter((e) => e.type === "way");
  const thamesWays = JSON.parse(readRaw("thames-raw.json")).elements.filter((e) => e.type === "way");
  const m25 = mainLine(m25Ways);
  const thames = mainLine(thamesWays);

  const areas = await buildAreas(readRaw("lad-bgc.geojson"), m25Ways, m25.coordinates);
  const dno = await buildDno(readRaw("dno-2024.geojson"));
  const files = [
    ...areas.files,
    ...dno.files,
    await buildLine("m25", "M25", closeLoop(m25)),
    await buildLine("thames", "River Thames", thames),
  ];

  console.log("data/geo/");
  for (const f of files) console.log(`  ${f.file.padEnd(20)} ${String(f.bytes).padStart(8)} bytes  ${f.features} features`);
  console.log("\nRing authorities (km of the drawn M25 line inside; * = listed by name):");
  for (const r of areas.ring) {
    console.log(`  ${r.id} ${r.name.padEnd(26)} ${(r.m25_m / 1000).toFixed(2).padStart(6)}${r.listed ? " *" : ""}`);
  }
  console.log("\nLondon boroughs crossed by the M25 (km):");
  for (const [id, c] of [...areas.crossed].sort()) {
    if (id.startsWith("E09")) console.log(`  ${id} ${c.name.padEnd(26)} ${(c.metres / 1000).toFixed(2).padStart(6)}`);
  }
  console.log(`\nDNO licence areas: ${dno.ids.join(", ")}`);
  console.log(`DNO shared boundaries: ${dno.pairs.join(", ")}`);
  const gap = closeLoop(m25).gap;
  console.log(`\nM25 main line ${(m25.length / 1000).toFixed(1)} km from ${m25Ways.length} OSM ways, closed with a ${(gap / 1000).toFixed(1)} km segment at Dartford`);
  console.log(`Thames main line ${(thames.length / 1000).toFixed(1)} km from ${thamesWays.length} OSM ways`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
