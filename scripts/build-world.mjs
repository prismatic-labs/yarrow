// Build the small world locator (data/geo/world.geojson) from Natural Earth country outlines.
//
// It shows where a route's real cases happened when that is outside the London map: Ukraine,
// the United States, Hong Kong, or the UK as a whole. Countries only; no sites, no cities.
//
// Inputs, checked against data/raw/MANIFEST.json:
//   ne_110m_admin_0_countries.geojson  every country at 1:110m
//   ne_50m_admin_0_countries.geojson   used for Hong Kong, which 1:110m does not separate, Singapore,
//                                      which 1:110m leaves out, and the UK and Ireland, which the
//                                      locator shows close up
//
//   ne_10m_airports.geojson            airports; those inside the UK outline become uk-airports.geojson
//
// Output: WGS84, [lng, lat], 2 decimal places (about 1 km), Antarctica left out.
// The build is deterministic: features sorted by id, fixed key order, no timestamps.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mapshaper from "mapshaper";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RAW_DIR = path.join(ROOT, "data", "raw");
const OUT = path.join(ROOT, "data", "geo", "world.geojson");
const OUT_AIRPORTS = path.join(ROOT, "data", "geo", "uk-airports.geojson");
const DECIMALS = 2;
// Taken from 1:50m instead: Hong Kong, which 1:110m merges into China, Singapore, which 1:110m leaves out
// (the daily log cites sources written there), and the UK and Ireland, shown close up.
const FROM_50M = ["GB", "HK", "IE", "SG"];

function readRaw(file) {
  const manifest = JSON.parse(fs.readFileSync(path.join(RAW_DIR, "MANIFEST.json"), "utf8"));
  const entry = manifest.files.find((f) => f.file === file);
  if (!entry) throw new Error(`${file} is not listed in data/raw/MANIFEST.json`);
  const buf = fs.readFileSync(path.join(RAW_DIR, file));
  const sha = createHash("sha256").update(buf).digest("hex");
  if (sha !== entry.sha256) throw new Error(`${file}: sha256 ${sha} does not match the manifest (${entry.sha256})`);
  return buf.toString("utf8");
}

const round = (x) => {
  const f = 10 ** DECIMALS;
  const v = Math.round(x * f) / f;
  return v === 0 ? 0 : v;
};
const roundCoords = (c) => (typeof c[0] === "number" ? c.map(round) : c.map(roundCoords));

// ISO 3166-1 alpha-2 where Natural Earth has one, otherwise its own three-letter code.
const idOf = (p) => (p.ISO_A2_EH && p.ISO_A2_EH !== "-99" ? p.ISO_A2_EH : p.ADM0_A3);

async function simplify(text, keep) {
  const out = await mapshaper.applyCommands(
    ["-quiet", "-i", "in.json", "-simplify", `${keep}%`, "keep-shapes", "-o", "out.json", "format=geojson"],
    { "in.json": text },
  );
  return JSON.parse(String(out["out.json"]));
}

async function main() {
  const world = JSON.parse(readRaw("ne_110m_admin_0_countries.geojson"));
  const fine = JSON.parse(readRaw("ne_50m_admin_0_countries.geojson"));
  const keepWorld = world.features.filter((f) => idOf(f.properties) !== "AQ" && !FROM_50M.includes(idOf(f.properties)));
  const extra = fine.features.filter((f) => FROM_50M.includes(idOf(f.properties)));
  const slim = (fs_) => ({
    type: "FeatureCollection",
    features: fs_.map((f) => ({ type: "Feature", properties: { id: idOf(f.properties), name: f.properties.NAME }, geometry: f.geometry })),
  });
  const a = await simplify(JSON.stringify(slim(keepWorld)), 40);
  const b = await simplify(JSON.stringify(slim(extra)), 30);
  const features = [...a.features, ...b.features]
    .filter((f) => f.geometry)
    .map((f) => ({
      type: "Feature",
      properties: { id: f.properties.id, name: f.properties.name },
      geometry: { type: f.geometry.type, coordinates: roundCoords(f.geometry.coordinates) },
    }))
    .sort((x, y) => (x.properties.id < y.properties.id ? -1 : x.properties.id > y.properties.id ? 1 : 0));
  const meta = { generated_by: "scripts/build-world.mjs", source: "natural-earth-admin0", decimals: DECIMALS };
  const text =
    `{"type":"FeatureCollection","yarrow":${JSON.stringify(meta)},"features":[\n` +
    features.map((f) => JSON.stringify(f)).join(",\n") +
    "\n]}\n";
  fs.writeFileSync(OUT, text);
  console.log(`world.geojson: ${features.length} countries, ${Buffer.byteLength(text)} bytes`);
}

// Ray casting on every ring of a Polygon or MultiPolygon (holes count as outside).
function inside([x, y], geometry) {
  const polys = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  let hit = false;
  for (const poly of polys)
    for (const ring of poly)
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i];
        const [xj, yj] = ring[j];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
      }
  return hit;
}

async function airports() {
  const fine = JSON.parse(readRaw("ne_50m_admin_0_countries.geojson"));
  const gb = fine.features.find((f) => idOf(f.properties) === "GB").geometry;
  const all = JSON.parse(readRaw("ne_10m_airports.geojson"));
  const features = all.features
    .filter((f) => inside(f.geometry.coordinates, gb))
    .map((f) => ({
      type: "Feature",
      properties: { id: f.properties.iata_code, name: f.properties.name, type: f.properties.type, scalerank: f.properties.scalerank },
      geometry: { type: "Point", coordinates: roundCoords(f.geometry.coordinates) },
    }))
    .sort((x, y) => (x.properties.id < y.properties.id ? -1 : x.properties.id > y.properties.id ? 1 : 0));
  const meta = { generated_by: "scripts/build-world.mjs", source: "natural-earth-airports", decimals: DECIMALS };
  const text =
    `{"type":"FeatureCollection","yarrow":${JSON.stringify(meta)},"features":[\n` +
    features.map((f) => JSON.stringify(f)).join(",\n") +
    "\n]}\n";
  fs.writeFileSync(OUT_AIRPORTS, text);
  console.log(`uk-airports.geojson: ${features.length} airports`);
}

Promise.all([main(), airports()]).catch((e) => {
  console.error(e);
  process.exit(1);
});
