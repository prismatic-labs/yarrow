import { useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import type { FeatureCollection, Feature, Geometry, Position } from "geojson";
import type { ComputeAreas, ComputeArea, Route, StepFocus } from "../lib/types";
import { formatMw, tagClass, withBase } from "../lib/format";

type Mode = "home" | Route["map"]["mode"];

interface Props {
  route: Route | null;
  compute: ComputeAreas;
  focus?: StepFocus | null;
  preview?: boolean;
  tags?: Record<string, string>; // each route's status tag, by route number, for the labels on the map
}

// On the home page the map shows every place in London that the routes touch.
const HOME_AREAS = ["E09000009", "E09000017", "E09000018"]; // Ealing, Hillingdon, Hounslow (routes 04 and 05)

// What the map shows at any moment: derived from the route and, when a step is active, from that step.
interface View {
  mode: Mode;
  dno: boolean;
  laCodes: string[];
  caption: string;
  key: string;
}

function viewFor(route: Route | null, focus: StepFocus | null | undefined): View {
  if (!route) return { mode: "home", dno: false, laCodes: HOME_AREAS, caption: "", key: "home" };
  if (focus) {
    const mode: Mode = focus.layer === "london_scenario" ? "scenario_area" : focus.layer === "areas" ? "incident_area" : focus.layer === "none" ? "none" : "compute";
    const laCodes = focus.la_codes ?? [];
    return { mode, dno: focus.layer === "dno", laCodes, caption: focus.caption, key: `${route.id}:${focus.layer}:${laCodes.join(",")}` };
  }
  const laCodes = route.map.mode === "incident_area" ? [laCodeFor(route)].filter(Boolean) : [];
  return { mode: route.map.mode, dno: route.id === "ai-demands-more", laCodes, caption: route.map.caption, key: `${route.id}:default` };
}

const STUDY_BOUNDS: [number, number, number, number] = [-0.98, 51.2, 0.45, 51.8];
const BG = "#070d18";
const BLUE = "#74abff";
const AMBER = "#e5a54c";
const M25_EDGE = "#8f8a7f";

const ATTRIBUTION =
  'Boundaries: <a href="https://geoportal.statistics.gov.uk/" target="_blank" rel="noopener">ONS</a> (OGL v3; contains OS data © Crown copyright 2024) · DNO areas: Supported by National Energy SO Open Data · M25, Thames: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors (ODbL)';

function bboxOf(geom: Geometry): [number, number, number, number] {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const visit = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === "number") {
      const [x, y] = c as Position;
      minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    } else if (Array.isArray(c)) c.forEach(visit);
  };
  if ("coordinates" in geom) visit(geom.coordinates);
  return [minX, minY, maxX, maxY];
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function computeByCode(compute: ComputeAreas): Map<string, ComputeArea> {
  return new Map(compute.areas.map((a) => [a.la_code, a]));
}

function mw(a: ComputeArea | undefined, g: "operating" | "approved" | "proposed", measure: "it_load_mw" | "max_proposed_mw"): number | null {
  const cell = a?.groups?.[g]?.[measure];
  return cell && !cell.suppressed && cell.sum != null ? cell.sum : null;
}

