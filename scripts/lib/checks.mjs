// Data checks shared by scripts/validate-data.mjs and the vitest suite.
// Each check returns a list of problems (strings). An empty list means the check passed.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const FILES = ["sources", "claims", "incidents", "entities", "edges", "routes", "log"];

// Source types strong enough to carry the "what AI changes" step on their own.
export const AUTHORITATIVE_TYPES = new Set([
  "official_report",
  "official_assessment",
  "official_scenario",
  "regulator",
  "government_guidance",
  "controlled_evaluation",
  "peer_reviewed",
]);

// Wording that would describe how to get into or attack a system. Yarrow keeps to the
// level of abstraction of public reporting, so these never appear in displayed text.
const MECHANISM_TERMS = /\b(default (or no )?passwords?|ladder logic|shodan|port numbers?|firmware image|exploit code|proof[- ]of[- ]concept)\b/i;

const EM_DASH = String.fromCharCode(0x2014); // built from its code point so this file holds none

export function loadData(root = ROOT) {
  const data = {};
  for (const f of FILES) data[f] = JSON.parse(readFileSync(join(root, "data", "v1", `${f}.json`), "utf8"));
  return data;
}

export function loadSchemas(root = ROOT) {
  const schemas = {};
  for (const f of FILES) schemas[f] = JSON.parse(readFileSync(join(root, "schema", "v1", `${f}.schema.json`), "utf8"));
  return schemas;
}

export function schemaProblems(data, schemas) {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const out = [];
  for (const f of FILES) {
    const validate = ajv.compile(schemas[f]);
    if (!validate(data[f])) {
      for (const e of validate.errors ?? []) out.push(`${f}.json ${e.instancePath || "/"} ${e.message}`);
    }
  }
  return out;
}

function index(list, label, out) {
  const m = new Map();
  for (const x of list) {
    if (m.has(x.id)) out.push(`duplicate ${label} id: ${x.id}`);
    m.set(x.id, x);
  }
  return m;
}

