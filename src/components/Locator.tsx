import { useEffect, useMemo, useRef, useState } from "react";
import type { FeatureCollection, Position } from "geojson";
import type { AiInvolvement } from "../lib/types";
import { AI_INVOLVEMENT, withBase } from "../lib/format";

// Where a route's real cases happened, when that is outside the London map. Countries only, in the
// London map's visual code: navy land with slate borders, real events in amber, monospace labels.

export interface LocatorMark {
  code: string; // ISO 3166-1 alpha-2, as in incidents.json
  label: string; // the legend line
  short?: string; // the label on the map, such as "Ukraine · 2015"
  ai?: AiInvolvement;
}

const W = 720;
const NORTH = 84;
const SOUTH = -58;
const K = W / 360;
const H = Math.round((NORTH - SOUTH) * K);
const LONDON: Position = [-0.13, 51.51];

const px = ([lng, lat]: Position): [number, number] => [Math.round((lng + 180) * K * 10) / 10, Math.round((NORTH - lat) * K * 10) / 10];

let world: Promise<FeatureCollection> | null = null;
export const loadWorld = () => (world ??= fetch(withBase("data/geo/world.geojson")).then((r) => r.json() as Promise<FeatureCollection>));

function ringsOf(g: FeatureCollection["features"][number]["geometry"]): Position[][] {
  if (!g) return [];
  if (g.type === "Polygon") return g.coordinates;
  if (g.type === "MultiPolygon") return g.coordinates.flat();
  return [];
}

const pathOf = (rings: Position[][]) => rings.map((r) => `M${r.map((p) => px(p).join(",")).join("L")}Z`).join("");