export default function AtlasMap({ route, compute, focus, preview = false, tags = {} }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markers = useRef<maplibregl.Marker[]>([]);
  // Each label's preferred point, other points it may move to, and its own offset, for keeping labels clear.
  const labelMeta = useRef<{ m: maplibregl.Marker; at: Position; alts: Position[]; base: [number, number] }[]>([]);
  // Keep every label inside the map and off the caption, key, controls and the other labels: try its other
  // points first, then nudge it in from the edge, then move it just below or above whatever it still covers.
  // Labels with only one place go first, so a label with other points to try (the M25) moves around them.
  const settle = () => {
    const box = el.current;
    if (!box) return;
    const C = box.getBoundingClientRect();
    type R = { left: number; right: number; top: number; bottom: number };
    const blocks: R[] = [...(box.parentElement ?? box).querySelectorAll<HTMLElement>(".map-caption, .map-legend, .map-center-note, .maplibregl-ctrl-group, .maplibregl-ctrl-attrib")]
      .map((n) => n.getBoundingClientRect())
      .filter((r) => r.width && r.height);
    const M = 6;
    const hit = (r: R) => blocks.find((b) => r.left < b.right + 4 && r.right > b.left - 4 && r.top < b.bottom + 4 && r.bottom > b.top - 4);
    const inside = (r: R) => r.left >= C.left + M - 2 && r.right <= C.right - M + 2 && r.top >= C.top + M - 2 && r.bottom <= C.bottom - M + 2; // marker positions round to whole pixels
    for (const L of [...labelMeta.current].sort((a, b) => a.alts.length - b.alts.length)) {
      place(L);
      blocks.push(L.m.getElement().getBoundingClientRect());
    }
    function place(L: (typeof labelMeta.current)[number]) {
      let best: { at: Position; dx: number; dy: number; score: number } | null = null;
      for (const at of [L.at, ...L.alts]) {
        L.m.setLngLat(at as [number, number]).setOffset(L.base);
        const r = L.m.getElement().getBoundingClientRect();
        const dx = r.left < C.left + M ? C.left + M - r.left : r.right > C.right - M ? C.right - M - r.right : 0;
        const dy = r.top < C.top + M ? C.top + M - r.top : r.bottom > C.bottom - M ? C.bottom - M - r.bottom : 0;
        const moved = { left: r.left + dx, right: r.right + dx, top: r.top + dy, bottom: r.bottom + dy };
        const score = (hit(moved) ? 1000 : 0) + Math.abs(dx) + Math.abs(dy);
        if (!best || score < best.score) best = { at, dx, dy, score };
        if (score === 0) break;
      }
      if (!best) return;
      L.m.setLngLat(best.at as [number, number]).setOffset([L.base[0] + best.dx, L.base[1] + best.dy]);
      const r = L.m.getElement().getBoundingClientRect();
      const b = hit(r);
      if (!b) return;
      for (const dy of [b.bottom + 6 - r.top, b.top - 6 - r.bottom].sort((p, q) => Math.abs(p) - Math.abs(q))) {
        const moved = { left: r.left, right: r.right, top: r.top + dy, bottom: r.bottom + dy };
        if (inside(moved) && !hit(moved)) {
          L.m.setOffset([L.base[0] + best.dx, L.base[1] + best.dy + dy]);
          break;
        }
      }
    }
  };
  const settleRef = useRef(settle);
  settleRef.current = settle;
  const geo = useRef<Record<string, FeatureCollection>>({});
  const [ready, setReady] = useState(false);
  const dataBox = useRef<[number, number, number, number] | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; html: string } | null>(null);
  const view = viewFor(route, focus);
  const mode: Mode = view.mode;
  const lastView = useRef<string>("");
  const modeRef = useRef<Mode>(mode);
  modeRef.current = mode;
  const byCode = useMemo(() => computeByCode(compute), [compute]);

  // Create the map once.
  useEffect(() => {
    if (!el.current) return;
    const map = new maplibregl.Map({
      container: el.current,
      style: { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": BG } }] },
      bounds: STUDY_BOUNDS,
      fitBoundsOptions: { padding: 30 },
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      maxZoom: 12,
      minZoom: 7,
    });
    map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: ATTRIBUTION }), "bottom-right");
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    map.touchZoomRotate.disableRotation();
    map.on("moveend", () => settleRef.current());
    mapRef.current = map;

    const files = ["areas", "london", "dno", "dno-lines", "m25", "thames"];
    Promise.all(files.map((f) => fetch(withBase(`data/geo/${f}.geojson`)).then((r) => r.json() as Promise<FeatureCollection>)))
      .then((fcs) => {
        files.forEach((f, i) => (geo.current[f] = fcs[i]));
        // The area the data covers. Views stay inside it, so land always reaches the panel's edges.
        const pts = fcs[0].features.flatMap((f) => {
          const g = f.geometry;
          return g.type === "Polygon" ? g.coordinates.flat() : g.type === "MultiPolygon" ? g.coordinates.flat(2) : [];
        });
        if (pts.length) {
          const xs = pts.map((p) => p[0]);
          const ys = pts.map((p) => p[1]);
          dataBox.current = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
        }
        const whenLoaded = () => {
          addLayers(map, geo.current, byCode);
          // Start with the attribution folded into its (i) button so it never covers the legend.
          el.current?.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
          setReady(true);
        };
        if (map.isStyleLoaded()) whenLoaded();
        else map.once("load", whenLoaded);
      })
      .catch(() => setReady(false));

    map.on("mousemove", "areas-fill", (e) => {
      const f = e.features?.[0];
      if (!f) return;
      const code = String(f.properties?.id ?? "");
      const name = String(f.properties?.name ?? "");
      const a = byCode.get(code);
      let html = `<b>${name}</b>`;
      if (modeRef.current === "compute" || modeRef.current === "home") {
        if (a && !a.suppressed && a.groups) {
          const op = sitesIn(a, "operating");
          const pipe = sitesIn(a, "approved") + sitesIn(a, "proposed");
          html += `${op} operating data-centre site${op === 1 ? "" : "s"}`;
          const opMw = mw(a, "operating", "it_load_mw");
          if (opMw != null) html += `, ${formatMw(opMw)} stated IT load`;
          if (pipe) html += `<br>${pipe} approved or proposed`;
          if (opMw == null) html += `<br><span style="opacity:.75">Capacity withheld for this area under Yarrow's disclosure rules</span>`;
        } else if (a?.suppressed) html += "Fewer than three data-centre sites: counted in its corridor total only";
      }
      setTip({ x: e.point.x, y: e.point.y, html });
    });
    map.on("mouseleave", "areas-fill", () => setTip(null));

    return () => {
      markers.current.forEach((m) => m.remove());
      map.remove();
      mapRef.current = null;
    };
  }, [compute, byCode]);

  // Respond to the selected route and the active step.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    if (lastView.current === view.key) return;
    lastView.current = view.key;
    const show = (id: string, on: boolean) => map.getLayer(id) && map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
    show("compute-pipeline", mode === "compute" || mode === "home");
    show("compute-operating", mode === "compute" || mode === "home");
    show("dno-lines", view.dno);
    show("scenario-fill", mode === "scenario_area");
    show("scenario-line", mode === "scenario_area" || mode === "home");
    show("incident-fill", mode === "incident_area" || mode === "home");
    show("incident-line", mode === "incident_area" || mode === "home");
    map.setPaintProperty("incident-fill", "fill-opacity", mode === "home" ? 0.14 : 0.24);
    map.setPaintProperty("incident-line", "line-width", mode === "home" ? 1.2 : 2);
    map.setPaintProperty("scenario-line", "line-opacity", mode === "home" ? 0.6 : 1);
    map.setPaintProperty("compute-operating", "circle-opacity", mode === "home" ? 0.35 : 0.55);
    map.setPaintProperty("compute-pipeline", "circle-stroke-opacity", mode === "home" ? 0.5 : 0.85);
    const inCodes: maplibregl.FilterSpecification = ["in", ["get", "id"], ["literal", view.laCodes]];
    map.setFilter("incident-fill", inCodes);
    map.setFilter("incident-line", inCodes);

    // Camera.
    const dur = prefersReducedMotion() ? 0 : 1200;
    let bounds: [number, number, number, number] = STUDY_BOUNDS;
    // Home is centred on Greater London, wide enough on both sides for the M25 and the sites just beyond it
    // (Slough is west of the motorway). The study area itself reaches further west than east.
    if (mode === "home" && geo.current.m25?.features[0] && geo.current.london?.features[0]) {
      const [a, b, c, d] = bboxOf(geo.current.m25.features[0].geometry);
      const [la, , lc] = bboxOf(geo.current.london.features[0].geometry);
      const cx = (la + lc) / 2;
      const half = Math.max(cx - (a - 0.12), c + 0.04 - cx);
      bounds = [cx - half, b - 0.02, cx + half, d + 0.02];
    }
    if (mode === "scenario_area") bounds = bboxOf(geo.current.london.features[0].geometry);
    if (mode === "incident_area" && view.laCodes.length) {
      const feats = geo.current.areas.features.filter((f) => view.laCodes.includes(String(f.properties?.id)));
      const bb = feats.map((f) => bboxOf(f.geometry));
      if (bb.length) {
        const [a, b, c, d] = [Math.min(...bb.map((x) => x[0])), Math.min(...bb.map((x) => x[1])), Math.max(...bb.map((x) => x[2])), Math.max(...bb.map((x) => x[3]))];
        bounds = [a - 0.12, b - 0.06, c + 0.12, d + 0.06];
      }
    }
    // Always re-frame, including for routes with no layer, so the map never stays zoomed on a previous route.
    // Frame the view on its own centre, then zoom in only as far as needed for the panel to stay inside the
    // data area, so the view stays centred and no empty band shows at an edge. The home view has no caption box.
    const cam = map.cameraForBounds(bounds as maplibregl.LngLatBoundsLike, { padding: { top: mode === "home" ? 40 : 110, bottom: 70, left: 40, right: 40 } });
    if (cam && cam.center) {
      const c = maplibregl.LngLat.convert(cam.center);
      let z = cam.zoom ?? map.getZoom();
      const d = dataBox.current;
      if (d) {
        const dx = Math.min(c.lng - d[0], d[2] - c.lng);
        const dy = Math.min(c.lat - d[1], d[3] - c.lat);
        const { clientWidth: w, clientHeight: h } = map.getContainer();
        if (dx > 0 && dy > 0) {
          const zw = Math.log2((w * 360) / (1024 * dx));
          const zh = Math.log2((h * 360 * Math.cos((c.lat * Math.PI) / 180)) / (1024 * dy));
          z = Math.max(z, zw, zh);
        }
      }
      map.easeTo({ center: c, zoom: z, duration: dur });
    }

    // Labels for this view.
    markers.current.forEach((m) => m.remove());
    labelMeta.current = [];
    markers.current = labelsFor(view, geo.current, byCode, tags).map(({ at, alts, text, cls, below, left, num, tag, pin }) => {
      const node = document.createElement("div");
      node.className = `map-label ${cls ?? ""} ${tag ? "card" : ""}`;
      // Labels for real events and what-ifs read like the route list: number, plain text, and the same tag.
      if (tag) {
        if (num) {
          const n = document.createElement("span");
          n.className = "ml-num";
          n.textContent = num;
          node.appendChild(n);
        }
        const t = document.createElement("span");
        t.className = "ml-text";
        t.textContent = text;
        node.appendChild(t);
        const chip = document.createElement("span");
        chip.className = `ftag ${tagClass(tag)}`;
        chip.textContent = tag;
        node.appendChild(chip);
      } else node.textContent = text;
      const opts: maplibregl.MarkerOptions = pin
        ? { element: node, anchor: pin, offset: [0, pin.startsWith("top") ? 6 : -6] }
        : below
          ? left ? { element: node, anchor: "right", offset: [-below, 0] } : { element: node, anchor: "top", offset: [0, below] }
          : { element: node, anchor: "center" };
      const m = new maplibregl.Marker(opts).setLngLat(at as [number, number]).addTo(map);
      const off = (opts.offset ?? [0, 0]) as [number, number];
      labelMeta.current.push({ m, at, alts: alts ?? [], base: [off[0], off[1]] });
      return m;
    });
    // The camera fires moveend when it arrives; this covers views where it does not move.
    requestAnimationFrame(() => settleRef.current());
  }, [view.key, mode, ready, byCode, tags]);

  return (
    <>
      <div ref={el} className="map-canvas" role="img" aria-label={route ? `Map for risk ${route.number}: ${view.caption}` : "Map of London and the M25 showing data-centre sites counted by area"} />
      {mode === "none" ? <div className="map-dim" /> : null}
      {mode === "none" && route ? (
        <div className="map-center-note" key={view.key}>
          {preview ? <span className="kicker" style={{ display: "block", marginBottom: 6 }}>Preview · risk {route.number}: {route.title}</span> : null}
          {view.caption}
        </div>
      ) : null}
      {mode === "home" && !route ? (
        <div className="map-caption home-q">
          <span className="kicker">London</span>
          <b>What has already happened here, and what is only imagined?</b> Blue circles are data centres, which run AI and cloud services.
        </div>
      ) : null}
      {mode !== "none" && route ? (
        <div className="map-caption" key={view.key}>
          <span className="kicker">{route ? (preview ? `Preview · risk ${route.number}: ${route.title}` : `Risk ${route.number} · ${focus ? "this step on the map" : "map"}`) : "Where the risks touch London"}</span>
          {route ? view.caption : (
            <>
              <b>Point at a risk</b> to see its layer. The key below says what each mark is.
            </>
          )}
        </div>
      ) : null}
      {mode !== "none" ? <Legend view={view} /> : null}
      {tip ? <div className="map-tip" style={{ left: tip.x, top: tip.y }} dangerouslySetInnerHTML={{ __html: tip.html }} /> : null}
      {!ready ? <noscript>The map needs JavaScript. Every risk, step and source is readable without it.</noscript> : null}
    </>
  );
}

