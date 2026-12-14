// Checks the derived compute and electricity files. Tests read only local
// files; the checks against the London Compute Ring source run only when that
// repo is present next to this one.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  BASES,
  GROUPS,
  MEASURES,
  MIN_SITES,
  MW_GROUPS,
  NOT_DISCLOSED,
  STATUSES,
  countForRule,
  deriveCompute,
  deriveElectricity,
  parseCsv,
  pointInGeometry,
  stableJson,
} from '../scripts/derive-compute.mjs';

type GroupName = 'operating' | 'approved' | 'proposed';
type MeasureName = 'it_load_mw' | 'max_proposed_mw';
type Measure = { disclosed: number; sum: number | null; suppressed?: true };
const expectedMeasure = {
  operating: 'it_load_mw',
  approved: 'max_proposed_mw',
  proposed: 'max_proposed_mw',
} as const;
type Groups = {
  [G in GroupName]: { sites: number } & Record<(typeof expectedMeasure)[G], Measure>;
};
type Node = {
  sites_by_status: Record<string, number>;
  groups: Groups;
};
type Area = Partial<Node> & {
  la_code: string;
  la_name: string;
  corridor: string;
  suppressed: boolean;
  corridor_note?: string;
};
type Corridor = Node & { corridor: string };
type ComputeAreas = {
  source: {
    id: string;
    repo: string;
    commit: string;
    sites_total: number;
    sites_itemised: number;
    excluded_aggregates: number;
    last_reviewed_range: [string, string];
  };
  rule: { min_sites_for_area_figures: number; min_sites_for_mw_cells: number; note: string };
  statuses: string[];
  mw_groups: Record<string, string[]>;
  measures: Record<GroupName, MeasureName>;
  areas: Area[];
  corridors: Corridor[];
  ring_total: Node & { basis_counts: Record<MeasureName, Record<string, number>> };
  attribution_checks: { attributed_la_code: string; point_la_code: string | null }[];
};
type Electricity = {
  source: { id: string; url: string; retrieved: string; licence: string; note: string };
  year: number;
  unit: string;
  areas: { la_code: string; la_name: string; total_gwh: number; domestic_gwh: number; non_domestic_gwh: number }[];
};
type RawMeasure = { disclosed: number; sum: number; published: boolean; reason: string | null };
type RawNode = {
  sites_by_status: Record<string, number>;
  groups: Record<GroupName, { sites: number; it_load_mw: RawMeasure; max_proposed_mw: RawMeasure }>;
  basis_counts: Record<string, Record<string, number>>;
};

const G = GROUPS as GroupName[];
const M = MEASURES as MeasureName[];

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const COMPUTE_PATH = join(ROOT, 'data/v1/derived/compute-areas.json');
const ELECTRICITY_PATH = join(ROOT, 'data/v1/derived/electricity-consumption-2024.json');
const SOURCE_REPO = resolve(ROOT, '..', 'london-compute-ring');
const SOURCE_SITES = join(SOURCE_REPO, 'data/sites.geojson');
const LAD_PATH = join(ROOT, 'data/raw/lad-bgc.geojson');

const computeText = readFileSync(COMPUTE_PATH, 'utf8');
const compute = JSON.parse(computeText) as ComputeAreas;
const electricity = JSON.parse(readFileSync(ELECTRICITY_PATH, 'utf8')) as Electricity;

// Each published sum is rounded to 0.1 on its own, so adding n of them can
// drift from the rounded total by up to 0.05 per term.
const tolerance = (terms: number) => 0.05 * (terms + 1) + 1e-9;
const small = (n: number) => n > 0 && n < MIN_SITES;
const total = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);

function shownAreas(o: ComputeAreas, corridor?: string) {
  return o.areas.filter((a) => !a.suppressed && (corridor === undefined || a.corridor === corridor)) as (Area & Node)[];
}

function publishedCell(node: Node, group: GroupName) {
  return group === 'operating' ? node.groups.operating.it_load_mw : node.groups[group].max_proposed_mw;
}

