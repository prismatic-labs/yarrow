import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type React from "react";
import type { AtlasData } from "../lib/data";
import type { Claim, HeadlineCheck as HeadlineCheckData, Impact, Reach, Route, Source, Step } from "../lib/types";
import { COUNTRY, REACH_LABEL, countWord, formatDate, tagClass, withBase } from "../lib/format";
import { Timer } from "lucide-react";
import AtlasMap from "./AtlasMap";
import DepotExercise from "./DepotExercise";
import Pathway, { stepColour } from "./Pathway";
import Precedents from "./Precedents";
import ComputeModel from "./ComputeModel";
import HeadlineCheck from "./HeadlineCheck";
import Takeaway from "./Takeaway";
import YouCan from "./YouCan";
import AiRoles from "./AiRoles";
import Locator, { type LocatorMark, type WorldwideCase } from "./Locator";
import StepFigure from "./StepFigure";
import { ClaimList, EvLine } from "./Evidence";

interface Props {
  data: AtlasData;
  initialRouteId?: string | null;
}

const HOME_TITLE = "Yarrow · How could AI disrupt the power, water and food people depend on?";

function routeIdFromPath(path: string): string | null {
  const m = path.match(/\/risks\/([a-z0-9-]+)\/?$/);
  return m ? m[1] : null;
}