// Incident areas are referenced by region entity; their geometry_ref carries the ONS code.
const REGION_LA: Record<string, string> = { "region-hillingdon": "E09000017" };
function laCodeFor(route: Route): string {
  for (const id of route.map.region_ids) if (REGION_LA[id]) return REGION_LA[id];
  return "";
}

function Legend({ view }: { view: View }) {
  const mode = view.mode;
  return (
    <div className="map-legend" aria-label="Map legend">
      {mode === "home" ? (
        <>
          <div className="lg"><span className="sw area" style={{ background: "rgba(229,165,76,0.25)", border: `1.2px solid ${AMBER}` }} />Something real happened in this area</div>
          <div className="lg"><span className="sw area" style={{ border: `1.6px dotted ${AMBER}` }} />A government what-if scenario covers this area</div>
        </>
      ) : null}
      {mode === "compute" || mode === "home" ? (
        <>
          <div className="lg"><span className="sw disc" />Data centres running now (bigger circle, more sites)</div>
          <div className="lg"><span className="sw ring" />Outer ring: the total with approved and planned sites</div>
          {mode === "compute" ? <div className="lg faint" style={{ fontSize: "0.7rem" }}>Areas with fewer than 3 sites are not drawn.</div> : null}
        </>
      ) : null}
      <div className="lg-lines">
        <span className="lg"><span className="ln" style={{ borderTopColor: "rgba(236,231,220,0.5)", borderTopWidth: 1 }} />Greater London boundary</span>
        <span className="lg"><span className="ln road" />M25 motorway</span>
        <span className="lg"><span className="ln" style={{ borderTopColor: "#3f6576", borderTopWidth: 3 }} />River Thames</span>
      </div>
      {view.dno ? <div className="lg"><span className="ln" style={{ borderTopColor: "rgba(236,231,220,0.6)" }} />Electricity distribution areas (approximate)</div> : null}
      {mode === "scenario_area" ? <div className="lg"><span className="sw area" style={{ border: `1.6px dotted ${AMBER}` }} />The area the government what-if scenario covers</div> : null}
      {mode === "incident_area" ? <div className="lg"><span className="sw area" style={{ background: "rgba(229,165,76,0.3)", border: `1.5px solid ${AMBER}` }} />Something real happened in this area</div> : null}
    </div>
  );
}

