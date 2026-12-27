import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { loadData, loadSchemas, schemaProblems, integrityProblems, securityProblems, styleProblems } from "../scripts/lib/checks.mjs";

// The loader is plain JavaScript; the tests mutate the data freely, so it is typed loosely here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Data = any;
const fresh = (): Data => loadData();

describe("canonical data", () => {
  it("matches the JSON Schemas", () => {
    expect(schemaProblems(fresh(), loadSchemas())).toEqual([]);
  });
  it("passes integrity and evidence rules", () => {
    expect(integrityProblems(fresh())).toEqual([]);
  });
  it("passes the mechanical security rules", () => {
    expect(securityProblems(fresh())).toEqual([]);
  });
  it("has no em-dashes in data, schemas or docs", () => {
    expect(styleProblems()).toEqual([]);
  });
  it("gives every route exactly one AI step, first", () => {
    const d = fresh();
    for (const r of d.routes.routes) {
      const steps = r.step_ids.map((id: string) => d.routes.steps.find((s: { id: string }) => s.id === id));
      expect(steps[0].kind).toBe("ai_change");
      expect(steps.filter((s: { kind: string }) => s.kind === "ai_change")).toHaveLength(1);
    }
  });
  it("has a country outline for every place a real case happened", () => {
    const world = JSON.parse(readFileSync(new URL("../data/geo/world.geojson", import.meta.url), "utf8"));
    const ids = new Set(world.features.map((f: { properties: { id: string } }) => f.properties.id));
    for (const i of fresh().incidents.incidents) if (i.country !== "GLOBAL") expect(ids.has(i.country)).toBe(true);
  });
  it("uses only the four AI involvement labels", () => {
    const allowed = new Set(["none_documented", "assisted", "largely_automated", "not_established"]);
    for (const i of fresh().incidents.incidents) expect(allowed.has(i.ai_involvement)).toBe(true);
  });
});