export function integrityProblems(d) {
  const out = [];
  const sources = index(d.sources.sources, "source", out);
  const claims = index(d.claims.claims, "claim", out);
  const incidents = index(d.incidents.incidents, "incident", out);
  const entities = index(d.entities.entities, "entity", out);
  const routes = index(d.routes.routes, "route", out);
  const steps = index(d.routes.steps, "step", out);
  index(d.edges.edges, "edge", out);
  const subjects = new Set([...entities.keys(), ...incidents.keys()]);

  // Sources: one URL per source, so URLs are never duplicated through the dataset.
  const urls = new Map();
  for (const s of d.sources.sources) {
    if (urls.has(s.url)) out.push(`source url used twice: ${s.id} and ${urls.get(s.url)}`);
    urls.set(s.url, s.id);
  }

  for (const c of d.claims.claims) {
    for (const s of c.source_ids) if (!sources.has(s)) out.push(`claim ${c.id}: unknown source ${s}`);
    if (!subjects.has(c.subject_id)) out.push(`claim ${c.id}: unknown subject ${c.subject_id}`);
    if (!subjects.has(c.object_id)) out.push(`claim ${c.id}: unknown object ${c.object_id}`);
  }

  for (const i of d.incidents.incidents) {
    for (const c of i.claim_ids) if (!claims.has(c)) out.push(`incident ${i.id}: unknown claim ${c}`);
    for (const s of i.source_ids) if (!sources.has(s)) out.push(`incident ${i.id}: unknown source ${s}`);
    for (const r of i.route_ids) if (!routes.has(r)) out.push(`incident ${i.id}: unknown route ${r}`);
    for (const s of i.sector_ids) if (!entities.has(s)) out.push(`incident ${i.id}: unknown sector ${s}`);
    // Every source an incident lists must be reachable through one of its claims.
    const viaClaims = new Set(i.claim_ids.flatMap((c) => claims.get(c)?.source_ids ?? []));
    for (const s of i.source_ids) if (!viaClaims.has(s)) out.push(`incident ${i.id}: source ${s} not cited by any of its claims`);
  }

  for (const e of d.entities.entities) {
    for (const r of [...e.sector_ids, ...e.region_ids]) if (!entities.has(r)) out.push(`entity ${e.id}: unknown reference ${r}`);
  }

  for (const e of d.edges.edges) {
    if (!entities.has(e.source_id)) out.push(`edge ${e.id}: unknown source entity ${e.source_id}`);
    if (!entities.has(e.target_id)) out.push(`edge ${e.id}: unknown target entity ${e.target_id}`);
    for (const c of e.claim_ids) if (!claims.has(c)) out.push(`edge ${e.id}: unknown claim ${c}`);
  }

  for (const r of d.routes.routes) {
    const rs = r.step_ids.map((id) => steps.get(id));
    if (rs.some((s) => !s)) out.push(`route ${r.id}: unknown step`);
    const ok = rs.filter(Boolean);
    ok.forEach((s, i) => {
      if (s.route_id !== r.id) out.push(`step ${s.id}: route_id ${s.route_id} but listed by ${r.id}`);
      if (s.order !== i + 1) out.push(`step ${s.id}: order ${s.order}, expected ${i + 1}`);
    });
    const ai = ok.filter((s) => s.kind === "ai_change");
    if (ai.length !== 1) out.push(`route ${r.id}: needs exactly one 'what AI changes' step, has ${ai.length}`);
    if (ok[0] && ok[0].kind !== "ai_change") out.push(`route ${r.id}: the first step must be the AI step`);
    for (const id of [...r.incident_ids]) if (!incidents.has(id)) out.push(`route ${r.id}: unknown incident ${id}`);
    for (const id of [...r.claim_ids, ...r.ai_contribution.evidence_claim_ids, ...r.manual_fallback.claim_ids, ...r.map.claim_ids])
      if (!claims.has(id)) out.push(`route ${r.id}: unknown claim ${id}`);
    for (const id of [...r.relevant_region_ids, ...r.map.region_ids]) if (!entities.has(id)) out.push(`route ${r.id}: unknown region ${id}`);

    // The AI contribution must rest on authoritative, non-scenario evidence, independent of the precedent.
    const aiEvidence = r.ai_contribution.evidence_claim_ids.map((id) => claims.get(id)).filter(Boolean);
    const strong = aiEvidence.filter(
      (c) => c.evidence_class !== "scenario_assumption" && c.source_ids.some((s) => AUTHORITATIVE_TYPES.has(sources.get(s)?.source_type)),
    );
    if (strong.length === 0) out.push(`route ${r.id}: AI contribution has no authoritative observed or assessed claim`);

    // People must never be left without a way out: every route names where its chain can be broken.
    const n = r.step_ids.length;
    for (const b of r.breaks ?? []) {
      if (b.after_step >= n) out.push(`route ${r.id}: break after step ${b.after_step} but the route has ${n} steps`);
      for (const id of b.claim_ids) if (!claims.has(id)) out.push(`route ${r.id}: break cites unknown claim ${id}`);
    }
    for (const id of [r.takeaway?.happened_claim, r.takeaway?.ai_claim].filter(Boolean))
      if (!claims.has(id)) out.push(`route ${r.id}: takeaway cites unknown claim ${id}`);
    if (!(r.breaks ?? []).length) out.push(`route ${r.id}: no point where the chain can be broken`);
    for (const id of [...(r.human_fact?.claim_ids ?? []), ...(r.you_can ?? []).flatMap((y) => y.claim_ids)])
      if (!claims.has(id)) out.push(`route ${r.id}: unknown claim ${id}`);

    for (const y of r.you_can ?? [])
      for (const a of y.actions ?? []) if (!sources.has(a.source_id)) out.push(`route ${r.id}: action links unknown source ${a.source_id}`);
    for (const id of r.ai_role?.evidence.claim_ids ?? []) if (!claims.has(id)) out.push(`route ${r.id}: AI role cites unknown claim ${id}`);
    if (r.lead_step && !(r.step_ids.includes(r.lead_step) && steps.get(r.lead_step)?.figure)) out.push(`route ${r.id}: lead step ${r.lead_step} is not one of its steps with a figure`);

    // Anchor: a real incident, an official scenario or a controlled evaluation.
    if (r.incident_ids.length === 0) out.push(`route ${r.id}: no evidence anchor`);
  }

  // Starting from what people would notice: each impact keeps what happened apart from what is imagined.
  const seenReach = new Set();
  for (const im of d.routes.impacts ?? []) {
    if (seenReach.has(im.reach)) out.push(`impact ${im.reach}: listed twice`);
    seenReach.add(im.reach);
    for (const id of [...im.happened.claim_ids, ...(im.what_if?.claim_ids ?? []), ...im.you_can.flatMap((y) => y.claim_ids)])
      if (!claims.has(id)) out.push(`impact ${im.reach}: unknown claim ${id}`);
    for (const id of im.incident_ids) if (!incidents.has(id)) out.push(`impact ${im.reach}: unknown incident ${id}`);
    for (const a of im.you_can.flatMap((y) => y.actions ?? [])) if (!sources.has(a.source_id)) out.push(`impact ${im.reach}: action links unknown source ${a.source_id}`);
    if (!im.happened.claim_ids.some((id) => claims.get(id)?.evidence_class === "observed"))
      out.push(`impact ${im.reach}: 'what has happened' cites no observed claim`);
    if (im.what_if && im.what_if.claim_ids.some((id) => claims.get(id) && claims.get(id).evidence_class !== "scenario_assumption"))
      out.push(`impact ${im.reach}: 'what if' may cite scenario claims only`);
    if (!d.routes.routes.some((r) => r.reaches.includes(im.reach))) out.push(`impact ${im.reach}: no route reaches it`);
  }

  for (const h of d.routes.headline_checks ?? []) {
    for (const part of ["teaser", "answer", "said", "officials", "happened", "stopped"])
      for (const c of h[part].claim_ids) if (!claims.has(c)) out.push(`headline check ${h.id}: unknown claim ${c}`);
    for (const r of h.route_ids) if (!routes.has(r)) out.push(`headline check ${h.id}: unknown route ${r}`);
    // The clock's answer is only as good as its check: the check cannot predate the warning.
    if (h.watch && h.watch.checked < h.watch.from) out.push(`headline check ${h.id}: watch checked (${h.watch.checked}) before it started (${h.watch.from})`);
  }

  // The daily log: one entry a day, newest first, each inside the window and checked on its own day.
  const watch = d.routes.headline_checks?.[0]?.watch;
  const last = watch ? new Date(Date.parse(watch.from) + watch.days * 86_400_000).toISOString().slice(0, 10) : null;
  d.log.entries.forEach((e, i) => {
    const next = d.log.entries[i + 1];
    if (next && next.date >= e.date) out.push(`log ${e.date}: entries must be newest first, one a day`);
    if (watch && (e.date < watch.from || e.date > last)) out.push(`log ${e.date}: outside the ${watch.days}-day window`);
    if (e.checked.slice(0, 10) !== e.date) out.push(`log ${e.date}: checked on a different day (${e.checked})`);
    for (const x of [...e.items, ...(e.also ?? [])])
      for (const id of x.source_ids) {
        if (!sources.has(id)) out.push(`log ${e.date}: unknown source ${id}`);
        else if (!sources.get(id).publisher_country) out.push(`log ${e.date}: source ${id} has no publisher_country`);
      }
  });
  // The log map: every organisation tagged on a line is listed once, and every listed one is tagged somewhere.
  const orgs = new Set();
  for (const o of d.log.organisations ?? []) {
    if (orgs.has(o.id)) out.push(`log organisation ${o.id}: listed twice`);
    orgs.add(o.id);
  }
  const tagged = new Set();
  for (const e of d.log.entries)
    for (const x of [...e.items, ...(e.also ?? [])])
      for (const id of x.org_ids ?? []) {
        tagged.add(id);
        if (!orgs.has(id)) out.push(`log ${e.date}: unknown organisation ${id}`);
      }
  for (const id of orgs) if (!tagged.has(id)) out.push(`log organisation ${id}: on no line of the log`);

  for (const s of d.routes.steps) {
    for (const c of s.claim_ids) if (!claims.has(c)) out.push(`step ${s.id}: unknown claim ${c}`);
    for (const e of s.system_ids) if (!entities.has(e)) out.push(`step ${s.id}: unknown entity ${e}`);
    for (const c of s.focus?.claim_ids ?? []) if (!claims.has(c)) out.push(`step ${s.id}: focus cites unknown claim ${c}`);
    if (s.figure) {
      const f = s.figure;
      for (const c of f.claim_ids) if (!claims.has(c)) out.push(`step ${s.id}: figure cites unknown claim ${c}`);
      for (const p of f.places ?? []) if (p.incident_id && !incidents.has(p.incident_id)) out.push(`step ${s.id}: figure place names unknown case ${p.incident_id}`);
      // A figure on a step that happened must rest on something that happened.
      if (s.evidence_class === "observed" && !f.claim_ids.some((c) => claims.get(c)?.evidence_class === "observed"))
        out.push(`step ${s.id}: figure on an observed step cites no observed claim`);
      // A figure on a what-if step shows the scenario's own assumption, never a real event.
      if (s.evidence_class === "scenario_assumption" && f.claim_ids.some((c) => claims.get(c) && claims.get(c).evidence_class === "observed"))
        out.push(`step ${s.id}: figure on a what-if step cites an observed claim`);
      // Every number drawn must appear in the claims the figure cites, in one of its written forms.
      const cited = f.claim_ids.map((c) => `${claims.get(c)?.statement ?? ""} ${claims.get(c)?.quote ?? ""}`).join(" ");
      const forms = (v) => {
        const out = [String(v), v.toLocaleString("en-GB")];
        if (v >= 1e6) out.push(`${v / 1e6} million`, ...(v === 1e6 ? ["one million", "a million"] : []));
        return out;
      };
      for (const r of f.rows ?? []) {
        for (const v of [r.value, r.part?.value].filter((x) => x != null))
          if (!forms(v).some((x) => cited.includes(x))) out.push(`step ${s.id}: figure shows ${v}, which no cited claim states`);
        if (r.part && r.part.value > r.value) out.push(`step ${s.id}: figure part (${r.part.value}) is larger than its row (${r.value})`);
        if (f.unit && r.value / f.unit > 150) out.push(`step ${s.id}: figure needs ${Math.ceil(r.value / f.unit)} icons; raise the unit`);
      }
    }
    const classes = s.claim_ids.map((c) => claims.get(c)?.evidence_class);
    if (s.evidence_class === "observed" && !classes.includes("observed"))
      out.push(`step ${s.id}: marked observed but cites no observed claim`);
    if (s.evidence_class === "assessed" && !classes.some((c) => c === "assessed" || c === "observed"))
      out.push(`step ${s.id}: marked assessed but cites no assessed or observed claim`);
    if (s.evidence_class !== "scenario_assumption" && s.claim_ids.length === 0)
      out.push(`step ${s.id}: only scenario steps may stand without a claim`);
  }
  return out;
}