function sitesIn(a: ComputeArea, g: "operating" | "approved" | "proposed"): number {
  return a.groups?.[g]?.sites ?? 0;
}

// Circles show site counts, which are safe to publish for every area with three or more sites.
// MW appears only in tooltips, and only where the disclosure rules publish the figure.
function computePoints(areas: FeatureCollection, byCode: Map<string, ComputeArea>): FeatureCollection {
  const feats: Feature[] = [];
  for (const f of areas.features) {
    const code = String(f.properties?.id);
    const a = byCode.get(code);
    if (!a || a.suppressed || !a.groups) continue;
    const op = sitesIn(a, "operating");
    const all = op + sitesIn(a, "approved") + sitesIn(a, "proposed");
    feats.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: f.properties?.label as Position },
      properties: { id: code, op, all },
    });
  }
  return { type: "FeatureCollection", features: feats };
}

// Radius grows with the square root of the site count, so circle area tracks the number of sites.
const radius = (prop: string): maplibregl.ExpressionSpecification => [
  "interpolate", ["linear"], ["zoom"],
  8, ["*", 3.2, ["sqrt", ["get", prop]]],
  11, ["*", 6.5, ["sqrt", ["get", prop]]],
];

function addLayers(map: maplibregl.Map, g: Record<string, FeatureCollection>, byCode: Map<string, ComputeArea>) {
  map.addSource("areas", { type: "geojson", data: g.areas, promoteId: "id" });
  map.addSource("london", { type: "geojson", data: g.london });
  map.addSource("dno-lines", { type: "geojson", data: g["dno-lines"] });
  map.addSource("m25", { type: "geojson", data: g.m25 });
  map.addSource("thames", { type: "geojson", data: g.thames });
  map.addSource("compute", { type: "geojson", data: computePoints(g.areas, byCode) });

  map.addLayer({
    id: "areas-fill", type: "fill", source: "areas",
    paint: { "fill-color": ["match", ["get", "group"], "london", "#101b2c", "ring", "#0c1523", "#09101b"], "fill-opacity": 1 },
  });
  map.addLayer({ id: "thames", type: "line", source: "thames", paint: { "line-color": "#2f5161", "line-width": ["interpolate", ["linear"], ["zoom"], 8, 1.6, 11, 4] }, layout: { "line-join": "round", "line-cap": "round" } });
  map.addLayer({
    id: "areas-line", type: "line", source: "areas",
    paint: { "line-color": ["match", ["get", "group"], "london", "#26344a", "#1a2536"], "line-width": 0.6 },
  });
  map.addLayer({ id: "london-line", type: "line", source: "london", paint: { "line-color": "#ece7dc", "line-opacity": 0.28, "line-width": 1.1 } });
  // The M25 is drawn as a road, two edges with dark between them, so it cannot be mistaken for the single
  // line of the Greater London boundary.
  map.addLayer({ id: "m25", type: "line", source: "m25", paint: { "line-color": M25_EDGE, "line-opacity": 0.85, "line-width": ["interpolate", ["linear"], ["zoom"], 8, 3.2, 11, 5.5] }, layout: { "line-join": "round" } });
  map.addLayer({ id: "m25-inner", type: "line", source: "m25", paint: { "line-color": BG, "line-width": ["interpolate", ["linear"], ["zoom"], 8, 1.4, 11, 2.8] }, layout: { "line-join": "round" } });
  map.addLayer({ id: "dno-lines", type: "line", source: "dno-lines", paint: { "line-color": "#ece7dc", "line-opacity": 0.55, "line-width": 1.6 }, layout: { visibility: "none", "line-join": "round" } });

  map.addLayer({ id: "scenario-fill", type: "fill", source: "london", paint: { "fill-color": AMBER, "fill-opacity": 0.1 }, layout: { visibility: "none" } });
  map.addLayer({ id: "scenario-line", type: "line", source: "london", paint: { "line-color": AMBER, "line-width": 2, "line-dasharray": [0.2, 2.2] }, layout: { visibility: "none", "line-cap": "round" } });
  map.addLayer({ id: "incident-fill", type: "fill", source: "areas", paint: { "fill-color": AMBER, "fill-opacity": 0.24 }, layout: { visibility: "none" }, filter: ["==", ["get", "id"], ""] });
  map.addLayer({ id: "incident-line", type: "line", source: "areas", paint: { "line-color": AMBER, "line-width": 2 }, layout: { visibility: "none" }, filter: ["==", ["get", "id"], ""] });

  map.addLayer({
    id: "compute-pipeline", type: "circle", source: "compute",
    paint: { "circle-radius": radius("all"), "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": BLUE, "circle-stroke-width": 1.2, "circle-stroke-opacity": 0.85 },
  });
  map.addLayer({
    id: "compute-operating", type: "circle", source: "compute",
    paint: { "circle-radius": radius("op"), "circle-color": BLUE, "circle-opacity": 0.55, "circle-stroke-color": BLUE, "circle-stroke-width": 1 },
  });
}