export default function Atlas({ data, initialRouteId = null }: Props) {
  const lookups = useMemo(() => {
    const byId = <T extends { id: string }>(xs: T[]) => new Map(xs.map((x) => [x.id, x]));
    return {
      route: byId(data.routes),
      step: byId(data.steps),
      claim: byId(data.claims) as Map<string, Claim>,
      source: byId(data.sources) as Map<string, Source>,
      incident: byId(data.incidents),
    };
  }, [data]);
  const routeTags = useMemo(() => Object.fromEntries(data.routes.map((r) => [r.number, r.human_fact.tag])), [data.routes]);
  const casesOf = useCallback((r: Route | null) => (r ? r.incident_ids.map((id) => lookups.incident.get(id)).filter((i): i is NonNullable<typeof i> => Boolean(i)) : []), [lookups]);
  const stepsOf = useCallback((r: Route) => r.step_ids.map((id) => lookups.step.get(id)).filter((s): s is Step => Boolean(s)), [lookups]);

  const [routeId, setRouteId] = useState<string | null>(initialRouteId);
  const [activeStep, setActiveStep] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const route = routeId ? lookups.route.get(routeId) ?? null : null;
  const preview = !route && previewId ? lookups.route.get(previewId) ?? null : null;
  const top = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageVisible, setStageVisible] = useState(true);
  useEffect(() => {
    if (!stageRef.current || typeof IntersectionObserver === "undefined") return;
    const obs = new IntersectionObserver(([e]) => setStageVisible(e.isIntersecting), { rootMargin: "-56px 0px 0px 0px" });
    obs.observe(stageRef.current);
    return () => obs.disconnect();
  }, [routeId]);

  const go = useCallback(
    (id: string | null, push = true) => {
      setRouteId(id);
      setActiveStep(null);
      setPreviewId(null);
      if (push && typeof window !== "undefined") {
        const url = id ? withBase(`risks/${id}/`) : withBase("");
        window.history.pushState({ routeId: id }, "", url.endsWith("/") ? url : `${url}/`);
      }
      const r = id ? lookups.route.get(id) : null;
      if (typeof document !== "undefined") document.title = r ? `${r.number} ${r.title} · Yarrow` : HOME_TITLE;
      if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      requestAnimationFrame(() => top.current?.focus({ preventScroll: true }));
    },
    [lookups],
  );

  useEffect(() => {
    const onPop = () => {
      const id = routeIdFromPath(window.location.pathname);
      setRouteId(id);
      setActiveStep(null);
      const restored = id ? lookups.route.get(id) : null;
      document.title = restored ? `${restored.number} ${restored.title} · Yarrow` : HOME_TITLE;
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [lookups]);

  const idx = route ? data.routes.findIndex((r) => r.id === route.id) : -1;
  const prev = idx > 0 ? data.routes[idx - 1] : null;
  const next = idx >= 0 && idx < data.routes.length - 1 ? data.routes[idx + 1] : null;
  const steps = route ? stepsOf(route) : [];
  const active = activeStep ? lookups.step.get(activeStep) ?? null : null;
  const hasDepotExercise = route?.model === "depot-decision";
  const isMapless = Boolean(route && route.map.mode === "none" && !hasDepotExercise && !steps.some((s) => s.focus && s.focus.layer !== "none"));

  // Where the route's real cases happened. Mapless routes show every case; map routes show the ones outside it.
  const places = route ? placesFor(route, lookups.incident, isMapless) : null;
  const elsewhere = places && (places.marks.length || places.worldwide.length) ? places : null;

  // The stage shows the evidence for the step being read: its figure (a pictogram count, a local map or a
  // network map) when it has one; otherwise the London map, or, on routes with no London map, where the case happened.
  const leadStep = route?.lead_step ? lookups.step.get(route.lead_step) ?? null : null;
  const activeHere = active && route && active.route_id === route.id ? active : isMapless && leadStep ? leadStep : null;
  const isMapFigure = (f: Step["figure"]) => f?.kind === "place" || f?.kind === "network";
  // Maps fill the panel like the London map; counts sit centred in it.
  const figurePanel = activeHere?.figure ? (
    isMapFigure(activeHere.figure) ? (
      <div className="figure-stage map-stage" key={activeHere.id}>
        <StepFigure figure={activeHere.figure} step={activeHere} colour={stepColour(activeHere.order, steps.length)} cases={casesOf(route)} fill={{ kicker: `Step ${activeHere.order} · ${activeHere.title}`, caption: activeHere.figure.caption }} />
      </div>
    ) : (
      <div className="figure-stage" key={activeHere.id}>
        <div className="fs-inner">
          <span className="kicker fs-kick">Step {activeHere.order} · {activeHere.title}</span>
          <StepFigure figure={activeHere.figure} step={activeHere} colour={stepColour(activeHere.order, steps.length)} cases={casesOf(route)} />
        </div>
      </div>
    )
  ) : null;

  // Home: hovering a route with no London map previews its evidence instead of a dimmed map. A map or network
  // figure comes first, then where the real case happened abroad, then the route's first count.
  const previewPanel = (() => {
    if (route || !preview) return null;
    const pSteps = stepsOf(preview);
    const mapless = preview.map.mode === "none" && !pSteps.some((st) => st.focus && st.focus.layer !== "none");
    // A map route keeps its map in the preview unless it names a lead figure.
    if (!mapless && !preview.lead_step) return null;
    const withFig = pSteps.filter((st) => st.figure);
    const lead = preview.lead_step ? pSteps.find((st) => st.id === preview.lead_step) : undefined;
    const geoStep = lead ?? withFig.find((st) => st.figure!.kind !== "count");
    const places = placesFor(preview, lookups.incident, true);
    const abroad = places.marks.some((m) => m.code !== "GB");
    const countStep = withFig[0];
    // Route 07's stage is the depot exercise: preview the two numbers the reader weighs on the Friday.
    const depot = preview.model === "depot-decision" ? (
      <div className="pv-depot">
        <span className="kicker pg-kick">Illustrative scenario · try it</span>
        <p className="pv-depot-lead">It's Friday and you sign off the weekend milk order. Two records on your desk disagree.</p>
        <div className="pv-depot-cards">
          <div className="pv-depot-card forecast"><span className="rl">AI forecast</span><span className="rv">? cases</span></div>
          <div className="pv-depot-card orders"><span className="rl">Shops' recent orders</span><span className="rv">? cases</span></div>
        </div>
        <p className="fs-hint">A hypothetical depot and shops. Open this risk to choose how to play before you see either number.</p>
      </div>
    ) : null;
    const pvKicker = `Preview · risk ${preview.number}: ${preview.title}`;
    if (!depot && geoStep && isMapFigure(geoStep.figure)) {
      return (
        <div className="figure-stage map-stage preview" key={`pv-${preview.id}`}>
          <StepFigure figure={geoStep.figure!} step={geoStep} colour={stepColour(geoStep.order, pSteps.length)} cases={casesOf(preview)} fill={{ kicker: pvKicker, caption: geoStep.figure!.caption ?? preview.map.caption }} />
        </div>
      );
    }
    if (!depot && !geoStep && abroad) {
      return (
        <div className="figure-stage map-stage preview" key={`pv-${preview.id}`}>
          <Locator marks={places.marks} worldwide={places.worldwide} title="Where the real case happened" fill={{ kicker: pvKicker, caption: preview.map.caption }} />
        </div>
      );
    }
    const body = depot ?? (geoStep ? (
      <StepFigure figure={geoStep.figure!} step={geoStep} colour={stepColour(geoStep.order, pSteps.length)} cases={casesOf(preview)} />
    ) : countStep ? (
      <StepFigure figure={countStep.figure!} step={countStep} colour={stepColour(countStep.order, pSteps.length)} cases={casesOf(preview)} />
    ) : null);
    if (!body) return null;
    return (
      <div className="figure-stage preview" key={`pv-${preview.id}`}>
        <div className="fs-inner">
          <span className="kicker fs-kick">Preview · risk {preview.number}: {preview.title}</span>
          {body}
        </div>
      </div>
    );
  })();

  const stage = (
    <div key="context" ref={stageRef} className={`atlas-map ${hasDepotExercise ? "stage-exercise" : ""} ${isMapless ? "stage-diagram" : ""}`}>
      {hasDepotExercise ? (
        <DepotExercise />
      ) : isMapless && route ? (
        figurePanel ?? (
          <div className="figure-stage map-stage" key="where">
            {elsewhere ? (
              <Locator marks={elsewhere.marks} worldwide={elsewhere.worldwide} title="Where the real case happened" fill={{ kicker: `Risk ${route.number} · where the real case happened`, caption: route.map.caption }} />
            ) : null}
          </div>
        )
      ) : (
        <>
          <AtlasMap route={route ?? preview} preview={Boolean(preview)} compute={data.compute} focus={activeHere ? activeHere.focus ?? null : null} tags={routeTags} />
          {route ? figurePanel : previewPanel}
          {route && elsewhere && !figurePanel ? (
            <div className="map-inset">
              <Locator compact marks={elsewhere.marks} worldwide={elsewhere.worldwide} title="Real cases outside this map" />
            </div>
          ) : null}
        </>
      )}
    </div>
  );

  return (
    <div className={route ? "atlas" : "atlas atlas-home"}>
      <section className="atlas-intro" ref={top} tabIndex={-1} aria-live="polite" style={{ outline: "none" }}>
        {route ? <RouteHead route={route} total={data.routes.length} onBack={() => go(null)} /> : <Hero total={data.routes.length} check={data.headlineChecks[0]} />}
      </section>

      {route && stage}

      <section className="atlas-body">
        {route && !hasDepotExercise && !isMapless && !stageVisible ? (
        <button className="mapchip" onClick={() => stageRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}>
          <span className="kicker">On the map</span> {placeLabel(active?.focus, data)} <span className="faint">· show</span>
        </button>
      ) : null}
        {route ? (
          <RouteBody key={route.id} route={route} steps={steps} lookups={lookups} data={data} prev={prev} next={next} go={go} activeStep={activeStep} setActiveStep={setActiveStep} elsewhere={elsewhere} />
        ) : (
          <RouteList routes={data.routes} impacts={data.impacts} claimById={lookups.claim} sourceById={lookups.source} go={go} onPreview={setPreviewId}>
            {data.headlineChecks[0] ? (
              <HeadlineCheck check={data.headlineChecks[0]} claimById={lookups.claim} sourceById={lookups.source} routes={data.routes} go={go} />
            ) : null}
          </RouteList>
        )}
      </section>
      {!route && stage}
    </div>
  );
}

// The countries a route's real cases happened in. UK cases are left out when the London map is shown,
// since the map already covers them; cases with no single place are listed as worldwide.
function placesFor(route: Route, incidents: Map<string, AtlasData["incidents"][number]>, includeUk: boolean): { marks: LocatorMark[]; worldwide: WorldwideCase[] } {
  const marks: LocatorMark[] = [];
  const worldwide: WorldwideCase[] = [];
  for (const id of route.incident_ids) {
    const i = incidents.get(id);
    if (!i) continue;
    const year = i.event_date ? i.event_date.slice(0, 4) : "";
    if (i.country === "GLOBAL") {
      worldwide.push({ label: `${i.title}, worldwide${year ? `, ${year}` : ""}`, ai: i.ai_involvement });
      continue;
    }
    if (i.country === "GB" && !includeUk) continue;
    const country = COUNTRY[i.country] ?? i.country;
    const named = i.title.includes(country) || (i.country === "GB" && /\bUK\b/.test(i.title)) || (i.country === "US" && /\bUS\b/.test(i.title));
    marks.push({ code: i.country, label: `${i.title}${named ? "" : `, ${country}`}${year ? `, ${year}` : ""}`, short: `${country}${year ? ` · ${year}` : ""}`, ai: i.ai_involvement });
  }
  return { marks, worldwide };
}

// A short place name for the folded map on phones.
function placeLabel(focus: Step["focus"] | null | undefined, data: AtlasData): string {
  if (!focus) return "London and the M25";
  if (focus.layer === "london_scenario") return "London (what-if area)";
  if (focus.layer === "compute") return "Data-centre sites";
  if (focus.layer === "dno") return "Electricity areas";
  if (focus.layer === "areas" && focus.la_codes?.length) {
    const names = focus.la_codes.map((c) => data.compute.areas.find((a) => a.la_code === c)?.la_name ?? c);
    return names.join(", ");
  }
  return "London and the M25";
}

// The page opens on the warning people actually read, then the routes that answer it.
function Hero({ total, check }: { total: number; check?: HeadlineCheckData }) {
  return (
    <div className="hero">
      {check?.watch ? <WarningClock check={check} /> : <span className="kicker">AI and essential infrastructure · UK, London first</span>}
      <h1>How could AI disrupt the power, water and food people depend on?</h1>
      {check ? (
        <p className="lede">
          Here are {countWord(total)} ways it could happen in the UK, step by step, and where each one can be stopped, including by you.
        </p>
      ) : (
        <p className="lede">
          Headlines warn that AI could cut off <strong>power, water and food supplies</strong>. Here are {countWord(total)} ways it could happen, step by step, and where each one can be stopped, including by you.
        </p>
      )}
    </div>
  );
}

// A 60-day prediction is a clock. The page counts the days and says whether it has happened, as of the
// date that was last checked. The build renders the checked date; the reader's browser moves it to today.
function WarningClock({ check }: { check: HeadlineCheckData }) {
  const w = check.watch!;
  const [today, setToday] = useState(w.checked);
  useEffect(() => setToday(new Date().toISOString().slice(0, 10)), []);
  const DAY = 86_400_000;
  const elapsed = Math.floor((Date.parse(today) - Date.parse(w.from)) / DAY);
  const day = Math.max(0, Math.min(w.days, elapsed));
  const ended = elapsed > w.days;
  const end = new Date(Date.parse(w.from) + w.days * DAY).toISOString().slice(0, 10);
  // The answer is only as fresh as its last check. After a week, the page says how old it is.
  const sinceCheck = Math.floor((Date.parse(today) - Date.parse(w.checked.slice(0, 10))) / DAY);
  const checkedAt = w.checked.includes("T")
    ? ` at ${new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" }).format(new Date(w.checked))} UK time`
    : "";
  const stale = sinceCheck > 7;
  return (
    <a className="wclock" href="#headline-check" aria-label={`${check.teaser.text} Day ${day} of ${w.days}. Has it happened? ${w.happened ? "Yes" : "Not so far"}, last checked ${formatDate(w.checked.slice(0, 10))}.`}>
      <span className="wc-top">
        <Timer size={14} strokeWidth={1.8} aria-hidden="true" />
        {ended ? `The ${w.days}-day warning ended on ${formatDate(end)}` : `The ${w.days}-day warning · day ${day} of ${w.days}`}
        <span className="wc-more">The full check ↓</span>
      </span>
      <span className="wc-said">{check.teaser.text}</span>
      <span className="wc-ticks" aria-hidden="true">
        {Array.from({ length: w.days }, (_, i) => <i key={i} className={i < day ? "on" : ""} />)}
      </span>
      <span className="wc-q">
        <b>Has it happened?</b> {w.happened ? "Yes." : "Not so far."} <span className="faint">Last checked {formatDate(w.checked.slice(0, 10))}{checkedAt}.</span>{" "}
        {stale ? <span className="wc-stale">That check is {sinceCheck} days old.</span> : null}
      </span>
    </a>
  );
}

// The key to the step lines and marks on every risk page.
function LineKey() {
  return (
    <div className="howto">
      <span className="kicker">What the lines on each risk page mean</span>
      <ul className="line-key">
        <li>
          <EvLine cls="observed" />
          <span>It has happened, and there is a public record of it.</span>
        </li>
        <li>
          <EvLine cls="assessed" />
          <span>An expert or official body judges that it could happen.</span>
        </li>
        <li>
          <EvLine cls="scenario_assumption" />
          <span>A what-if: a planning scenario, or a step that has not happened.</span>
        </li>
        <li>
          <span className="cutmark small" aria-hidden="true" />
          <span>A place where someone can stop it.</span>
        </li>
      </ul>
    </div>
  );
}

interface ListProps {
  routes: Route[];
  impacts: Impact[];
  claimById: Map<string, Claim>;
  sourceById: Map<string, Source>;
  go: (id: string) => void;
  onPreview: (id: string | null) => void;
  children?: React.ReactNode;
}

function RouteList({ routes, impacts, claimById, sourceById, go, onPreview, children }: ListProps) {
  // Start from what people would notice. The choice travels in the link (?impact=power) so it can be shared.
  const [reach, setReachRaw] = useState<Reach | null>(null);
  useEffect(() => {
    const k = new URLSearchParams(window.location.search).get("impact");
    if (k && impacts.some((im) => im.reach === k)) setReachRaw(k as Reach);
  }, [impacts]);
  const setReach = (k: Reach | null) => {
    setReachRaw(k);
    window.history.replaceState(window.history.state, "", k ? `${window.location.pathname}?impact=${k}` : window.location.pathname);
  };
  const impact = reach ? impacts.find((im) => im.reach === reach) ?? null : null;
  const shown = reach ? routes.filter((r) => r.reaches.includes(reach)) : routes;
  const leave = useRef<ReturnType<typeof setTimeout> | null>(null);
  const enter = (id: string) => {
    if (leave.current) clearTimeout(leave.current);
    onPreview(id);
  };
  const exit = () => {
    if (leave.current) clearTimeout(leave.current);
    leave.current = setTimeout(() => onPreview(null), 250);
  };
  return (
    <>
      <div className="impact-pick">
        <span className="kicker" id="impact-pick-label">Start from what you would notice</span>
        <div className="impact-row" role="group" aria-labelledby="impact-pick-label">
          {impacts.map((im) => (
            <button key={im.reach} className={`impact-btn ${im.reach}`} aria-pressed={reach === im.reach} onClick={() => setReach(reach === im.reach ? null : im.reach)}>
              {im.title}
            </button>
          ))}
        </div>
      </div>
      {impact ? (
        <div className="ip-foot">
          <span className="kicker">{countWord(shown.length)} risks that could lead to {impact.title.toLowerCase()}</span>
          <button className="reach-clear" onClick={() => setReach(null)}>show all {countWord(routes.length)}</button>
        </div>
      ) : null}
      <ul className="routes-list compact" aria-label={reach ? `Risks to the ${REACH_LABEL[reach].toLowerCase()}` : `${countWord(routes.length)} risks`} onMouseLeave={exit}>
        {shown.map((r) => (
          <li key={r.id}>
            <a
              className="route-row"
              href={withBase(`risks/${r.id}/`)}
              title={r.human_fact.text}
              onMouseEnter={() => enter(r.id)}
              onFocus={() => enter(r.id)}
              onBlur={exit}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                e.preventDefault();
                go(r.id);
              }}
            >
              <span className="num">{r.number}</span>
              <span className="body">
                <span className="line1">
                  <span className="t">{r.title}</span>
                  <span className="tags">
                  </span>
                </span>
                <span className="fact">
                  <span className={`ftag ${tagClass(r.human_fact.tag)}`}>{r.human_fact.tag}</span>
                  <span className="fact-t">{r.human_fact.short}</span>
                  {r.model === "depot-decision" ? <span className="reach try">Try the milk order</span> : null}
                </span>
              </span>
              <span className="go" aria-hidden="true">→</span>
            </a>
          </li>
        ))}
      </ul>
      {impact ? <ImpactPanel impact={impact} claimById={claimById} sourceById={sourceById} /> : null}
      {children}
      <LineKey />
      <p className="faint" style={{ marginTop: 18, fontSize: "0.8rem" }}>
        Public sources only. No live threat data, and no weak points of named sites.
      </p>
    </>
  );
}

