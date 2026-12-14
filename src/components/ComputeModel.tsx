import { useEffect, useMemo, useRef, useState } from "react";
import type { ComputeAreas, ComputeBlock, ElectricityArea, GroupName } from "../lib/types";
import { PRESETS, runModel, type ModelBaseline } from "../lib/model";
import { formatGwh, formatMw, pct } from "../lib/format";
import { DEFAULT_SETTINGS, calculationText, hasModelQuery, settingsFromQuery, settingsToQuery } from "../lib/share";

const CORRIDOR_LABEL: Record<string, string> = {
  ring: "Whole ring",
  west: "West",
  east: "East",
  north: "North fringe",
  south: "South fringe",
  inner: "Inner London",
};

interface Props {
  compute: ComputeAreas;
  electricity: ElectricityArea[];
}

function cell(block: ComputeBlock, g: GroupName, measure: "it_load_mw" | "max_proposed_mw") {
  const c = block.groups[g];
  const m = c?.[measure];
  return { sites: c?.sites ?? 0, sum: m && !m.suppressed ? m.sum : null, disclosed: m?.disclosed ?? 0, withheld: Boolean(m?.suppressed) };
}

export function baselineFor(scope: string, compute: ComputeAreas, electricity: ElectricityArea[]) {
  const block: ComputeBlock | undefined = scope === "ring" ? compute.ring_total : compute.corridors.find((c) => c.corridor === scope);
  if (!block) return null;
  const op = cell(block, "operating", "it_load_mw");
  const ap = cell(block, "approved", "max_proposed_mw");
  const pr = cell(block, "proposed", "max_proposed_mw");
  const codes = new Set(compute.areas.filter((a) => scope === "ring" || a.corridor === scope).map((a) => a.la_code));
  const elec = electricity.filter((e) => codes.has(e.la_code));
  const local = elec.reduce((s, e) => s + e.total_gwh, 0);
  const sitesTotal = op.sites + ap.sites + pr.sites;
  const disclosed = (op.sum != null ? op.disclosed : 0) + (ap.sum != null ? ap.disclosed : 0) + (pr.sum != null ? pr.disclosed : 0);
  const baseline: ModelBaseline = {
    installedItMw: op.sum ?? 0,
    approvedMw: ap.sum ?? 0,
    proposedMw: pr.sum ?? 0,
    sitesTotal,
    sitesWithoutFigure: sitesTotal - disclosed,
    localConsumptionGwh: elec.length === codes.size && local > 0 ? local : null,
  };
  return { baseline, op, ap, pr, laCount: codes.size, elecCount: elec.length };
}