describe("the checks catch what they should", () => {
  it("flags an observed step with no observed claim", () => {
    const d = fresh();
    const s = d.routes.steps.find((x: { evidence_class: string }) => x.evidence_class === "observed");
    s.claim_ids = d.claims.claims.filter((c: { evidence_class: string }) => c.evidence_class === "assessed").slice(0, 1).map((c: { id: string }) => c.id);
    expect(integrityProblems(d).some((p: string) => p.includes("marked observed"))).toBe(true);
  });
  it("flags an AI contribution resting only on scenario or news evidence", () => {
    const d = fresh();
    const scen = d.claims.claims.find((c: { evidence_class: string }) => c.evidence_class === "scenario_assumption");
    d.routes.routes[0].ai_contribution.evidence_claim_ids = [scen.id];
    expect(integrityProblems(d).some((p: string) => p.includes("AI contribution"))).toBe(true);
  });
  it("flags a scenario step that names an operator", () => {
    const d = fresh();
    const s = d.routes.steps.find((x: { evidence_class: string }) => x.evidence_class === "scenario_assumption");
    s.text += " Thames Water loses control.";
    expect(securityProblems(d).some((p: string) => p.includes("names operator"))).toBe(true);
  });
  it("flags access mechanics in displayed text", () => {
    const d = fresh();
    d.routes.steps[0].text += " They used default passwords.";
    expect(securityProblems(d).some((p: string) => p.includes("attack mechanics"))).toBe(true);
  });
  it("flags a route that leaves readers with nowhere to break the chain", () => {
    const d = fresh();
    d.routes.routes[0].breaks = [];
    expect(integrityProblems(d).some((p: string) => p.includes("can be broken"))).toBe(true);
  });
  it("flags a break placed after the last step", () => {
    const d = fresh();
    d.routes.routes[0].breaks[0].after_step = d.routes.routes[0].step_ids.length;
    expect(integrityProblems(d).some((p: string) => p.includes("break after step"))).toBe(true);
  });
  it("flags a dangling source reference", () => {
    const d = fresh();
    d.claims.claims[0].source_ids = ["no-such-source"];
    expect(integrityProblems(d).some((p: string) => p.includes("unknown source"))).toBe(true);
  });
  it("flags a sensitive attribute name through the schema", () => {
    const d = fresh();
    d.entities.entities[0].attributes.substation_headroom_mw = 12;
    expect(schemaProblems(d, loadSchemas()).length).toBeGreaterThan(0);
  });
  it("flags an impact whose 'what has happened' cites no observed claim", () => {
    const d = fresh();
    d.routes.impacts[0].happened.claim_ids = ["c-nrr-water-london"];
    expect(integrityProblems(d).some((p: string) => p.includes("cites no observed claim"))).toBe(true);
  });
  it("flags an impact 'what if' that cites a real event", () => {
    const d = fresh();
    const im = d.routes.impacts.find((x: { what_if?: unknown }) => x.what_if);
    im.what_if.claim_ids = ["c-coop-fresh"];
    expect(integrityProblems(d).some((p: string) => p.includes("may cite scenario claims only"))).toBe(true);
  });
  it("flags an impact 'what if' that names an operator", () => {
    const d = fresh();
    const org = d.entities.entities.find((e: { type: string }) => e.type === "organisation");
    const im = d.routes.impacts.find((x: { what_if?: unknown }) => x.what_if);
    im.what_if.text = `${im.what_if.text} ${org.name} is the target.`;
    expect(securityProblems(d).some((p: string) => p.includes("what-if names operator"))).toBe(true);
  });
  it("flags a household action that links to an unknown source", () => {
    const d = fresh();
    const y = d.routes.impacts[0].you_can.find((x: { actions?: unknown[] }) => x.actions);
    y.actions[0].source_id = "no-such-source";
    expect(integrityProblems(d).some((p: string) => p.includes("action links unknown source"))).toBe(true);
  });
  it("flags a figure on an observed step that cites no observed claim", () => {
    const d = fresh();
    const s = d.routes.steps.find((x: { id: string }) => x.id === "s08-3");
    s.figure.claim_ids = ["c-nrr-water-london"];
    expect(integrityProblems(d).some((p: string) => p.includes("figure on an observed step cites no observed claim"))).toBe(true);
  });
  it("flags a what-if figure that cites a real event", () => {
    const d = fresh();
    const s = d.routes.steps.find((x: { id: string }) => x.id === "s01-5");
    s.figure.claim_ids = ["c-ukraine-intrusion"];
    expect(integrityProblems(d).some((p: string) => p.includes("figure on a what-if step cites an observed claim"))).toBe(true);
  });
  it("flags a highlighted part larger than its whole", () => {
    const d = fresh();
    const s = d.routes.steps.find((x: { id: string }) => x.id === "s05-3");
    s.figure.rows[0].part.value = 80000;
    expect(integrityProblems(d).some((p: string) => p.includes("is larger than its row"))).toBe(true);
  });
  it("flags a figure number that no cited claim states", () => {
    const d = fresh();
    const s = d.routes.steps.find((x: { id: string }) => x.id === "s08-3");
    s.figure.rows[0].value = 900;
    expect(integrityProblems(d).some((p: string) => p.includes("which no cited claim states"))).toBe(true);
  });
  it("flags a count that would need too many icons", () => {
    const d = fresh();
    const s = d.routes.steps.find((x: { id: string }) => x.id === "s03-2");
    s.figure.unit = 10000;
    expect(integrityProblems(d).some((p: string) => p.includes("raise the unit"))).toBe(true);
  });
  it("gives each of power, water and food an impact panel", () => {
    expect(fresh().routes.impacts.map((im: { reach: string }) => im.reach).sort()).toEqual(["food", "power", "water"]);
  });
  it("puts routes 02, 07 and 08 side by side as three kinds of AI authority", () => {
    const roles = fresh().routes.routes.filter((r: { ai_role?: unknown }) => r.ai_role).map((r: { number: string; ai_role: { kind: string } }) => `${r.number}:${r.ai_role.kind}`);
    expect(roles.sort()).toEqual(["02:acts", "07:advises", "08:runs"]);
  });
  it("flags a log entry that cites an unknown source", () => {
    const d = fresh();
    d.log.entries[0].items[0].source_ids = ["no-such-source"];
    expect(integrityProblems(d).some((p: string) => p.includes("log") && p.includes("unknown source"))).toBe(true);
  });
  it("flags a log line that names an unknown organisation, and an organisation on no line", () => {
    const d = fresh();
    d.log.entries[0].items[0].org_ids = ["no-such-organisation"];
    d.log.organisations.push({ id: "never-tagged", name: "Never tagged", country: "FR", reach: "food", attack: true, ai_said: false });
    const problems = integrityProblems(d);
    expect(problems.some((p: string) => p.includes("unknown organisation no-such-organisation"))).toBe(true);
    expect(problems.some((p: string) => p.includes("never-tagged") && p.includes("on no line"))).toBe(true);
  });
  it("flags a source cited in the log with no publisher country", () => {
    const d = fresh();
    const id = d.log.entries[0].items[0].source_ids[0];
    delete d.sources.sources.find((s: { id: string }) => s.id === id).publisher_country;
    expect(integrityProblems(d).some((p: string) => p.includes(id) && p.includes("no publisher_country"))).toBe(true);
  });
  it("flags log entries out of order or outside the window", () => {
    const d = fresh();
    d.log.entries.push({ ...d.log.entries[0], date: "2027-03-01", checked: "2027-03-01T09:00Z" });
    const problems = integrityProblems(d);
    expect(problems.some((p: string) => p.includes("newest first"))).toBe(true);
    expect(problems.some((p: string) => p.includes("outside the 60-day window"))).toBe(true);
  });
});