function ImpactPanel({ impact, claimById, sourceById }: { impact: Impact; claimById: Map<string, Claim>; sourceById: Map<string, Source> }) {
  const [open, setOpen] = useState(false);
  const ids = [...new Set([...impact.happened.claim_ids, ...(impact.what_if?.claim_ids ?? [])])];
  const claims = ids.map((id) => claimById.get(id)).filter((c): c is Claim => Boolean(c));
  return (
    <section className={`impact-panel ${impact.reach}`} aria-live="polite" aria-labelledby={`ip-${impact.reach}`}>
      <h2 className="ip-title" id={`ip-${impact.reach}`}>{impact.title}</h2>
      <div className="ip-part">
        <span className="ip-label"><EvLine cls="observed" /> What it has looked like</span>
        <p>{impact.happened.text}</p>
      </div>
      {impact.what_if ? (
        <div className="ip-part">
          <span className="ip-label"><EvLine cls="scenario_assumption" /> What if</span>
          <p>{impact.what_if.text}</p>
        </div>
      ) : null}
      <button className="srcbtn" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "Hide sources" : `Sources (${claims.length})`}
      </button>
      {open ? <ClaimList claims={claims} sourceById={sourceById} /> : null}
      <YouCan items={impact.you_can} claimById={claimById} sourceById={sourceById} />
    </section>
  );
}