function nodesOf(o: ComputeAreas): [string, Node][] {
  return [
    ...shownAreas(o).map((a) => [a.la_code, a] as [string, Node]),
    ...o.corridors.map((c) => [c.corridor, c] as [string, Node]),
    ['ring', o.ring_total],
  ];
}

// Every sum anyone can work out by subtracting published cells from a larger
// published cell. Areas nest in corridors and corridors in the ring, so the
// finest such residuals are: a corridor minus its published areas, and the
// ring minus its published corridors and the published areas of unpublished
// corridors. Coarser combinations are listed too.
function derivableResiduals(o: ComputeAreas) {
  const out: { where: string; sites: number; disclosed: number; sum: number; terms: number }[] = [];
  for (const g of G) {
    const m = expectedMeasure[g];
    const pub = (x: Node) => publishedCell(x, g).sum !== null;
    const minus = (where: string, base: Node, parts: Node[]) =>
      out.push({
        where: `${where} / ${g} / ${m}`,
        sites: base.groups[g].sites - parts.reduce((n, p) => n + p.groups[g].sites, 0),
        disclosed: publishedCell(base, g).disclosed - parts.reduce((n, p) => n + publishedCell(p, g).disclosed, 0),
        sum: (publishedCell(base, g).sum as number) - parts.reduce((n, p) => n + (publishedCell(p, g).sum as number), 0),
        terms: parts.length,
      });
    for (const c of o.corridors) {
      if (pub(c)) minus(`corridor ${c.corridor} minus its areas`, c, shownAreas(o, c.corridor).filter(pub));
    }
    if (pub(o.ring_total)) {
      const corridors = o.corridors.filter(pub);
      const deeper = o.corridors.filter((c) => !pub(c)).flatMap((c) => shownAreas(o, c.corridor).filter(pub));
      minus('ring minus corridors', o.ring_total, corridors);
      minus('ring minus corridors and areas', o.ring_total, [...corridors, ...deeper]);
      minus('ring minus areas', o.ring_total, shownAreas(o).filter(pub));
    }
  }
  return out;
}

function sourceHead(): string | null {
  if (!existsSync(SOURCE_SITES)) return null;
  try {
    return execFileSync('git', ['-C', SOURCE_REPO, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}
const head = sourceHead();
const sourceMatches = head !== null && head === compute.source.commit && existsSync(LAD_PATH);

function walk(value: unknown, visit: (key: string | null, v: unknown, path: string) => void, path = '$') {
  if (Array.isArray(value)) value.forEach((v, i) => walk(v, visit, `${path}[${i}]`));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      visit(k, v, `${path}.${k}`);
      walk(v, visit, `${path}.${k}`);
    }
  } else visit(null, value, path);
}

// ------------------------------------------------------------------ fixture

const square = (code: string, name: string, x0: number) => ({
  type: 'Feature',
  properties: { LAD24CD: code, LAD24NM: name },
  geometry: { type: 'Polygon', coordinates: [[[x0, 0], [x0 + 1, 0], [x0 + 1, 1], [x0, 1], [x0, 0]]] },
});
const mw = (value: number) => ({ value, unit: 'MW', basis: 'stated', source: 'x' });
let seq = 0;
const site = (x: number, authority: string, status: string, corridor: string, value: number | null, role?: string) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [x, 0.5] },
  properties: {
    id: `site-${String(++seq).padStart(2, '0')}`,
    name: `Secret Hall ${seq}`,
    operator: 'Hidden Operator',
    status,
    local_authority: authority,
    corridor,
    power: { it_load_mw: value === null ? null : mw(value), max_proposed_mw: value === null ? null : mw(value) },
    last_reviewed: `2026-11-${String(10 + seq).padStart(2, '0')}`,
    ...(role ? { role } : {}),
  },
});
const ALPHA = 'London Borough of Alpha';
const LADS = [
  square('E09000901', 'Alpha', 0),
  square('E07000902', 'Beta', 1),
  square('E09000903', 'Gamma', 2),
  square('E07000904', 'Delta', 3),
  square('E07000905', 'Eps', 4),
];
const FEATURES = [
  site(0.1, ALPHA, 'operating', 'east', 10),
  site(0.2, ALPHA, 'operating', 'east', 20),
  site(0.3, ALPHA, 'operating', 'east', 30),
  site(1.5, ALPHA, 'operating', 'east', 40), // point in Beta, planning authority Alpha
  site(0.5, ALPHA, 'proposed', 'inner', 5),
  site(1.2, 'Beta Borough Council', 'operating', 'east', 7),
  site(1.4, 'Beta Borough Council', 'decommissioned', 'east', 3),
  site(2.2, 'Gamma Development Corporation', 'operating', 'east', 1),
  site(2.4, 'Gamma Development Corporation', 'operating', 'east', 2),
  site(2.6, 'Gamma Development Corporation', 'operating', 'east', 3),
  site(3.2, 'Delta District Council', 'operating', 'west', 100),
  site(3.4, 'Delta District Council', 'operating', 'west', 200),
  site(3.6, 'Delta District Council', 'operating', 'west', 300),
  site(4.5, 'Eps Council', 'operating', 'south', 50),
  site(0.8, ALPHA, 'operating', 'east', 999, 'aggregate'),
];

