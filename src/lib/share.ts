// Route 04 settings travel in the link, and a calculation can be copied as one plain-English paragraph
// that keeps its area, baseline year, assumptions and exclusions attached.
import { PUE, UTILISATION } from "./model";
import { formatGwh, formatMw, pct } from "./format";

export interface ModelSettings {
  scope: string;
  approvedShare: number; // 0..1
  proposedShare: number; // 0..1
  utilisation: number; // 0..1
  pue: number;
}

export const DEFAULT_SETTINGS: ModelSettings = {
  scope: "ring",
  approvedShare: 1,
  proposedShare: 0,
  utilisation: UTILISATION.central,
  pue: PUE.central,
};

// The query string uses whole percentages and a two-decimal PUE, so a link reads the way the sliders do.
export function settingsToQuery(s: ModelSettings): string {
  const q = new URLSearchParams({
    area: s.scope,
    approved: String(Math.round(s.approvedShare * 100)),
    proposed: String(Math.round(s.proposedShare * 100)),
    util: String(Math.round(s.utilisation * 100)),
    pue: s.pue.toFixed(2),
  });
  return q.toString();
}

const snap = (x: number, lo: number, hi: number, step: number) => Math.min(hi, Math.max(lo, Math.round(x / step) * step));

// Anything missing or out of range falls back to the default, so a damaged link still opens a valid model.
export function settingsFromQuery(query: string, scopes: string[], base: ModelSettings = DEFAULT_SETTINGS): ModelSettings {
  const q = new URLSearchParams(query);
  const num = (k: string) => {
    const v = q.get(k);
    if (v == null || v.trim() === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const area = q.get("area");
  const approved = num("approved");
  const proposed = num("proposed");
  const util = num("util");
  const pue = num("pue");
  return {
    scope: area && scopes.includes(area) ? area : base.scope,
    approvedShare: approved == null ? base.approvedShare : snap(approved, 0, 100, 5) / 100,
    proposedShare: proposed == null ? base.proposedShare : snap(proposed, 0, 100, 5) / 100,
    utilisation: util == null ? base.utilisation : snap(util, UTILISATION.low * 100, UTILISATION.high * 100, 1) / 100,
    pue: pue == null ? base.pue : snap(pue * 100, PUE.low * 100, PUE.high * 100, 1) / 100,
  };
}

export function hasModelQuery(query: string): boolean {
  const q = new URLSearchParams(query);
  return ["area", "approved", "proposed", "util", "pue"].some((k) => q.has(k));
}

export const AREA_PHRASE: Record<string, string> = {
  ring: "the London Compute Ring (London and the towns around the M25)",
  west: "the west of the London Compute Ring",
  east: "the east of the London Compute Ring",
  north: "the northern fringe of the London Compute Ring",
  south: "the southern fringe of the London Compute Ring",
  inner: "inner London",
};

export interface CalcFacts {
  settings: ModelSettings;
  itMw: number;
  annualGwh: number;
  addedAnnualGwh: number;
  addedShareOfLocalUse: number | null;
  localGwh: number | null;
  laCount: number;
  sitesLeftOut: number;
  sitesTotal: number;
  reviewedTo: string; // e.g. "December 2026"
  url: string;
}

export function calculationText(f: CalcFacts): string {
  const s = f.settings;
  const area = AREA_PHRASE[s.scope] ?? s.scope;
  const compare =
    f.localGwh != null && f.addedShareOfLocalUse != null
      ? ` That new demand is about ${pct(f.addedShareOfLocalUse)} on top of the ${formatGwh(f.localGwh)} of electricity metered in its ${f.laCount} host local authorities in 2024 (DESNZ).`
      : " Local 2024 electricity figures are incomplete for this area, so there is no comparison.";
  return [
    `Data centres in ${area} could use about ${formatGwh(f.annualGwh)} of electricity a year, of which ${formatGwh(f.addedAnnualGwh)} would be new demand.${compare}`,
    `Assumptions: sites operating today plus ${Math.round(s.approvedShare * 100)}% of approved and ${Math.round(s.proposedShare * 100)}% of proposed capacity (${formatMw(f.itMw)} of IT capacity), ${Math.round(s.utilisation * 100)}% utilisation and a PUE of ${s.pue.toFixed(2)}.`,
    `This covers all data-centre compute; the AI share is not published. ${f.sitesLeftOut} of ${f.sitesTotal} sites are left out because their capacity figure is missing or withheld, so the result is a floor. Site data reviewed to ${f.reviewedTo}.`,
    `Modelled with Yarrow (beta), Prismatic Labs: ${f.url}`,
  ].join("\n");
}