// Each map label says whether it is real or imagined, and whether AI played a part, in one tag.
const WHAT_IF = "What if, attackers use AI";
const REAL_NO_AI = "Real, without AI";

function labelsFor(view: View, g: Record<string, FeatureCollection>, byCode: Map<string, ComputeArea>, tags: Record<string, string>) {
  const mode = view.mode;
  // pin: the label's corner that sits on `at`, a few pixels off, for labels placed beside a shaded area.
  // alts: other points the label may move to when its own point is covered or off the map.
  const out: { at: Position; alts?: Position[]; text: string; cls?: string; below?: number; left?: boolean; num?: string; tag?: string; pin?: "top-left" | "bottom-left" }[] = [];
  const m25 = g.m25?.features[0]?.geometry;
  if (m25 && m25.type === "MultiLineString") {
    // On the motorway itself, where it runs furthest from the Greater London boundary, so the label cannot be
    // read as naming the boundary. The next-furthest stretches are the fallbacks when that one is covered.
    const pts = m25.coordinates.flat();
    const edge = g.london?.features[0]?.geometry;
    const ring = !edge ? [] : edge.type === "Polygon" ? edge.coordinates.flat() : edge.type === "MultiPolygon" ? edge.coordinates.flat(2) : [];
    const k = Math.cos((51.5 * Math.PI) / 180); // degrees of longitude are shorter at London's latitude
    const dist = (p: Position, q: Position) => Math.hypot((p[0] - q[0]) * k, p[1] - q[1]);
    const sample = <T,>(xs: T[], n: number) => xs.filter((_, i) => i % Math.max(1, Math.floor(xs.length / n)) === 0);
    const edgePts = sample(ring, 600);
    const ranked = sample(pts, 120)
      .map((p) => ({ p, gap: edgePts.length ? Math.min(...edgePts.map((q) => dist(p, q))) : 0 }))
      .sort((a, b) => b.gap - a.gap);
    const spots: Position[] = [];
    for (const { p } of ranked) {
      if (spots.every((s) => dist(s, p) > 0.12)) spots.push(p);
      if (spots.length === 5) break;
    }
    if (spots.length) out.push({ at: spots[0], alts: spots.slice(1), text: "M25", cls: "road" });
  }
  if (mode === "home") {
    // Both real-event labels start at the west edge of the shaded West London boroughs, 04 above them and 05
    // below, so they stay inside the map and off the data-centre circles, which sit within the boroughs.
    const shaded = (g.areas?.features ?? []).filter((f) => HOME_AREAS.includes(String(f.properties?.id)));
    const pts = shaded.flatMap((f) => (f.geometry?.type === "Polygon" ? f.geometry.coordinates.flat() : f.geometry?.type === "MultiPolygon" ? f.geometry.coordinates.flat(2) : []));
    const [w, s, n] = pts.length
      ? [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[1]))]
      : [-0.51, 51.42, 51.63];
    out.push({ at: [w, s], num: "05", text: "2025: a fire cut power to 71,655 homes and businesses", tag: REAL_NO_AI, cls: "amber", pin: "top-left" });
    out.push({ at: [w, n], num: "04", text: "2022: new homes told to wait years for power", tag: REAL_NO_AI, cls: "amber", pin: "bottom-left" });
    out.push({ at: [-0.1, 51.31], num: "01", text: "What if an attack cut water to over a million Londoners", tag: WHAT_IF, cls: "amber" });
  }
  if (mode === "compute") {
    const ranked = [...byCode.values()]
      .filter((a) => !a.suppressed && a.groups)
      .sort((a, b) => sitesIn(b, "operating") - sitesIn(a, "operating"))
      .slice(0, 3);
    for (const a of ranked) {
      const f = g.areas.features.find((x) => x.properties?.id === a.la_code);
      if (f) {
        const all = sitesIn(a, "operating") + sitesIn(a, "approved") + sitesIn(a, "proposed");
        out.push({ at: f.properties?.label as Position, text: `${a.la_name}: ${sitesIn(a, "operating")} sites`, cls: "blue", below: 4.8 * Math.sqrt(all) + 5 });
      }
    }
    // The westernmost label sits to the left of its circle, so neighbouring labels below their circles do not collide.
    const west = out.filter((o) => o.below).sort((a, b) => a.at[0] - b.at[0])[0];
    if (west) west.left = true;
  }
  if (view.dno) {
    out.push({ at: [-0.78, 51.36], text: "SSEN · Southern England", cls: "big" });
    out.push({ at: [-0.02, 51.585], text: "UKPN · London", cls: "big" });
    out.push({ at: [0.4, 51.64], text: "UKPN · Eastern", cls: "big" });
    out.push({ at: [0.18, 51.25], text: "UKPN · South Eastern", cls: "big" });
  }
  if (mode === "scenario_area") out.push({ at: [-0.11, 51.315], text: "What if an attack cut water to over a million Londoners", tag: WHAT_IF, cls: "amber big" });
  if (mode === "incident_area") {
    for (const code of view.laCodes) {
      const f = g.areas.features.find((x) => x.properties?.id === code);
      // Both areas shown this way, the 2022 grid shortage (04) and the 2025 fire (05), have no documented AI role.
      if (f) out.push({ at: f.properties?.label as Position, text: String(f.properties?.name), tag: REAL_NO_AI, cls: "amber big" });
    }
  }
  return out;
}