export default function ComputeModel({ compute, electricity }: Props) {
  const scopes = useMemo(
    () => ["ring", ...compute.corridors.map((c) => c.corridor)].filter((s) => {
      const b = baselineFor(s, compute, electricity);
      return b && b.op.sum != null;
    }),
    [compute, electricity],
  );
  const [scope, setScopeRaw] = useState(DEFAULT_SETTINGS.scope);
  const [approvedShare, setApprovedRaw] = useState(DEFAULT_SETTINGS.approvedShare);
  const [proposedShare, setProposedRaw] = useState(DEFAULT_SETTINGS.proposedShare);
  const [utilisation, setUtilRaw] = useState<number>(DEFAULT_SETTINGS.utilisation);
  const [pue, setPueRaw] = useState<number>(DEFAULT_SETTINGS.pue);
  const [copied, setCopied] = useState<"" | "calc" | "link" | "failed">("");
  const [fallbackText, setFallbackText] = useState<string | null>(null);

  // Settings travel in the link: a shared link opens with the same area, scenario and assumptions.
  const touched = useRef(false);
  const touch = <T,>(set: (v: T) => void) => (v: T) => { touched.current = true; set(v); };
  const setScope = touch(setScopeRaw);
  const setApproved = touch(setApprovedRaw);
  const setProposed = touch(setProposedRaw);
  const setUtil = touch(setUtilRaw);
  const setPue = touch(setPueRaw);
  useEffect(() => {
    if (!hasModelQuery(window.location.search)) return;
    const s = settingsFromQuery(window.location.search, scopes);
    setScopeRaw(s.scope);
    setApprovedRaw(s.approvedShare);
    setProposedRaw(s.proposedShare);
    setUtilRaw(s.utilisation);
    setPueRaw(s.pue);
    touched.current = true;
  }, [scopes]);
  const settings = { scope, approvedShare, proposedShare, utilisation, pue };
  const shareUrl = () => `${window.location.origin}${window.location.pathname}?${settingsToQuery(settings)}#model`;
  useEffect(() => {
    if (!touched.current) return;
    window.history.replaceState(window.history.state, "", `${window.location.pathname}?${settingsToQuery(settings)}#model`);
  }, [scope, approvedShare, proposedShare, utilisation, pue]);

  const b = baselineFor(scope, compute, electricity);
  if (!b) return null;
  const r = runModel(b.baseline, { approvedShare, proposedShare, utilisation, pue });
  const activePreset = PRESETS.find((p) => p.approvedShare === approvedShare && p.proposedShare === proposedShare)?.id;
  const local = b.baseline.localConsumptionGwh;
  const barMax = (local ?? 0) + r.addedAnnualGwh || 1;
  const reviewed = (compute as { source?: { last_reviewed_range?: string[] } }).source?.last_reviewed_range?.[1];
  const reviewedTo = reviewed ? new Date(`${reviewed}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }) : "the date in the data file";

  const copy = async (what: "calc" | "link") => {
    const url = shareUrl();
    const text =
      what === "link"
        ? url
        : calculationText({
            settings,
            itMw: r.itMw,
            annualGwh: r.annualGwh,
            addedAnnualGwh: r.addedAnnualGwh,
            addedShareOfLocalUse: r.addedShareOfLocalUse,
            localGwh: local,
            laCount: b.laCount,
            sitesLeftOut: b.baseline.sitesWithoutFigure,
            sitesTotal: b.baseline.sitesTotal,
            reviewedTo,
            url,
          });
    try {
      await navigator.clipboard.writeText(text);
      setFallbackText(null);
      setCopied(what);
    } catch {
      // Some browsers block the clipboard: show the text so it can be copied by hand.
      setFallbackText(text);
      setCopied("failed");
    }
    window.setTimeout(() => setCopied((c) => (c === what ? "" : c)), 2500);
  };

  return (
    <div className="model" id="model" aria-labelledby="model-title">
      <span className="kicker">Model · deterministic, no forecasts</span>
      <h3 id="model-title" style={{ marginTop: 6 }}>How much electricity could this compute use?</h3>
      <p className="intro">
        Start from the capacity stated for sites in the London Compute Ring, choose how much of the pipeline gets built, and set how hard the buildings run. Every number below is arithmetic on those choices. It is data-centre compute; the AI share is not published.
      </p>

      <div className="seg-ctl" role="group" aria-label="Area">
        {scopes.map((s) => (
          <button key={s} aria-pressed={scope === s} onClick={() => setScope(s)}>
            {CORRIDOR_LABEL[s] ?? s}
          </button>
        ))}
      </div>

      <div className="seg-ctl" role="group" aria-label="Scenario">
        {PRESETS.map((p) => (
          <button key={p.id} aria-pressed={activePreset === p.id} onClick={() => { setApproved(p.approvedShare); setProposed(p.proposedShare); }}>
            {p.label}
          </button>
        ))}
      </div>

      <div className="ctl">
        <label htmlFor="m-ap">
          <span>Approved capacity built ({b.ap.sites} sites{b.ap.withheld ? ", figure withheld" : `, ${formatMw(b.ap.sum)}`})</span>
          <span className="v">{Math.round(approvedShare * 100)}%</span>
        </label>
        <input id="m-ap" type="range" min={0} max={100} step={5} value={approvedShare * 100} onChange={(e) => setApproved(Number(e.target.value) / 100)} disabled={b.ap.sum == null} />
      </div>
      <div className="ctl">
        <label htmlFor="m-pr">
          <span>Proposed capacity built ({b.pr.sites} sites{b.pr.withheld ? ", figure withheld" : `, ${formatMw(b.pr.sum)}`})</span>
          <span className="v">{Math.round(proposedShare * 100)}%</span>
        </label>
        <input id="m-pr" type="range" min={0} max={100} step={5} value={proposedShare * 100} onChange={(e) => setProposed(Number(e.target.value) / 100)} disabled={b.pr.sum == null} />
        <span className="hint">Proposed includes schemes in planning and announced projects. A connection request or planning application is not a building.</span>
      </div>
      <div className="ctl">
        <label htmlFor="m-u"><span>Utilisation (share of IT capacity in use)</span><span className="v">{Math.round(utilisation * 100)}%</span></label>
        <input id="m-u" type="range" min={40} max={70} step={1} value={Math.round(utilisation * 100)} onChange={(e) => setUtil(Number(e.target.value) / 100)} />
        <span className="hint">40, 55 and 70 per cent are the Cloud Kettle Index's low, central and high assumptions.</span>
      </div>
      <div className="ctl">
        <label htmlFor="m-pue"><span>PUE (building power ÷ IT power)</span><span className="v">{pue.toFixed(2)}</span></label>
        <input id="m-pue" type="range" min={120} max={160} step={1} value={Math.round(pue * 100)} onChange={(e) => setPue(Number(e.target.value) / 100)} />
        <span className="hint">1.2, 1.4 and 1.6 are the same tool's assumptions. Lower means more efficient.</span>
      </div>

      <div className="results" aria-live="polite">
        <div className="res blue">
          <div className="rl">IT capacity in this scenario</div>
          <div className="rv">{formatMw(r.itMw)}</div>
          <div className="rs">{formatMw(b.baseline.installedItMw)} operating today, plus {formatMw(r.addedItMw)}</div>
        </div>
        <div className="res">
          <div className="rl">Average building power</div>
          <div className="rv">{formatMw(r.facilityMw)}</div>
          <div className="rs">An estimate from the model</div>
        </div>
        <div className="res amber">
          <div className="rl">Electricity a year</div>
          <div className="rv">{formatGwh(r.annualGwh)}</div>
          <div className="rs">of which {formatGwh(r.addedAnnualGwh)} is new</div>
        </div>
        <div className="res amber">
          <div className="rl">New demand against local use</div>
          <div className="rv">+{pct(r.addedShareOfLocalUse)}</div>
          <div className="rs">
            {local != null ? `on top of ${formatGwh(local)} metered in ${b.laCount} host authorities in 2024 (DESNZ)` : "Local figures incomplete for this area"}
          </div>
        </div>
      </div>

      {local != null ? (
        <div className="bar" aria-hidden="true">
          <div className="track">
            <div className="fill" style={{ width: `${(local / barMax) * 100}%`, background: "var(--rule-2)", opacity: 1 }} />
            <div className="fill" style={{ width: `${(Math.min(r.installedAnnualGwh, local) / barMax) * 100}%` }} />
            <div className="fill add" style={{ left: `${(local / barMax) * 100}%`, width: `${(r.addedAnnualGwh / barMax) * 100}%` }} />
          </div>
          <div className="cap">
            <span>
              <span style={{ color: "var(--ivory-3)" }}>■</span> 2024 local use <span style={{ color: "var(--blue)", marginLeft: 8 }}>■</span> operating data centres (modelled) <span style={{ color: "var(--amber)", marginLeft: 8 }}>■</span> new
            </span>
          </div>
        </div>
      ) : null}

      <div className="model-share">
        <button type="button" className="share-btn" onClick={() => copy("calc")}>Copy this calculation</button>
        <button type="button" className="srcbtn" onClick={() => copy("link")}>Copy a link to these settings</button>
        <span className="share-status" role="status">
          {copied === "calc" ? "Copied: the result, with its area, year, assumptions and exclusions." : copied === "link" ? "Link copied." : copied === "failed" ? "Your browser blocked copying. Select the text below instead." : ""}
        </span>
        {fallbackText ? <textarea className="share-fallback" readOnly value={fallbackText} rows={7} onFocus={(e) => e.currentTarget.select()} /> : null}
      </div>

      <p className="formula">
        IT MW = operating + {Math.round(approvedShare * 100)}% × approved + {Math.round(proposedShare * 100)}% × proposed
        <br />
        GWh a year = IT MW × {utilisation.toFixed(2)} utilisation × {pue.toFixed(2)} PUE × 8,760 h ÷ 1,000
        <br />
        {b.baseline.sitesWithoutFigure} of {b.baseline.sitesTotal} sites are left out of the capacity calculation because their figure is missing or their group total is withheld. Comparing a modelled load with metered local use shows scale only: data centres already operating are part of the 2024 figure.
      </p>
    </div>
  );
}
