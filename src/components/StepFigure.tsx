import { useEffect, useMemo, useRef, useState } from "react";
import type { FeatureCollection, Position } from "geojson";
import { Banknote, Bot, Cloud, Hospital, House, Monitor, Plane, Plug, Smartphone, TriangleAlert, User, type LucideIcon } from "lucide-react";
import type { FigureIcon, Incident, Qualifier, Step, StepFigure as Figure } from "../lib/types";
import { AI_INVOLVEMENT, COUNTRY, withBase } from "../lib/format";
import Locator, { loadWorld, type LocatorMark, type StageText } from "./Locator";

// The evidence for one step, drawn so its size can be seen: a pictogram count (one icon stands for a fixed
// number, after Otto Neurath's Isotype), a local map of where it happened, or a network map.
// Solid icons are things that happened; dotted outlines are what-ifs. A figure from a real case names the
// case and says whether AI played a part.

const ICON: Record<FigureIcon, LucideIcon> = { plane: Plane, house: House, person: User, monitor: Monitor, bot: Bot, banknote: Banknote, plug: Plug, alert: TriangleAlert, smartphone: Smartphone, hospital: Hospital, cloud: Cloud };
const ICON_NAME: Record<FigureIcon, string> = { plane: "plane", house: "house", person: "figure", monitor: "screen", bot: "agent", banknote: "note", plug: "plug", alert: "warning sign", smartphone: "phone", hospital: "hospital", cloud: "cloud" };