type Box = [number, number, number, number]; // west, south, east, north
const boxOf = (pts: Position[]): Box => {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
// Frame a country by its largest part, so the contiguous US is not stretched across the Pacific by Alaska.
function mainBox(g: FeatureCollection["features"][number]["geometry"]): Box | null {
  if (!g) return null;
  const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
  let best: Box | null = null;
  for (const poly of polys) {
    const b = boxOf(poly[0]);
    if (!best || (b[2] - b[0]) * (b[3] - b[1]) > (best[2] - best[0]) * (best[3] - best[1])) best = b;
  }
  return best;
}
// The view: London plus every highlighted country, padded, at least 24 degrees wide, at the given shape.
export function frame(boxes: Box[], ratio = W / H, padFrac = 0.12): [number, number, number, number] {
  if (!boxes.length) {
    // Worldwide: the whole map, cropped to the shape.
    const spanY = Math.min(NORTH - SOUTH, 360 / ratio);
    const [x0, y0] = px([-180, (NORTH + SOUTH) / 2 + spanY / 2]);
    return [x0, y0, spanY * ratio * K, spanY * K];
  }
  let [w, s, e, n] = [LONDON[0], LONDON[1], LONDON[0], LONDON[1]];
  for (const b of boxes) { w = Math.min(w, b[0]); s = Math.min(s, b[1]); e = Math.max(e, b[2]); n = Math.max(n, b[3]); }
  const padX = Math.max(4, (e - w) * padFrac);
  const padY = Math.max(3, (n - s) * 0.15);
  [w, s, e, n] = [w - padX, s - padY, e + padX, n + padY];
  let spanX = Math.max(24, e - w);
  let spanY = n - s;
  if (spanX / spanY < ratio) spanX = spanY * ratio;
  else spanY = spanX / ratio;
  const cx = (w + e) / 2;
  const cy = (s + n) / 2;
  const [x0, y0] = px([cx - spanX / 2, cy + spanY / 2]);
  return [x0, y0, spanX * K, spanY * K];
}

export interface WorldwideCase {
  label: string;
  ai?: AiInvolvement;
}

// Full-panel mode, laid out like the London map: the map fills the stage, with a caption box at the top
// left and a key at the bottom left.
export interface StageText {
  kicker: string;
  caption?: string;
}

export default function Locator({ marks, worldwide, title, compact = false, fill }: { marks: LocatorMark[]; worldwide?: WorldwideCase[]; title: string; compact?: boolean; fill?: StageText }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<[number, number]>([900, 900]);
  useEffect(() => {
    if (!fill || !boxRef.current || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setSize([e.contentRect.width || 900, e.contentRect.height || 900]));
    ro.observe(boxRef.current);
    return () => ro.disconnect();
  }, [fill]);
  const [geo, setGeo] = useState<FeatureCollection | null>(null);
  useEffect(() => {
    let live = true;
    loadWorld().then((g) => live && setGeo(g)).catch(() => undefined);
    return () => { live = false; };
  }, []);
  // Several cases in one country share one map label, with every year ("United States · 2023, 2026").
  const byCode = useMemo(() => {
    const m = new Map<string, LocatorMark>();
    for (const mk of marks) {
      const prev = m.get(mk.code);
      if (!prev) m.set(mk.code, mk);
      else {
        const country = (prev.short ?? prev.code).split(" · ")[0];
        const years = [...(prev.short ?? "").matchAll(/\d{4}/g), ...(mk.short ?? "").matchAll(/\d{4}/g)].map((x) => x[0]);
        m.set(mk.code, { ...prev, short: `${country} · ${[...new Set(years)].sort().join(", ")}` });
      }
    }
    return m;
  }, [marks]);
  const shapes = useMemo(() => {
    if (!geo) return null;
    return geo.features.map((f) => {
      const id = String(f.properties?.id ?? "");
      const rings = ringsOf(f.geometry);
      const box = boxOf(rings.flat().length ? rings.flat() : [[0, 0]]);
      const main = byCode.has(id) ? mainBox(f.geometry) : null;
      const anchor = main ?? box;
      return { id, d: pathOf(rings), on: byCode.has(id), small: box[2] - box[0] < 4, main, centre: [(anchor[0] + anchor[2]) / 2, (anchor[1] + anchor[3]) / 2] as Position };
    });
  }, [geo, byCode]);
  const view = useMemo(
    () => frame((shapes ?? []).filter((s) => s.on && s.main).map((s) => s.main as Box), fill ? size[0] / size[1] : W / H, fill ? 0.3 : 0.12),
    [shapes, fill, size],
  );
  // Marks and labels keep the same on-screen size at any zoom.
  const u = fill ? view[2] / size[0] : view[2] / W;
  const [lx, ly] = px(LONDON);
  const fs = fill ? 11 * u : (compact ? 15 : 13) * u;
  const ariaMap = `Map. ${marks.map((m) => `${m.label}${m.ai ? `, ${AI_INVOLVEMENT[m.ai]}` : ""}`).join(". ")}${worldwide?.length ? `. ${worldwide.map((w) => `${w.label}${w.ai ? `, ${AI_INVOLVEMENT[w.ai]}` : ""}`).join(". ")}` : ""}`;
  const drawing = (
    <>
      <rect x={view[0]} y={view[1]} width={view[2]} height={view[3]} className="lc-sea" />
      {shapes?.filter((s) => !s.on).map((s) => <path key={s.id} d={s.d} className="lc-land" />)}
      {shapes?.filter((s) => s.on).map((s) => <path key={s.id} d={s.d} className="lc-on" />)}
      {shapes?.filter((s) => s.on && s.small).map((s) => {
        const [x, y] = px(s.centre);
        return <circle key={`r-${s.id}`} cx={x} cy={y} r={(fill ? 10 : 9) * u} className="lc-ring" />;
      })}
      {!compact
        ? shapes?.filter((s) => s.on).map((s) => {
            const [x, y] = px(s.centre);
            const m = byCode.get(s.id);
            return (
              <text key={`t-${s.id}`} x={x} y={y + (s.small ? 24 : 4) * u} textAnchor="middle" className="lc-label on" style={{ fontSize: fs }}>
                {m?.short ?? m?.code ?? ""}
              </text>
            );
          })
        : null}
      <circle cx={lx} cy={ly} r={3.5 * u} className="lc-london" />
      <text x={lx + 7 * u} y={ly - 6 * u} className="lc-label" style={{ fontSize: fs }}>London</text>
    </>
  );
  if (fill) {
    return (
      <div className="stage-map" ref={boxRef}>
        <svg className="stage-map-svg" viewBox={view.map((v) => Math.round(v * 10) / 10).join(" ")} preserveAspectRatio="xMidYMid slice" role="img" aria-label={ariaMap}>
          {drawing}
        </svg>
        <div className="map-caption">
          <span className="kicker">{fill.kicker}</span>
          {fill.caption ?? title}
        </div>
        <div className="map-legend">
          {marks.map((m) => (
            <div className="lg" key={m.label}>
              <span className="sw area" style={{ background: "rgba(229,165,76,0.25)", border: "1.2px solid #e5a54c" }} />
              <span>{m.label}{m.ai ? <span className={`badge ai-${m.ai}`}>{AI_INVOLVEMENT[m.ai]}</span> : null}</span>
            </div>
          ))}
          {worldwide?.map((w) => (
            <div className="lg" key={w.label}>
              <span className="sw area" style={{ border: "1.2px dashed #e5a54c" }} />
              <span>{w.label}{w.ai ? <span className={`badge ai-${w.ai}`}>{AI_INVOLVEMENT[w.ai]}</span> : null}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }
  return (
    <figure className={`locator ${compact ? "compact" : ""}`}>
      <figcaption className="kicker">{title}</figcaption>
      <svg viewBox={view.map((v) => Math.round(v * 10) / 10).join(" ")} role="img" aria-label={ariaMap}>
        {drawing}
      </svg>
      <ul className="lc-key">
        {marks.map((m) => (
          <li key={m.label}>
            <span className="lc-sw" aria-hidden="true" />
            <span>
              {m.label}
              {m.ai ? <span className={`badge ai-${m.ai}`}>{AI_INVOLVEMENT[m.ai]}</span> : null}
            </span>
          </li>
        ))}
        {worldwide?.map((w) => (
          <li key={w.label}>
            <span className="lc-sw world" aria-hidden="true" />
            <span>
              {w.label}
              {w.ai ? <span className={`badge ai-${w.ai}`}>{AI_INVOLVEMENT[w.ai]}</span> : null}
            </span>
          </li>
        ))}
      </ul>
    </figure>
  );
}