describe('derivation on a fixture', () => {
  const output = deriveCompute({ features: FEATURES, lads: LADS, commit: 'abc1234' }).output as unknown as ComputeAreas;
  const area = (code: string) => output.areas.find((a) => a.la_code === code) as Area & Node;
  const corridor = (name: string) => output.corridors.find((c) => c.corridor === name) as Corridor;
  const hidden = { sum: null, suppressed: true };

  it('places sites by planning authority, and by point for a development corporation', () => {
    expect(area('E09000901').groups.operating.sites).toBe(4);
    expect(area('E09000903').groups.operating.sites).toBe(3);
    expect(output.attribution_checks).toEqual([{ attributed_la_code: 'E09000901', point_la_code: 'E07000902' }]);
  });

  it('lists areas below the minimum by name only', () => {
    expect(area('E07000902')).toEqual({ la_code: 'E07000902', la_name: 'Beta', corridor: 'east', suppressed: true });
    expect(area('E07000905')).toEqual({ la_code: 'E07000905', la_name: 'Eps', corridor: 'south', suppressed: true });
  });

  it('counts by status but sums only by group, never decommissioned', () => {
    expect(output.ring_total.sites_by_status).toEqual({
      operating: 12,
      approved: 0,
      in_planning: 0,
      proposed: 1,
      decommissioned: 1,
    });
    expect(output.ring_total.groups.operating.it_load_mw).toEqual({ disclosed: 12, sum: 763 });
    expect(output.ring_total.groups.approved).toEqual({
      sites: 0,
      max_proposed_mw: { disclosed: 0, ...hidden },
    });
  });

  it('hides a cell with fewer than three sites but keeps its counts', () => {
    expect(area('E09000901').groups.proposed).toEqual({
      sites: 1,
      max_proposed_mw: { disclosed: 1, ...hidden },
    });
    expect(corridor('south').groups.operating.it_load_mw).toEqual({ disclosed: 1, ...hidden });
  });

  it('hides the smallest area cell when a corridor would give away one site', () => {
    // East minus Alpha minus Gamma would be Beta's single site, so Gamma goes.
    expect(area('E09000903').groups.operating.it_load_mw).toEqual({ disclosed: 3, ...hidden });
    expect(area('E09000901').groups.operating.it_load_mw).toEqual({ disclosed: 4, sum: 100 });
  });

  it('hides a corridor cell when the ring would give away one site, skipping cells that would not help', () => {
    // Ring minus east minus west would be Eps's single site. West is smaller,
    // but hiding it adds nothing because its areas are all shown, so east goes.
    expect(corridor('east').groups.operating.it_load_mw).toEqual({ disclosed: 8, ...hidden });
    expect(corridor('west').groups.operating.it_load_mw).toEqual({ disclosed: 3, sum: 600 });
    expect(area('E07000904').groups.operating.it_load_mw).toEqual({ disclosed: 3, sum: 600 });
  });

  it('leaves no residual of one or two sites', () => {
    for (const r of derivableResiduals(output)) {
      expect(small(r.sites), r.where).toBe(false);
      expect(small(r.disclosed), r.where).toBe(false);
    }
  });

  it('notes a split corridor and leaves campus aggregates out', () => {
    expect(area('E09000901').corridor).toBe('east');
    expect(area('E09000901').corridor_note).toMatch(/east, inner/);
    expect(output.source).toMatchObject({ sites_total: 15, sites_itemised: 14, excluded_aggregates: 1 });
    expect(output.source.last_reviewed_range).toEqual(['2026-11-11', '2026-11-24']);
  });

  it('never copies site fields into the output', () => {
    const text = stableJson(output);
    for (const bad of ['Secret Hall', 'Hidden Operator', 'site-0', 'Borough', 'Council', 'Development', '0.5', '1.5']) {
      expect(text).not.toContain(bad);
    }
  });

  it('is deterministic whatever the input order', () => {
    const again = deriveCompute({ features: [...FEATURES].reverse(), lads: [...LADS].reverse(), commit: 'abc1234' });
    expect(stableJson(again.output)).toBe(stableJson(output));
  });

  it('stops on an unknown authority, a stray development corporation point or an unknown status', () => {
    expect(() => deriveCompute({ features: [site(0.5, 'Nowhere Council', 'operating', 'east', 1)], lads: LADS, commit: 'x' })).toThrow(
      /matches no district/,
    );
    expect(() =>
      deriveCompute({ features: [site(9, 'Gamma Development Corporation', 'operating', 'east', 1)], lads: LADS, commit: 'x' }),
    ).toThrow(/no single district/);
    expect(() => deriveCompute({ features: [site(0.5, ALPHA, 'refused', 'east', 1)], lads: LADS, commit: 'x' })).toThrow(
      /status refused/,
    );
  });

  it('respects holes in polygons', () => {
    const holed = {
      type: 'Polygon',
      coordinates: [
        [[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]],
        [[1, 1], [3, 1], [3, 3], [1, 3], [1, 1]],
      ],
    };
    expect(pointInGeometry([0.5, 0.5], holed)).toBe(true);
    expect(pointInGeometry([2, 2], holed)).toBe(false);
  });
});