function RouteHead({ route, total, onBack }: { route: Route; total: number; onBack: () => void }) {
  return (
    <div>
      <a className="back" href={withBase("")} onClick={(e) => { e.preventDefault(); onBack(); }}>
        ← All {countWord(total)} risks
      </a>
      <div className="route-head">
        <div className="num">RISK {route.number} · {route.subtitle.toUpperCase()}</div>
        <h1>{route.title}</h1>
        <p className="q">{route.question}</p>
        <p className="summary">{route.lede}</p>
        <div className="tags" style={{ marginTop: 14 }}>
          {route.reaches.map((k) => <span key={k} className={`reach ${k}`}>{REACH_LABEL[k]}</span>)}
          <span className="cutcount"><span className="cutmark small" aria-hidden="true" />{route.breaks.length} place{route.breaks.length === 1 ? "" : "s"} where this can be stopped</span>
        </div>
      </div>
    </div>
  );
}

interface BodyProps {
  route: Route;
  steps: Step[];
  data: AtlasData;
  lookups: { claim: Map<string, Claim>; source: Map<string, Source>; incident: Map<string, AtlasData["incidents"][number]> };
  prev: Route | null;
  next: Route | null;
  go: (id: string | null) => void;
  activeStep: string | null;
  setActiveStep: (id: string) => void;
  elsewhere: { marks: LocatorMark[]; worldwide: WorldwideCase[] } | null;
}

