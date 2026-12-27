// Loads the canonical datasets at build time and builds lookups. Nothing here calls a network or an LLM.
import routesFile from "../../data/v1/routes.json";
import claimsFile from "../../data/v1/claims.json";
import sourcesFile from "../../data/v1/sources.json";
import incidentsFile from "../../data/v1/incidents.json";
import entitiesFile from "../../data/v1/entities.json";
import edgesFile from "../../data/v1/edges.json";
import logFile from "../../data/v1/log.json";
import computeFile from "../../data/v1/derived/compute-areas.json";
import electricityFile from "../../data/v1/derived/electricity-consumption-2024.json";
import { applyClockOverride, watchFromLog } from "../../scripts/lib/clock.mjs";
import type { Claim, ComputeAreas, Edge, ElectricityArea, Entity, HeadlineCheck, Impact, Incident, LogEntry, LogOrganisation, Route, Source, Step } from "./types";

export const routes = routesFile.routes as Route[];
export const steps = routesFile.steps as Step[];
export const log = logFile.entries as LogEntry[];
export const logOrganisations = (logFile as { organisations?: LogOrganisation[] }).organisations ?? [];
// The clock takes its answer from the newest log entry. A later check can come from the build environment (GitHub repository variables), not a commit.
const buildEnv: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {};
export const headlineChecks = (((routesFile as { headline_checks?: unknown[] }).headline_checks ?? []) as HeadlineCheck[]).map((h) =>
  h.watch ? { ...h, watch: applyClockOverride(watchFromLog(h.watch, log), buildEnv) } : h,
);
export const impacts = ((routesFile as { impacts?: unknown[] }).impacts ?? []) as Impact[];
export const ruleset = routesFile.ruleset_version;
export const claims = claimsFile.claims as Claim[];
export const sources = sourcesFile.sources as Source[];
export const incidents = incidentsFile.incidents as Incident[];
export const entities = entitiesFile.entities as Entity[];
export const edges = edgesFile.edges as Edge[];
export const compute = computeFile as unknown as ComputeAreas;
export const electricity = ((electricityFile as { areas?: ElectricityArea[] }).areas ?? []) as ElectricityArea[];

const byId = <T extends { id: string }>(xs: T[]) => new Map(xs.map((x) => [x.id, x]));
export const routeById = byId(routes);
export const stepById = byId(steps);
export const claimById = byId(claims);
export const sourceById = byId(sources);
export const incidentById = byId(incidents);
export const entityById = byId(entities);

export function stepsFor(route: Route): Step[] {
  return route.step_ids.map((id) => stepById.get(id)).filter((s): s is Step => Boolean(s));
}

export function claimsFor(ids: string[]): Claim[] {
  return ids.map((id) => claimById.get(id)).filter((c): c is Claim => Boolean(c));
}

export function sourcesForClaims(cs: Claim[]): Source[] {
  const seen = new Set<string>();
  const out: Source[] = [];
  for (const c of cs)
    for (const id of c.source_ids) {
      const s = sourceById.get(id);
      if (s && !seen.has(id)) {
        seen.add(id);
        out.push(s);
      }
    }
  return out;
}

// The bundle the interactive atlas needs, passed as one serialisable prop.
export interface AtlasData {
  routes: Route[];
  steps: Step[];
  claims: Claim[];
  sources: Source[];
  incidents: Incident[];
  entities: Entity[];
  compute: ComputeAreas;
  electricity: ElectricityArea[];
  ruleset: string;
  headlineChecks: HeadlineCheck[];
  impacts: Impact[];
}

export const atlasData: AtlasData = { routes, steps, claims, sources, incidents, entities, compute, electricity, ruleset, headlineChecks, impacts };