// Disclosure rules that can be checked mechanically.
export function securityProblems(d) {
  const out = [];
  const operatorNames = d.entities.entities.filter((e) => e.type === "organisation").map((e) => e.name);
  // Rule 3: never show a hypothetical scenario against a named operator.
  for (const s of d.routes.steps) {
    if (s.evidence_class !== "scenario_assumption") continue;
    for (const n of operatorNames) if (s.text.includes(n)) out.push(`step ${s.id}: scenario names operator ${n}`);
  }
  for (const r of d.routes.routes) {
    if (r.map.mode === "scenario_area" && r.map.evidence_class !== "scenario_assumption")
      out.push(`route ${r.id}: scenario map area must be labelled as a scenario`);
    for (const n of operatorNames) if (r.map.mode === "scenario_area" && r.map.caption.includes(n) && !r.map.caption.includes(`no ${n}`))
      out.push(`route ${r.id}: scenario map caption names ${n}`);
  }
  for (const s of d.routes.steps) {
    if (s.evidence_class !== "scenario_assumption" || !s.focus) continue;
    for (const n of operatorNames) if (s.focus.caption.includes(n)) out.push(`step ${s.id}: scenario map caption names operator ${n}`);
  }
  for (const im of d.routes.impacts ?? [])
    for (const n of operatorNames) if (im.what_if?.text.includes(n)) out.push(`impact ${im.reach}: what-if names operator ${n}`);
  for (const s of d.routes.steps) {
    if (s.evidence_class !== "scenario_assumption" || !s.figure) continue;
    const t = [s.figure.caption ?? "", ...(s.figure.rows ?? []).map((r) => r.label)].join(" ");
    for (const n of operatorNames) if (t.includes(n)) out.push(`step ${s.id}: what-if figure names operator ${n}`);
  }
  // Rule 5 and 7: no access or attack mechanics in any displayed text.
  const texts = [
    ...(d.routes.impacts ?? []).map((im) => [`impact ${im.reach}`, `${im.happened.text} ${im.what_if?.text ?? ""}`]),
    ...d.routes.routes.filter((r) => r.ai_role).map((r) => [`route ${r.id} AI role`, `${r.ai_role.ask} ${r.ai_role.evidence.text}`]),
    ...d.routes.steps.filter((s) => s.figure).map((s) => [`step ${s.id} figure`, [s.figure.caption ?? "", ...(s.figure.rows ?? []).flatMap((r) => [r.label, r.part?.label ?? ""]), ...(s.figure.places ?? []).map((p) => p.label), ...(s.figure.items ?? []).map((i) => i.label)].join(" ")]),
    ...d.routes.steps.map((s) => [`step ${s.id}`, s.text]),
    ...d.routes.routes.flatMap((r) => [[`route ${r.id}`, `${r.summary} ${r.lede ?? ""} ${r.ai_contribution.new_capability} ${(r.breaks ?? []).map((b) => b.text).join(" ")}`]]),
    ...d.log.entries.map((e) => [`log ${e.date}`, [e.summary, ...e.items.flatMap((x) => [x.title, x.what, x.ai, x.counts]), ...(e.also ?? []).map((x) => x.text)].join(" ")]),
    ...d.claims.claims.map((c) => [`claim ${c.id}`, `${c.statement} ${c.quote ?? ""}`]),
    ...d.incidents.incidents.map((i) => [`incident ${i.id}`, `${i.what_failed_first} ${i.physical_effect}`]),
  ];
  for (const [where, t] of texts) if (MECHANISM_TERMS.test(t)) out.push(`${where}: mentions attack mechanics (${t.match(MECHANISM_TERMS)[0]})`);
  return out;
}

// House style: no em-dashes in any data, schema or doc file Yarrow publishes.
export function styleProblems(root = ROOT) {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(json|geojson|md)$/.test(name) && readFileSync(p, "utf8").includes(EM_DASH)) out.push(`em-dash in ${p.slice(root.length + 1)}`);
    }
  };
  for (const d of ["data/v1", "data/geo", "schema", "docs"]) {
    try {
      walk(join(root, d));
    } catch {
      /* folder not created yet */
    }
  }
  return out;
}