// --------------------------------------------------------- compute-areas.json

describe('compute-areas.json', () => {
  it('records the source, the rule and the groups', () => {
    const s = compute.source;
    expect(s.id).toBe('prismatic-ldn-compute-2026-12');
    expect(s.repo).toBe('prismatic-labs/ldn-compute');
    expect(s.commit).toMatch(/^[0-9a-f]{7,}$/);
    expect(s.excluded_aggregates).toBe(3);
    expect(s.sites_total).toBe(s.sites_itemised + s.excluded_aggregates);
    expect(s.last_reviewed_range[0] <= s.last_reviewed_range[1]).toBe(true);
    expect(compute.rule.min_sites_for_area_figures).toBe(MIN_SITES);
    expect(compute.rule.min_sites_for_mw_cells).toBe(MIN_SITES);
    expect(compute.rule.note).not.toContain(String.fromCodePoint(0x2014));
    expect(compute.statuses).toEqual(STATUSES);
    expect(compute.mw_groups).toEqual(MW_GROUPS);
    expect(compute.measures).toEqual(expectedMeasure);
    expect(Object.values(MW_GROUPS).flat()).not.toContain('decommissioned');
  });

  it('keeps measurement-basis counts at ring level only', () => {
    for (const block of [...compute.areas, ...compute.corridors]) expect(block).not.toHaveProperty('basis_counts');
    expect(Object.keys(compute.ring_total.basis_counts).sort()).toEqual([...M].sort());
  });

  it('keeps areas, corridors and checks sorted and consistent', () => {
    const codes = compute.areas.map((a) => a.la_code);
    expect(codes).toEqual([...codes].sort());
    expect(new Set(codes).size).toBe(codes.length);
    const names = compute.corridors.map((c) => c.corridor);
    expect(names).toEqual([...names].sort());
    expect(new Set(compute.areas.map((a) => a.corridor))).toEqual(new Set(names));
    const checks = compute.attribution_checks.map((c) => `${c.attributed_la_code} ${c.point_la_code ?? ''}`);
    expect(checks).toEqual([...checks].sort());
    expect(computeText).toBe(stableJson(compute));
  });

  it('lists areas below the minimum by name only', () => {
    for (const a of compute.areas) {
      if (a.suppressed) {
        expect(Object.keys(a).sort()).toEqual(['corridor', 'la_code', 'la_name', 'suppressed']);
      } else {
        expect(countForRule(a.sites_by_status)).toBeGreaterThanOrEqual(MIN_SITES);
      }
    }
    expect(compute.areas.some((a) => a.suppressed)).toBe(true);
  });

  it('shows a megawatt cell only with at least three sites and three disclosing', () => {
    for (const [where, node] of nodesOf(compute)) {
      expect(Object.keys(node.groups).sort(), where).toEqual([...G].sort());
      for (const g of G) {
        const grp = node.groups[g];
        expect(grp.sites, `${where} ${g}`).toBe(MW_GROUPS[g].reduce((n: number, s: string) => n + node.sites_by_status[s], 0));
        const m = expectedMeasure[g];
        expect(Object.keys(grp).sort(), where).toEqual([m, 'sites'].sort());
        const cell = publishedCell(node, g);
        expect(cell.disclosed).toBeLessThanOrEqual(grp.sites);
        if (cell.sum === null) {
          expect(cell.suppressed, `${where} ${g} ${m}`).toBe(true);
        } else {
          expect(cell.suppressed, `${where} ${g} ${m}`).toBeUndefined();
          expect(grp.sites, `${where} ${g} ${m}`).toBeGreaterThanOrEqual(MIN_SITES);
          expect(cell.disclosed, `${where} ${g} ${m}`).toBeGreaterThanOrEqual(MIN_SITES);
        }
      }
    }
  });

  it('counts decommissioned sites but never sums them', () => {
    for (const [where, node] of nodesOf(compute)) {
      const inGroups = G.reduce((n, g) => n + node.groups[g].sites, 0);
      expect(inGroups + node.sites_by_status.decommissioned, where).toBe(total(node.sites_by_status));
    }
  });

  it('leaves no derivable residual of one or two sites at any level', () => {
    const residuals = derivableResiduals(compute);
    expect(residuals.length).toBeGreaterThan(0);
    for (const r of residuals) {
      expect(small(r.sites), `${r.where}: ${r.sites} sites`).toBe(false);
      expect(small(r.disclosed), `${r.where}: ${r.disclosed} disclosing`).toBe(false);
      expect(r.sum, r.where).toBeGreaterThanOrEqual(-tolerance(r.terms));
    }
  });

  it('carries no location, site, operator, grid, water, cooling or link fields', () => {
    // Status, group and basis names are the only allowed keys that contain a
    // banned word ("in_planning", "planning_doc").
    const allowed = new Set([...STATUSES, ...BASES, ...G]);
    const bannedExact = /^(lat|lng|lon|latitude|longitude|coordinates|geometry|bbox|name|names|site|site_ids|ids|address|postcode)$/i;
    const bannedPart = /operator|planning|substation|grid|water|cooling|url|href|link|ref/i;
    walk(compute, (key, value, path) => {
      if (key !== null) {
        expect(bannedExact.test(key), path).toBe(false);
        if (!allowed.has(key)) expect(bannedPart.test(key), path).toBe(false);
        return;
      }
      if (typeof value === 'string') expect(value, path).not.toMatch(/https?:|www\./i);
      // Coordinates would show up as long decimals; every figure here has at
      // most one decimal place.
      if (typeof value === 'number') expect(Math.abs(value * 10 - Math.round(value * 10)), path).toBeLessThan(1e-6);
    });
  });

  it.skipIf(!existsSync(SOURCE_SITES))('contains no site id, name, operator or planning reference from the source', () => {
    const features = JSON.parse(readFileSync(SOURCE_SITES, 'utf8')).features as { properties: Record<string, any> }[];
    const secrets = new Set<string>();
    for (const { properties: p } of features) {
      for (const v of [p.id, p.name, p.operator, p.planning_ref?.id]) if (typeof v === 'string' && v) secrets.add(v);
    }
    walk(compute, (key, value, path) => {
      if (key === null && typeof value === 'string') expect(secrets.has(value), path).toBe(false);
    });
    for (const s of secrets) if (s.length >= 8) expect(computeText.includes(s), s).toBe(false);
  });

  it('lists attribution checks by district code only', () => {
    for (const c of compute.attribution_checks) {
      expect(Object.keys(c).sort()).toEqual(['attributed_la_code', 'point_la_code']);
      expect(c.attributed_la_code).toMatch(/^[EWSN]\d{8}$/);
      if (c.point_la_code !== null) expect(c.point_la_code).toMatch(/^[EWSN]\d{8}$/);
      expect(c.point_la_code).not.toBe(c.attributed_la_code);
      expect(compute.areas.map((a) => a.la_code)).toContain(c.attributed_la_code);
    }
  });

  it('reconciles counts: corridors add up to the ring total', () => {
    const ring = compute.ring_total;
    for (const s of STATUSES) {
      expect(compute.corridors.reduce((n, c) => n + c.sites_by_status[s], 0)).toBe(ring.sites_by_status[s]);
    }
    for (const g of G) {
      expect(compute.corridors.reduce((n, c) => n + c.groups[g].sites, 0)).toBe(ring.groups[g].sites);
      expect(compute.corridors.reduce((n, c) => n + publishedCell(c, g).disclosed, 0)).toBe(publishedCell(ring, g).disclosed);
      if (publishedCell(ring, g).sum !== null && compute.corridors.every((c) => publishedCell(c, g).sum !== null)) {
        const sum = compute.corridors.reduce((n, c) => n + (publishedCell(c, g).sum as number), 0);
        expect(Math.abs(sum - (publishedCell(ring, g).sum as number))).toBeLessThanOrEqual(tolerance(compute.corridors.length));
      }
    }
    for (const m of M) {
      expect(Object.keys(ring.basis_counts[m]).sort()).toEqual([...BASES, NOT_DISCLOSED].sort());
      expect(total(ring.basis_counts[m])).toBe(compute.source.sites_itemised);
    }
    expect(total(ring.sites_by_status)).toBe(compute.source.sites_itemised);
  });

  it('reconciles counts: shown areas plus hidden areas make each corridor', () => {
    for (const c of compute.corridors) {
      const shown = shownAreas(compute, c.corridor);
      const hidden = compute.areas.filter((a) => a.corridor === c.corridor && a.suppressed).length;
      const rest = Object.fromEntries(
        STATUSES.map((s) => [s, c.sites_by_status[s] - shown.reduce((n, a) => n + a.sites_by_status[s], 0)]),
      );
      for (const s of STATUSES) expect(rest[s], `${c.corridor} ${s}`).toBeGreaterThanOrEqual(0);
      if (hidden === 0) {
        expect(total(rest)).toBe(0);
      } else {
        // Each hidden area holds at least one itemised site and fewer than
        // MIN_SITES sites that count for the rule.
        expect(total(rest)).toBeGreaterThanOrEqual(hidden);
        expect(countForRule(rest)).toBeLessThanOrEqual((MIN_SITES - 1) * hidden);
      }
    }
  });

  it.skipIf(!sourceMatches)('matches a fresh derivation and reconciles exactly with hidden figures included', () => {
    const features = JSON.parse(readFileSync(SOURCE_SITES, 'utf8')).features;
    const lads = JSON.parse(readFileSync(LAD_PATH, 'utf8')).features;
    const { output, diagnostics } = deriveCompute({ features, lads, commit: compute.source.commit });
    expect(stableJson(output)).toBe(computeText);
    const raws = diagnostics.areas as unknown as {
      la_code: string;
      corridor: string;
      hidden: boolean;
      counted_for_rule: number;
      raw: RawNode;
    }[];
    const corridorRaw = new Map<string, RawNode>(
      (diagnostics.corridors as unknown as { corridor: string; raw: RawNode }[]).map((c) => [c.corridor, c.raw]),
    );
    for (const c of compute.corridors) {
      const all = raws.filter((a) => a.corridor === c.corridor);
      const raw = corridorRaw.get(c.corridor) as RawNode;
      for (const s of STATUSES) expect(all.reduce((n, a) => n + a.raw.sites_by_status[s], 0)).toBe(raw.sites_by_status[s]);
      for (const g of G) {
        for (const m of M) {
          expect(all.reduce((n, a) => n + a.raw.groups[g][m].disclosed, 0)).toBe(raw.groups[g][m].disclosed);
          const sum = all.reduce((n, a) => n + a.raw.groups[g][m].sum, 0);
          expect(Math.abs(sum - raw.groups[g][m].sum)).toBeLessThanOrEqual(tolerance(all.length));
          // Published figures equal the full figures they come from.
          if (m === expectedMeasure[g] && publishedCell(c, g).sum !== null) {
            expect(publishedCell(c, g).sum).toBe(raw.groups[g][m].sum);
          }
        }
      }
      for (const a of all) expect(a.hidden).toBe(a.counted_for_rule < MIN_SITES);
    }
  });
});

