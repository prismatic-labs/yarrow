// The log map, built at build time: the whole log for the map page, and one day at a time for each day's page.
import type { FeatureCollection } from "geojson";
import worldRaw from "../../data/geo/world.geojson?raw";
import { log, logOrganisations, sources } from "./data";
import { buildLogMap } from "./logmap";

export const world = JSON.parse(worldRaw) as FeatureCollection;
export const logMap = buildLogMap(world, logOrganisations, log, sources);
// One day's map places only that day's organisations, so that a small country with many organisations over the
// whole log (Switzerland has four) still has room for each of that day's dots on its own land.
export const dayMap = (date: string) => {
  const ids = new Set(log.filter((e) => e.date === date).flatMap((e) => [...e.items, ...(e.also ?? [])].flatMap((x) => x.org_ids ?? [])));
  return buildLogMap(world, logOrganisations.filter((o) => ids.has(o.id)), log, sources);
};