function RouteBody({ route, steps, data, lookups, prev, next, go, activeStep, setActiveStep, elsewhere }: BodyProps) {
  const pick = (ids: string[]) => ids.map((id) => lookups.claim.get(id)).filter((c): c is Claim => Boolean(c));
  const incidents = route.incident_ids.map((id) => lookups.incident.get(id)).filter((i): i is NonNullable<typeof i> => Boolean(i));
  const aiClaims = pick(route.ai_contribution.evidence_claim_ids);
  const extraClaims = pick(route.claim_ids);
  const [showAi, setShowAi] = useState(false);
  const [showMore, setShowMore] = useState(false);

  return (
    <div>
      <div className="section">
        <h2>What could happen, step by step</h2>
        <Pathway
          steps={steps}
          claimById={lookups.claim}
          sourceById={lookups.source}
          drawKey={route.id}
          breaks={route.breaks}
          aiNote={route.ai_contribution.ai_role}
          activeId={activeStep}
          onActivate={setActiveStep}
          cases={incidents}
        />
        <div className="aisrc">
          <button className="srcbtn" aria-expanded={showAi} onClick={() => setShowAi(!showAi)}>
            {showAi ? "Hide" : "Why we say AI changes this"} ({aiClaims.length} sources)
          </button>
          {showAi ? <ClaimList claims={aiClaims} sourceById={lookups.source} /> : null}
        </div>
      </div>

      <div className="section">
        <Takeaway route={route} claimById={lookups.claim} sourceById={lookups.source} />
      </div>

      {route.you_can.length ? (
        <div className="section">
          <YouCan items={route.you_can} claimById={lookups.claim} sourceById={lookups.source} />
        </div>
      ) : null}

      {route.model === "compute-growth" ? (
        <div className="section">
          <h2>Explore the numbers</h2>
          <ComputeModel compute={data.compute} electricity={data.electricity} />
        </div>
      ) : null}

      <div className="section">
        <h2>The real cases behind this risk</h2>
        {elsewhere ? (
          // Phones hide the map inset and the diagram, so the locator sits with the cases instead.
          <div className="phone-only">
            <Locator marks={elsewhere.marks} worldwide={elsewhere.worldwide} title={elsewhere.marks.length + elsewhere.worldwide.length > 1 ? "Where they happened" : "Where it happened"} />
          </div>
        ) : null}
        <Precedents incidents={incidents} compact />
      </div>

      {route.ai_role ? (
        <div className="section">
          <AiRoles routes={data.routes} current={route} go={(id) => go(id)} claimById={lookups.claim} sourceById={lookups.source} />
        </div>
      ) : null}

      <div className="section">
        <h2>What we don't know</h2>
        <ul className="plain">
          {[...route.uncertainties, ...route.assumptions].map((u) => <li key={u}>{u}</li>)}
        </ul>
        {extraClaims.length ? (
          <div style={{ marginTop: 16 }}>
            <button className="srcbtn" aria-expanded={showMore} onClick={() => setShowMore(!showMore)}>
              {showMore ? "Hide further sources" : `Further sources (${extraClaims.length})`}
            </button>
            {showMore ? <ClaimList claims={extraClaims} sourceById={lookups.source} /> : null}
          </div>
        ) : null}
      </div>

      <nav className="routenav" aria-label="Other risks">
        {prev ? (
          <a href={withBase(`risks/${prev.id}/`)} onClick={(e) => { e.preventDefault(); go(prev.id); }}>
            <span className="lab">← Risk {prev.number}</span>
            <span className="nt">{prev.title}</span>
          </a>
        ) : <span />}
        {next ? (
          <a href={withBase(`risks/${next.id}/`)} onClick={(e) => { e.preventDefault(); go(next.id); }} style={{ textAlign: "right" }}>
            <span className="lab">Risk {next.number} →</span>
            <span className="nt">{next.title}</span>
          </a>
        ) : <span />}
      </nav>
      <p className="faint" style={{ marginTop: 24, fontSize: "0.74rem" }}>Ruleset {data.ruleset}. Every statement links to a claim, and every claim to a public source.</p>
    </div>
  );
}