// ------------------------------------------------ electricity-consumption-2024

describe('electricity-consumption-2024.json', () => {
  const codes = electricity.areas.map((a) => a.la_code);

  it('covers all 33 London boroughs and every compute area', () => {
    expect(codes.filter((c) => c.startsWith('E09'))).toHaveLength(33);
    expect(codes).toEqual([...codes].sort());
    expect(new Set(codes).size).toBe(codes.length);
    for (const a of compute.areas) expect(codes, a.la_code).toContain(a.la_code);
  });

  it('names areas the same way as compute-areas.json', () => {
    const names = new Map(compute.areas.map((a) => [a.la_code, a.la_name]));
    for (const a of electricity.areas) if (names.has(a.la_code)) expect(a.la_name).toBe(names.get(a.la_code));
  });

  it('has totals that equal domestic plus non-domestic', () => {
    for (const a of electricity.areas) {
      expect(a.total_gwh).toBeGreaterThan(0);
      expect(a.domestic_gwh).toBeGreaterThanOrEqual(0);
      expect(a.non_domestic_gwh).toBeGreaterThanOrEqual(0);
      expect(Math.abs(a.domestic_gwh + a.non_domestic_gwh - a.total_gwh), a.la_code).toBeLessThanOrEqual(0.1 + 1e-9);
    }
  });

  it('records its source', () => {
    expect(electricity.source).toMatchObject({
      id: 'desnz-subnational-electricity-2024',
      retrieved: '2026-12-13',
      licence: 'Open Government Licence v3.0',
    });
    expect(electricity.source.url).toMatch(/^https:\/\/assets\.publishing\.service\.gov\.uk\/.+\.csv$/);
    expect(electricity.source.note.length).toBeGreaterThan(0);
    expect(electricity.year).toBe(2024);
    expect(electricity.unit).toBe('GWh');
  });

  it('parses quoted CSV fields and CRLF line ends', () => {
    expect(parseCsv('a,b\r\n"x, y","he said ""hi"""\r\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'he said "hi"'],
    ]);
  });

  it('refuses a table without all London boroughs', () => {
    const header =
      'Year,LA_Code,Region,LA,Domestic_consumption_GWh,Non_domestic_consumption_GWh,All_consumption_GWh';
    const csv = `${header}\n2024,E09000001,Inner London,City of London,1,2,3\n`;
    expect(() => deriveElectricity({ csvText: csv, codes: [] })).toThrow(/London boroughs/);
  });
});