export function formatCount(v: number): string {
  if (v >= 1_000_000) {
    const m = v / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)} million`;
  }
  return v.toLocaleString("en-GB", { maximumFractionDigits: 1 });
}

const say = (value: number, q?: Qualifier) => {
  const n = formatCount(value);
  return q ? `${q === "about" ? "About" : q === "at least" ? "At least" : "More than"} ${n}` : n;
};

const yearOf = (i: Incident) => (i.event_date ? i.event_date.slice(0, 4) : "");

// The real case a figure comes from: the case whose sources the figure cites.
function caseFor(figure: Figure, cases: Incident[]): Incident | null {
  return cases.find((c) => c.claim_ids.some((id) => figure.claim_ids.includes(id))) ?? null;
}

function CaseLine({ c }: { c: Incident }) {
  return (
    <p className="fig-case">
      <span className="fig-case-k">{c.record_type === "controlled_evaluation" ? "Real test" : "Real case"} · {yearOf(c)}</span>
      <span className={`badge ai-${c.ai_involvement}`}>{AI_INVOLVEMENT[c.ai_involvement]}</span>
      <span className="fig-case-t">{c.title}</span>
    </p>
  );
}

export default function StepFigure({ figure, step, colour, cases = [], compact = false, fill }: { figure: Figure; step: Step; colour: string; cases?: Incident[]; compact?: boolean; fill?: StageText }) {
  const whatIf = step.evidence_class === "scenario_assumption";
  if (figure.kind === "place") {
    const marks: LocatorMark[] = (figure.places ?? []).map((p) => {
      const c = (p.incident_id ? cases.find((x) => x.id === p.incident_id) : undefined) ?? cases.find((x) => x.country === p.code);
      const country = COUNTRY[p.code] ?? p.code;
      return { code: p.code, label: p.label, short: c ? `${country} · ${yearOf(c)}` : country, ai: c?.ai_involvement };
    });
    return <Locator compact={compact} fill={fill} marks={marks} title={marks.length > 1 ? "Where they happened" : "Where it happened"} />;
  }
  if (figure.kind === "depends") return <Depends figure={figure} colour={colour} compact={compact} />;
  const real = whatIf ? null : caseFor(figure, cases);
  if (figure.kind === "bars") return <Bars figure={figure} real={real} compact={compact} />;
  if (figure.kind === "network") return <Network figure={figure} real={real} compact={compact} fill={fill} />;
  return <Pictogram figure={figure} colour={colour} whatIf={whatIf} compact={compact} real={real} />;
}

function Pictogram({ figure, colour, whatIf, compact, real }: { figure: Figure; colour: string; whatIf: boolean; compact: boolean; real: Incident | null }) {
  const unit = figure.unit ?? 1;
  const rows = figure.rows ?? [];
  // A muted row is context, so the other rows are the point and are drawn solid.
  const hasMuted = rows.some((r) => r.tone === "muted");
  // One key line per kind of icon, so rows that count different things say so.
  const keys = [...new Map(rows.map((r) => {
    const icon = r.icon ?? figure.icon ?? "person";
    const ul = r.unit_label ?? figure.unit_label ?? "";
    return [`${icon}|${ul}`, `each ${ICON_NAME[icon]} = ${formatCount(unit)} ${ul}`];
  })).values()];
  const most = Math.max(...rows.map((r) => r.value / unit));
  // Fewer icons can be bigger, so each count fills the panel; a hundred and more must still fit.
  const size = compact ? (most > 60 ? 11 : most > 20 ? 15 : 20) : most > 100 ? 21 : most > 60 ? 26 : most > 20 ? 30 : 38;
  return (
    <figure className={`pgram ${whatIf ? "whatif" : ""} ${compact ? "compact" : ""}`} style={{ ["--c" as string]: colour, ["--s" as string]: `${size}px` }}>
      {whatIf ? <span className="kicker pg-kick">What if: a planning assumption that has not happened</span> : null}
      {real ? <CaseLine c={real} /> : null}
      {rows.map((r, ri) => {
        const Icon = ICON[r.icon ?? figure.icon ?? "person"];
        const n = Math.ceil(r.value / unit - 1e-9);
        const hasPart = Boolean(r.part);
        // Warning signs are always drawn solid; otherwise solid marks the point when another row is context.
        const tone = r.tone === "muted" ? "muted" : hasMuted || (r.icon ?? figure.icon) === "alert" ? "strong" : "";
        return (
          <div className={`pg-row ${tone}`} key={ri}>
            <p className="pg-label">
              <b>{say(r.value, r.qualifier)}</b> {r.label}
            </p>
            <div className={`pg-icons ${hasPart ? "split" : ""}`} aria-hidden="true">
              {Array.from({ length: n }, (_, i) => {
                const shown = Math.min(1, Math.max(0, r.value / unit - i));
                const lit = r.part ? Math.min(1, Math.max(0, r.part.value / unit - i)) : 1;
                return (
                  <span className="pg-cell" key={i} style={{ width: `calc(var(--s) * ${shown})`, ["--i" as string]: i }}>
                    <Icon className="pg-base" size={size} strokeWidth={1.6} />
                    {lit > 0 ? (
                      <span className="pg-lit" style={{ width: `calc(var(--s) * ${lit})` }}>
                        <Icon size={size} strokeWidth={1.6} />
                      </span>
                    ) : null}
                  </span>
                );
              })}
            </div>
            {r.part ? (
              <p className="pg-part">
                <span className="pg-sw" aria-hidden="true" />
                <b>{say(r.part.value, r.part.qualifier)}</b> {r.part.label}
              </p>
            ) : null}
          </div>
        );
      })}
      <figcaption className="pg-key">
        {keys.map((k, i) => (i === 0 ? k.charAt(0).toUpperCase() + k.slice(1) : k)).join("; ")}
        {figure.caption ? <span className="pg-cap">{figure.caption}</span> : null}
      </figcaption>
    </figure>
  );
}

// Two or three lengths on the same scale, with the numbers large: the aviation drop, the grid queue.
function Bars({ figure, real, compact }: { figure: Figure; real: Incident | null; compact: boolean }) {
  const rows = figure.rows ?? [];
  const max = Math.max(...rows.map((r) => r.value));
  return (
    <figure className={`bars ${compact ? "compact" : ""}`}>
      {real ? <CaseLine c={real} /> : null}
      <p className="bars-h">{figure.heading}</p>
      {rows.map((r, i) => (
        <div className={`bars-row ${i === 0 ? "first" : "drop"}`} key={i}>
          <span className="bars-n">{r.qualifier ? <small>{r.qualifier === "about" ? "about" : r.qualifier} </small> : null}{formatCount(r.value)}</span>
          <span className="bars-track"><span className="bars-fill" style={{ width: `${(r.value / max) * 100}%` }} /></span>
          <span className="bars-l">{r.label}</span>
        </div>
      ))}
      <p className="bars-key">Both bars on the same scale</p>
      {figure.caption ? <p className="bars-cap">{figure.caption}</p> : null}
    </figure>
  );
}

// What relies on the thing a step is about, such as what data centres hold and run.
function Depends({ figure, colour, compact }: { figure: Figure; colour: string; compact: boolean }) {
  return (
    <figure className={`deps ${compact ? "compact" : ""}`} style={{ ["--c" as string]: colour }}>
      <span className="kicker deps-kick">What runs in data centres</span>
      <ul className="deps-grid">
        {(figure.items ?? []).map((it) => {
          const Icon = ICON[it.icon];
          return (
            <li key={it.label}>
              <Icon size={compact ? 20 : 30} strokeWidth={1.5} aria-hidden="true" />
              <span>{it.label}</span>
            </li>
          );
        })}
      </ul>
      {figure.caption ? <p className="pg-key">{figure.caption}</p> : null}
    </figure>
  );
}

// Route 08: the UK and its major airports, in the London map's visual code.
let airportsP: Promise<FeatureCollection> | null = null;
const loadAirports = () => (airportsP ??= fetch(withBase("data/geo/uk-airports.geojson")).then((r) => r.json() as Promise<FeatureCollection>));

const FRAME = { west: -8.9, east: 2.4, north: 59.4, south: 49.6 };
const KX = Math.cos((54.5 * Math.PI) / 180);
const NW = 400;
const NK = NW / ((FRAME.east - FRAME.west) * KX);
const NH = Math.round((FRAME.north - FRAME.south) * NK);
const npx = ([lng, lat]: Position): [number, number] => [Math.round((lng - FRAME.west) * KX * NK * 10) / 10, Math.round((FRAME.north - lat) * NK * 10) / 10];

function Network({ figure, real, compact, fill }: { figure: Figure; real: Incident | null; compact: boolean; fill?: StageText }) {
  const [geo, setGeo] = useState<[FeatureCollection, FeatureCollection] | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<[number, number]>([900, 900]);
  useEffect(() => {
    if (!fill || !boxRef.current || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setSize([e.contentRect.width || 900, e.contentRect.height || 900]));
    ro.observe(boxRef.current);
    return () => ro.disconnect();
  }, [fill]);
  useEffect(() => {
    let live = true;
    Promise.all([loadWorld(), loadAirports()]).then((g) => live && setGeo(g)).catch(() => undefined);
    return () => { live = false; };
  }, []);
  const land = useMemo(() => {
    if (!geo) return [];
    return geo[0].features
      .filter((f) => fill || ["GB", "IE", "FR", "BE", "NL", "IM"].includes(String(f.properties?.id)))
      .map((f) => {
        const g = f.geometry;
        const rings = g?.type === "Polygon" ? g.coordinates : g?.type === "MultiPolygon" ? g.coordinates.flat() : [];
        return { id: String(f.properties?.id), d: rings.map((r) => `M${r.map((p) => npx(p).join(",")).join("L")}Z`).join("") };
      });
  }, [geo, fill]);
  const ports = geo ? geo[1].features : [];
  if (fill) {
    // The UK, centred and padded, at the panel's shape; marks and labels keep their on-screen size.
    const ratio = size[0] / size[1];
    let spanY = NH * 1.18;
    let spanX = spanY * ratio;
    if (spanX < NW * 1.5) { spanX = NW * 1.5; spanY = spanX / ratio; }
    const vb = [NW / 2 - spanX / 2, NH / 2 - spanY / 2, spanX, spanY];
    const u = spanX / size[0];
    return (
      <div className="stage-map" ref={boxRef}>
        <svg className="stage-map-svg" viewBox={vb.map((v) => Math.round(v * 10) / 10).join(" ")} preserveAspectRatio="xMidYMid slice" role="img" aria-label={`Map of the UK with ${ports.length} major airports marked. ${figure.caption ?? ""}`}>
          <rect x={vb[0]} y={vb[1]} width={vb[2]} height={vb[3]} className="lc-sea" />
          {land.map((l) => <path key={l.id} d={l.d} className={l.id === "GB" ? "lc-on" : "lc-land"} />)}
          {ports.map((f) => {
            const [x, y] = npx((f.geometry as { coordinates: Position }).coordinates);
            const big = Number(f.properties?.scalerank ?? 9) <= 6;
            return (
              <g key={String(f.properties?.id)}>
                <circle cx={x} cy={y} r={(big ? 4 : 3) * u} className="nm-port" />
                {big ? (
                  <text x={x + 8 * u} y={y + 4 * u} className="lc-label" style={{ fontSize: 11 * u }}>
                    {String(f.properties?.name).replace(/ Int'l$/, "").replace(/^London /, "")}
                  </text>
                ) : null}
              </g>
            );
          })}
        </svg>
        <div className="map-caption">
          <span className="kicker">{fill.kicker}</span>
          {fill.caption ?? figure.caption}
        </div>
        <div className="map-legend">
          <div className="lg">
            <span className="sw area" style={{ background: "rgba(229,165,76,0.25)", border: "1.2px solid #e5a54c" }} />
            <span>UK airspace, where flights were restricted{real ? `, ${yearOf(real)}` : ""}{real ? <span className={`badge ai-${real.ai_involvement}`}>{AI_INVOLVEMENT[real.ai_involvement]}</span> : null}</span>
          </div>
          <div className="lg"><span className="lc-dot" />Major airports, for reference</div>
        </div>
      </div>
    );
  }
  return (
    <figure className={`netmap ${compact ? "compact" : ""}`}>
      <span className="kicker">Where it happened: all UK airspace</span>
      <svg viewBox={`0 0 ${NW} ${NH}`} role="img" aria-label={`Map of the UK with ${ports.length} major airports marked. ${figure.caption ?? ""}`}>
        <rect width={NW} height={NH} className="lc-sea" />
        {land.map((l) => <path key={l.id} d={l.d} className={l.id === "GB" ? "lc-on" : "lc-land"} />)}
        {ports.map((f) => {
          const [x, y] = npx((f.geometry as { coordinates: Position }).coordinates);
          const big = Number(f.properties?.scalerank ?? 9) <= 6;
          const right = x > NW - 110;
          return (
            <g key={String(f.properties?.id)}>
              <circle cx={x} cy={y} r={big ? 3.5 : 2.5} className="nm-port" />
              {big && !compact ? (
                <text x={right ? x - 7 : x + 7} y={y + 3.5} textAnchor={right ? "end" : "start"} className="lc-label" style={{ fontSize: 10 }}>
                  {String(f.properties?.name).replace(/ Int'l$/, "").replace(/^London /, "")}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
      <ul className="lc-key">
        <li>
          <span className="lc-sw" aria-hidden="true" />
          <span>
            UK airspace, where flights were restricted{real ? `, ${yearOf(real)}` : ""}
            {real ? <span className={`badge ai-${real.ai_involvement}`}>{AI_INVOLVEMENT[real.ai_involvement]}</span> : null}
          </span>
        </li>
        <li><span className="lc-dot" aria-hidden="true" /><span>Major airports, for reference</span></li>
      </ul>
      {figure.caption ? <p className="pg-key">{figure.caption}</p> : null}
    </figure>
  );
}
