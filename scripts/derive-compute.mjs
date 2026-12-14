#!/usr/bin/env node
// Derives two files for Yarrow from local inputs.
//
// 1. data/v1/derived/compute-areas.json: aggregates of Prismatic's London
//    Compute Ring dataset by ONS local authority district and by corridor.
//    Site counts are shown by status; megawatts are summed in three groups and
//    protected by a cell rule plus complementary suppression, so no published
//    figure, and no figure derivable by subtraction, rests on one or two
//    sites. No site-level field is carried over.
// 2. data/v1/derived/electricity-consumption-2024.json: DESNZ subnational
//    electricity consumption for calendar 2024, read from the cached stacked
//    local authority CSV in data/raw/.
//
// Usage:
//   node scripts/derive-compute.mjs [path/to/london-compute-ring] [--lad <geojson>] [--download]
//
// The repo path defaults to ../london-compute-ring next to this repo. The LAD
// boundaries default to data/raw/lad-bgc.geojson. Only --download touches the
// network: it fetches the DESNZ CSV into data/raw/ and records it in
// data/raw/MANIFEST.json. Output is deterministic: sorted keys, sorted arrays,
// no timestamps beyond the fixed source metadata below.

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RAW_DIR = join(ROOT, 'data', 'raw');
const MANIFEST_PATH = join(RAW_DIR, 'MANIFEST.json');
const OUT_DIR = join(ROOT, 'data', 'v1', 'derived');

export const STATUSES = ['operating', 'approved', 'in_planning', 'proposed', 'decommissioned'];
// Megawatts are only ever summed within these groups. Decommissioned sites
// belong to no group: they are counted, never summed.
export const MW_GROUPS = {
  operating: ['operating'],
  approved: ['approved'],
  proposed: ['in_planning', 'proposed'],
};
export const GROUPS = Object.keys(MW_GROUPS);
export const GROUP_MEASURE = {
  operating: 'it_load_mw',
  approved: 'max_proposed_mw',
  proposed: 'max_proposed_mw',
};
export const MEASURES = ['it_load_mw', 'max_proposed_mw'];
export const BASES = ['estimated', 'measured', 'planning_doc', 'stated'];
export const NOT_DISCLOSED = 'not_disclosed';
// One threshold serves three rules: an area needs this many countable sites
// to appear; a megawatt cell needs this many sites, and this many disclosing
// sites, to be shown; no residual derivable by subtraction may hold more than
// zero and fewer than this many sites.
export const MIN_SITES = 3;
export const EXEMPT_FROM_COUNT = 'decommissioned';
// Planning authorities that are not local authorities. Their sites are placed
// by point in polygon; every other authority is matched to its LAD by name.
export const NON_LA_AUTHORITY = /\bDevelopment Corporation$/i;
const DECIMALS = 1;
// Sums are kept as integer micro-megawatts, so they are exact and do not
// depend on the order sites are added in.
const MICRO = 1e6;

const COMPUTE_SOURCE = {
  id: 'prismatic-ldn-compute-2026-12',
  repo: 'prismatic-labs/ldn-compute',
  sitesFile: join('data', 'sites.geojson'),
  consumptionFile: join('data', 'local_consumption.json'),
};

const LAD = {
  file: 'lad-bgc.geojson',
  sourceId: 'ons-lad-2024-bgc',
  codeKey: 'LAD24CD',
  nameKey: 'LAD24NM',
};

const DESNZ = {
  id: 'desnz-subnational-electricity-2024',
  page: 'https://www.gov.uk/government/statistical-data-sets/stacked-electricity-consumption-statistics-data',
  url: 'https://assets.publishing.service.gov.uk/media/694295bd9273c48f554cf4ef/elec_LA_stacked_2005-2024.csv',
  file: 'desnz/elec_LA_stacked_2005-2024.csv',
  publisher: 'Department for Energy Security and Net Zero (DESNZ)',
  retrieved: '2026-12-13',
  licence: 'Open Government Licence v3.0',
  year: '2024',
  columns: {
    year: 'Year',
    code: 'LA_Code',
    name: 'LA',
    total: 'All_consumption_GWh',
    domestic: 'Domestic_consumption_GWh',
    nonDomestic: 'Non_domestic_consumption_GWh',
  },
};

// Every London borough code (and the City of London) starts with E09.
export const LONDON_CODE_PREFIX = 'E09';
export const LONDON_BOROUGH_COUNT = 33;

export const COMPUTE_RULE_NOTE =
  'Each site is counted in the local authority district named as its planning authority. Where ' +
  'the planning authority is a development corporation, the site is counted in the district that ' +
  `contains its mapped point. An area is shown only when it has at least ${MIN_SITES} sites that ` +
  'are not decommissioned. Other areas are listed by name only, and their sites still count in ' +
  'their corridor and in the ring total. Site counts are shown by status. Megawatts are summed in ' +
  'three groups: operating, approved, and proposed (which includes applications still in ' +
  'planning). Operating uses IT load. Approved and proposed use maximum proposed capacity. ' +
  'Counts by measurement basis are shown for the whole ring only. Decommissioned sites are ' +
  'counted but never summed. A megawatt total is shown only ' +
  `when its group has at least ${MIN_SITES} sites and at least ${MIN_SITES} of them disclose a ` +
  'figure. If subtracting the shown totals from a larger total would give a figure for one or two ' +
  'sites, more totals are hidden until no such figure can be worked out. Campus records that ' +
  'repeat their individually listed halls are left out.';

export const ELECTRICITY_NOTE =
  'Metered electricity consumption for calendar year 2024, from the DESNZ local authority stacked ' +
  'table (2005 to 2024 edition). Total is domestic plus non-domestic. Each figure is rounded to ' +
  '0.1 GWh on its own, so a total can differ from the sum of its parts by 0.1.';

// ---------------------------------------------------------------- helpers

export function round(x, dp = DECIMALS) {
  const f = 10 ** dp;
  const r = Math.round((x + Math.sign(x) * Number.EPSILON) * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

export function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, sortKeys(value[k])]),
    );
  }
  return value;
}

export function stableJson(value) {
  return `${JSON.stringify(sortKeys(value), null, 2)}\n`;
}

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function byString(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function groupOf(status) {
  return GROUPS.find((g) => MW_GROUPS[g].includes(status)) ?? null;
}

// True for 1 and 2: a count that would let a figure point at one or two sites.
export function isSmall(n) {
  return n > 0 && n < MIN_SITES;
}

function toMicro(value) {
  return Math.round(value * MICRO);
}

// Rounds a non-negative micro-megawatt sum to DECIMALS places, half up.
function microToRounded(micro) {
  const step = MICRO / 10 ** DECIMALS;
  return Math.round(micro / step) / 10 ** DECIMALS;
}

// ------------------------------------------------------- point in polygon

// Ray casting on one ring of [lng, lat] positions. Treats the plane as flat,
// which is fine at local authority scale.
export function pointInRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function pointInPolygon(pt, rings) {
  if (!pointInRing(pt, rings[0])) return false;
  for (let k = 1; k < rings.length; k++) if (pointInRing(pt, rings[k])) return false;
  return true;
}

export function pointInGeometry(pt, geometry) {
  if (geometry.type === 'Polygon') return pointInPolygon(pt, geometry.coordinates);
  if (geometry.type === 'MultiPolygon') return geometry.coordinates.some((p) => pointInPolygon(pt, p));
  throw new Error(`Unsupported boundary geometry: ${geometry.type}`);
}

// Returns {code, name} of the single district containing pt, or null when the
// point is outside every district or inside more than one.
export function findLad(pt, lads) {
  const hits = lads.filter((f) => pointInGeometry(pt, f.geometry));
  if (hits.length !== 1) return null;
  return { code: hits[0].properties[LAD.codeKey], name: hits[0].properties[LAD.nameKey] };
}

// Planning authority names in the source are council names; LAD names are
// place names. Strip the council wording so the two can be compared.
export function normaliseAuthority(name) {
  return name
    .replace(/^(London Borough of|Royal Borough of|City of)\s+/i, '')
    .replace(/\s+((Borough|District|City|County)\s+)?Council$/i, '')
    .trim()
    .toLowerCase();
}

function stripCouncil(name) {
  return name
    .replace(/\s+((Borough|District|City|County)\s+)?Council$/i, '')
    .trim()
    .toLowerCase();
}

export function ladNameIndex(lads) {
  const index = new Map();
  for (const f of lads) {
    const key = f.properties[LAD.nameKey].toLowerCase();
    if (index.has(key)) throw new Error(`Two districts are named ${f.properties[LAD.nameKey]}`);
    index.set(key, { code: f.properties[LAD.codeKey], name: f.properties[LAD.nameKey] });
  }
  return index;
}

// The district a planning authority stands for, or null when the authority
// is not a local authority. An unknown local authority stops the build rather
// than falling back to the point.
export function authorityLad(authority, index) {
  if (NON_LA_AUTHORITY.test(authority)) return null;
  for (const key of new Set([normaliseAuthority(authority), stripCouncil(authority)])) {
    if (index.has(key)) return index.get(key);
  }
  throw new Error(`Planning authority "${authority}" matches no district by name`);
}

// ------------------------------------------------------------- aggregates

function readQuantity(q, field, id) {
  if (q === null || q === undefined) return null;
  if (typeof q.value !== 'number' || !Number.isFinite(q.value)) {
    throw new Error(`Site ${id}: ${field} has no numeric value`);
  }
  if (q.unit !== 'MW') throw new Error(`Site ${id}: ${field} unit is ${q.unit}, expected MW`);
  if (!BASES.includes(q.basis)) throw new Error(`Site ${id}: ${field} basis ${q.basis} is not known`);
  return { value: q.value, basis: q.basis };
}

// A node is the ring, a corridor or an area. Each holds counts by status,
// basis counts, and per group and measure a cell with its running sum and
// whether it is published.
function newNode(code, name) {
  return {
    code,
    name,
    hidden: false,
    children: [],
    sitesByStatus: Object.fromEntries(STATUSES.map((s) => [s, 0])),
    basis: Object.fromEntries(MEASURES.map((m) => [m, Object.fromEntries([...BASES, NOT_DISCLOSED].map((b) => [b, 0]))])),
    groups: Object.fromEntries(
      GROUPS.map((g) => [
        g,
        {
          sites: 0,
          ...Object.fromEntries(MEASURES.map((m) => [m, { disclosed: 0, micro: 0, published: false, reason: null }])),
        },
      ]),
    ),
  };
}

function addSite(node, site) {
  node.sitesByStatus[site.status] += 1;
  const g = groupOf(site.status);
  if (g) node.groups[g].sites += 1;
  for (const m of MEASURES) {
    const q = site[m];
    node.basis[m][q ? q.basis : NOT_DISCLOSED] += 1;
    if (g && q) {
      node.groups[g][m].disclosed += 1;
      node.groups[g][m].micro += toMicro(q.value);
    }
  }
}

export function countForRule(sitesByStatus) {
  return STATUSES.filter((s) => s !== EXEMPT_FROM_COUNT).reduce((n, s) => n + sitesByStatus[s], 0);
}

function passesCellRule(node, g, m) {
  return node.groups[g].sites >= MIN_SITES && node.groups[g][m].disclosed >= MIN_SITES;
}

// Published cells directly below node, looking through unpublished ones.
function maximalPublished(node, g, m) {
  return node.children.flatMap((c) => (c.groups[g][m].published ? [c] : maximalPublished(c, g, m)));
}

// What subtraction reveals under node: its cell minus the published cells
// directly below it. With nested areas, corridors and ring, these residuals
// are the finest sums anyone can derive from the published figures.
function residualOf(node, g, m) {
  const below = maximalPublished(node, g, m);
  return {
    below,
    sites: node.groups[g].sites - below.reduce((n, d) => n + d.groups[g].sites, 0),
    disclosed: node.groups[g][m].disclosed - below.reduce((n, d) => n + d.groups[g][m].disclosed, 0),
  };
}

function residualIsSafe(r) {
  return !isSmall(r.sites) && !isSmall(r.disclosed);
}

// Bottom up: corridors first, then the ring. While a published cell leaves a
// residual of one or two sites, hide the smallest published cell below it
// (fewest sites, then smallest sum, then code). A cell whose own residual is
// empty is passed over when another candidate would actually close the gap,
// since hiding it changes nothing but the detail shown.
function complementarySuppression(ring, g, m) {
  const order = [...ring.children, ring];
  for (let changed = true; changed; ) {
    changed = false;
    for (const node of order) {
      if (!node.groups[g][m].published) continue;
      for (let r = residualOf(node, g, m); !residualIsSafe(r); r = residualOf(node, g, m)) {
        const ranked = r.below
          .map((d) => ({ d, own: residualOf(d, g, m) }))
          .sort(
            (a, b) =>
              a.d.groups[g].sites - b.d.groups[g].sites ||
              a.d.groups[g][m].micro - b.d.groups[g][m].micro ||
              byString(a.d.code, b.d.code),
          );
        const useful = ranked.filter((x) => x.own.sites > 0 || x.own.disclosed > 0);
        const victim = (useful.length ? useful : ranked)[0].d;
        victim.groups[g][m].published = false;
        victim.groups[g][m].reason = 'complementary';
        changed = true;
      }
    }
  }
}

function publicNode(node) {
  return {
    sites_by_status: { ...node.sitesByStatus },
    groups: Object.fromEntries(
      GROUPS.map((g) => {
        const m = GROUP_MEASURE[g];
        const cell = node.groups[g][m];
        return [g, {
          sites: node.groups[g].sites,
          [m]: cell.published
            ? { disclosed: cell.disclosed, sum: microToRounded(cell.micro) }
            : { disclosed: cell.disclosed, sum: null, suppressed: true },
        }];
      }),
    ),
  };
}

// Full figures for local checks and tests. Never written to data/.
function rawNode(node) {
  return {
    sites_by_status: { ...node.sitesByStatus },
    groups: Object.fromEntries(
      GROUPS.map((g) => [
        g,
        {
          sites: node.groups[g].sites,
          ...Object.fromEntries(
            MEASURES.map((m) => {
              const c = node.groups[g][m];
              return [m, { disclosed: c.disclosed, sum: microToRounded(c.micro), published: c.published, reason: c.reason }];
            }),
          ),
        },
      ]),
    ),
    basis_counts: structuredClone(node.basis),
  };
}

// Pure core. features: GeoJSON site features. lads: LAD boundary features.
// commit: the source repo commit to record. Returns the public output and a
// diagnostics object that is printed locally and never written to data/.
export function deriveCompute({ features, lads, commit }) {
  const index = ladNameIndex(lads);
  const itemised = [];
  let aggregates = 0;
  for (const f of features) {
    const p = f.properties;
    if (p.role === 'aggregate') {
      aggregates += 1;
      continue;
    }
    if (!STATUSES.includes(p.status)) throw new Error(`Site ${p.id}: status ${p.status} is not handled`);
    if (f.geometry?.type !== 'Point') throw new Error(`Site ${p.id}: geometry is not a Point`);
    const power = p.power ?? {};
    itemised.push({
      id: p.id,
      status: p.status,
      corridor: p.corridor,
      authority: p.local_authority,
      lastReviewed: p.last_reviewed,
      point: f.geometry.coordinates,
      it_load_mw: readQuantity(power.it_load_mw, 'it_load_mw', p.id),
      max_proposed_mw: readQuantity(power.max_proposed_mw, 'max_proposed_mw', p.id),
    });
  }
  // A fixed order keeps attribution_checks and diagnostics stable.
  itemised.sort((a, b) => byString(a.id, b.id));

  const areaMap = new Map();
  const attributionChecks = [];
  const attributionMethods = { name: 0, point: 0 };
  for (const site of itemised) {
    const atPoint = findLad(site.point, lads);
    const named = authorityLad(site.authority, index);
    let la = named;
    if (named) {
      attributionMethods.name += 1;
      if (!atPoint || atPoint.code !== named.code) {
        attributionChecks.push({ attributed_la_code: named.code, point_la_code: atPoint ? atPoint.code : null });
      }
    } else {
      if (!atPoint) throw new Error(`Site ${site.id}: point falls in no single district`);
      attributionMethods.point += 1;
      la = atPoint;
    }
    if (!areaMap.has(la.code)) areaMap.set(la.code, { node: newNode(la.code, la.name), sites: [], corridorCounts: {} });
    const area = areaMap.get(la.code);
    area.sites.push(site);
    area.corridorCounts[site.corridor] = (area.corridorCounts[site.corridor] ?? 0) + 1;
    addSite(area.node, site);
  }
  attributionChecks.sort(
    (a, b) => byString(a.attributed_la_code, b.attributed_la_code) || byString(a.point_la_code ?? '', b.point_la_code ?? ''),
  );

  // Build the tree: ring, corridors, areas.
  const ring = newNode('ring', 'ring');
  const corridorMap = new Map();
  const areaInfo = [];
  for (const area of [...areaMap.values()].sort((a, b) => byString(a.node.code, b.node.code))) {
    // Most sites wins; a tie goes to the corridor name that sorts first.
    const tags = Object.entries(area.corridorCounts).sort((a, b) => b[1] - a[1] || byString(a[0], b[0]));
    const corridor = tags[0][0];
    area.node.hidden = countForRule(area.node.sitesByStatus) < MIN_SITES;
    if (!corridorMap.has(corridor)) corridorMap.set(corridor, newNode(corridor, corridor));
    const cor = corridorMap.get(corridor);
    cor.children.push(area.node);
    for (const site of area.sites) {
      addSite(cor, site);
      addSite(ring, site);
    }
    areaInfo.push({ node: area.node, corridor, tags });
  }
  ring.children = [...corridorMap.values()].sort((a, b) => byString(a.code, b.code));

  // Apply both disclosure rules to the one measure published for each group.
  const all = [ring, ...ring.children, ...areaInfo.map((a) => a.node)];
  for (const g of GROUPS) {
    const m = GROUP_MEASURE[g];
    for (const node of all) {
      const cell = node.groups[g][m];
      cell.published = !node.hidden && passesCellRule(node, g, m);
      cell.reason = node.hidden ? 'area' : cell.published ? null : 'cell';
    }
    complementarySuppression(ring, g, m);
  }

  const areas = areaInfo.map(({ node, corridor, tags }) => {
    if (node.hidden) return { la_code: node.code, la_name: node.name, corridor, suppressed: true };
    const out = { la_code: node.code, la_name: node.name, corridor, suppressed: false, ...publicNode(node) };
    if (tags.length > 1) {
      const names = tags.map(([c]) => c).sort(byString).join(', ');
      out.corridor_note =
        `Sites in this area carry more than one corridor tag in the source (${names}). ` +
        `The area and all its sites are counted in ${corridor}, which holds most of them.`;
    }
    return out;
  });

  const reviewed = itemised.map((s) => s.lastReviewed).sort(byString);
  const output = {
    source: {
      id: COMPUTE_SOURCE.id,
      repo: COMPUTE_SOURCE.repo,
      commit,
      la_boundaries: LAD.sourceId,
      sites_total: features.length,
      sites_itemised: itemised.length,
      excluded_aggregates: aggregates,
      last_reviewed_range: [reviewed[0], reviewed[reviewed.length - 1]],
    },
    rule: { min_sites_for_area_figures: MIN_SITES, min_sites_for_mw_cells: MIN_SITES, note: COMPUTE_RULE_NOTE },
    statuses: STATUSES,
    mw_groups: MW_GROUPS,
    measures: GROUP_MEASURE,
    areas,
    corridors: ring.children.map((c) => ({ corridor: c.code, ...publicNode(c) })),
    ring_total: { ...publicNode(ring), basis_counts: structuredClone(ring.basis) },
    attribution_checks: attributionChecks,
  };

  return {
    output,
    diagnostics: {
      areas: areaInfo.map(({ node, corridor, tags }) => ({
        la_code: node.code,
        la_name: node.name,
        corridor,
        corridor_tags: Object.fromEntries(tags),
        hidden: node.hidden,
        counted_for_rule: countForRule(node.sitesByStatus),
        raw: rawNode(node),
      })),
      corridors: ring.children.map((c) => ({ corridor: c.code, raw: rawNode(c) })),
      ring: rawNode(ring),
      attributionMethods,
    },
  };
}

// ------------------------------------------------------------ electricity

// RFC 4180 style parser: quoted fields, doubled quotes, CRLF or LF, BOM.
export function parseCsv(text) {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n') {
      row.push(field.endsWith('\r') ? field.slice(0, -1) : field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field.length || row.length) {
    row.push(field.endsWith('\r') ? field.slice(0, -1) : field);
    rows.push(row);
  }
  return rows;
}

function toNumber(raw, what) {
  const n = Number(raw.trim());
  if (raw.trim() === '' || !Number.isFinite(n)) throw new Error(`DESNZ ${what} is not a number`);
  return n;
}

// csvText: the DESNZ LA stacked CSV. codes: LA codes to keep besides every
// London borough. names: optional map from LA code to the LAD name used in
// compute-areas.json, so both files name an area the same way.
export function deriveElectricity({ csvText, codes, names = {} }) {
  const [header, ...rows] = parseCsv(csvText);
  const col = {};
  for (const [key, label] of Object.entries(DESNZ.columns)) {
    col[key] = header.indexOf(label);
    if (col[key] < 0) throw new Error(`DESNZ CSV has no ${label} column`);
  }
  const byCode = new Map();
  for (const r of rows) {
    if (r.length !== header.length) throw new Error(`DESNZ CSV row has ${r.length} fields, expected ${header.length}`);
    if (r[col.year].trim() !== DESNZ.year) continue;
    const code = r[col.code].trim();
    if (byCode.has(code)) throw new Error(`DESNZ CSV has two ${DESNZ.year} rows for ${code}`);
    byCode.set(code, r);
  }
  const london = [...byCode.keys()].filter((c) => c.startsWith(LONDON_CODE_PREFIX));
  if (london.length !== LONDON_BOROUGH_COUNT) {
    throw new Error(`DESNZ ${DESNZ.year} has ${london.length} London boroughs, expected ${LONDON_BOROUGH_COUNT}`);
  }
  const wanted = [...new Set([...codes, ...london])].sort(byString);
  const nameDiffs = [];
  const areas = wanted.map((code) => {
    const r = byCode.get(code);
    if (!r) throw new Error(`DESNZ ${DESNZ.year} has no row for ${code}`);
    const total = toNumber(r[col.total], `${code} total`);
    const domestic = toNumber(r[col.domestic], `${code} domestic`);
    const nonDomestic = toNumber(r[col.nonDomestic], `${code} non-domestic`);
    if (Math.abs(domestic + nonDomestic - total) > 0.001) {
      throw new Error(`DESNZ ${code}: domestic plus non-domestic does not match the total`);
    }
    const desnzName = r[col.name].trim();
    const name = names[code] ?? desnzName;
    if (name !== desnzName) nameDiffs.push({ code, lad: name, desnz: desnzName });
    return {
      la_code: code,
      la_name: name,
      total_gwh: round(total),
      domestic_gwh: round(domestic),
      non_domestic_gwh: round(nonDomestic),
    };
  });
  return {
    output: {
      source: {
        id: DESNZ.id,
        publisher: DESNZ.publisher,
        url: DESNZ.url,
        page: DESNZ.page,
        retrieved: DESNZ.retrieved,
        licence: DESNZ.licence,
        note: ELECTRICITY_NOTE,
      },
      year: Number(DESNZ.year),
      unit: 'GWh',
      areas,
    },
    diagnostics: { rowsForYear: byCode.size, nameDiffs },
  };
}

// Compares derived electricity figures with the London Compute Ring's own
// copy (local_consumption.json). Diagnostic only.
export function crossCheckConsumption(areas, local) {
  const byCode = new Map(areas.map((a) => [a.la_code, a]));
  return (local.authorities ?? []).map((a) => {
    const mine = byCode.get(a.code);
    if (!mine) return { code: a.code, name: a.name, missing: true };
    return {
      code: a.code,
      name: a.name,
      total_diff: round(mine.total_gwh - a.total_gwh),
      domestic_diff: round(mine.domestic_gwh - a.domestic_gwh),
    };
  });
}

// ---------------------------------------------------------- manifest, I/O

function readManifest() {
  if (!existsSync(MANIFEST_PATH)) return { files: [] };
  return JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
}

// Read, merge and write straight back, since other scripts add entries too.
function recordInManifest(entry) {
  const manifest = readManifest();
  const files = (manifest.files ?? []).filter((f) => f.file !== entry.file);
  files.push(entry);
  manifest.files = files;
  writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
}

// Fails when a cached raw file no longer matches the hash in the manifest, so
// a silent change of input cannot change the output.
function readRaw(relPath) {
  const path = join(RAW_DIR, relPath);
  const buf = readFileSync(path);
  const entry = readManifest().files?.find((f) => f.file === relPath);
  if (!entry) {
    console.warn(`warning: data/raw/${relPath} is not listed in data/raw/MANIFEST.json`);
  } else if (entry.sha256 && entry.sha256 !== sha256(buf)) {
    throw new Error(`data/raw/${relPath} does not match its sha256 in data/raw/MANIFEST.json`);
  }
  return buf;
}

async function downloadDesnz() {
  const res = await fetch(DESNZ.url);
  if (!res.ok) throw new Error(`DESNZ download failed: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const path = join(RAW_DIR, DESNZ.file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, buf);
  recordInManifest({
    file: DESNZ.file,
    source_url: DESNZ.url,
    publisher: `${DESNZ.publisher}, dataset page ${DESNZ.page}`,
    licence: DESNZ.licence,
    retrieved: DESNZ.retrieved,
    sha256: sha256(buf),
    notes:
      'Subnational electricity consumption, local authority stacked table, 2005 to 2024 ' +
      '(published 2025-12-18; served with Last-Modified 2025-12-17). One row per LA per year, ' +
      `${buf.length} bytes. Yarrow keeps the ${DESNZ.year} rows for its areas and all London boroughs.`,
  });
  console.log(`downloaded ${DESNZ.file} (${buf.length} bytes)`);
}

function sourceCommit(repo) {
  const commit = execFileSync('git', ['-C', repo, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  const dirty = execFileSync('git', ['-C', repo, 'status', '--porcelain', '--', COMPUTE_SOURCE.sitesFile], {
    encoding: 'utf8',
  }).trim();
  if (dirty) {
    console.warn(`warning: ${COMPUTE_SOURCE.sitesFile} has uncommitted changes; recording ${commit}-dirty`);
    return `${commit}-dirty`;
  }
  return commit;
}

function parseArgs(argv) {
  const args = { repo: resolve(ROOT, '..', 'london-compute-ring'), lad: null, download: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--download') args.download = true;
    else if (argv[i] === '--lad') args.lad = resolve(argv[++i]);
    else if (argv[i].startsWith('--')) throw new Error(`Unknown option ${argv[i]}`);
    else args.repo = resolve(argv[i]);
  }
  return args;
}

function cellText(raw, g) {
  const grp = raw.groups[g];
  if (grp.sites === 0) return '';
  const measure = GROUP_MEASURE[g];
  const cell = grp[measure];
  const value = cell.published ? cell.sum : `[${cell.reason}]`;
  return `${g} n=${grp.sites} ${measure} ${value}(${cell.disclosed})`;
}

function printSummary(compute, electricity, crossCheck) {
  const { output, diagnostics } = compute;
  console.log(
    `sites: ${output.source.sites_total} total, ${output.source.sites_itemised} itemised, ` +
      `${output.source.excluded_aggregates} campus aggregates left out; commit ${output.source.commit}; ` +
      `placed by planning authority ${diagnostics.attributionMethods.name}, by point ${diagnostics.attributionMethods.point}`,
  );
  console.log('\nareas (rule = itemised sites that are not decommissioned; [reason] marks a hidden sum)');
  for (const a of diagnostics.areas) {
    const cells = GROUPS.map((g) => cellText(a.raw, g)).filter(Boolean).join('; ');
    console.log(
      `  ${a.la_code} ${a.la_name.padEnd(22)} ${a.corridor.padEnd(6)} ${a.hidden ? 'HIDDEN ' : 'shown  '}rule=${a.counted_for_rule} ${cells}`,
    );
  }
  console.log('\ncorridors');
  for (const c of diagnostics.corridors) {
    console.log(`  ${c.corridor.padEnd(6)} ${GROUPS.map((g) => cellText(c.raw, g)).filter(Boolean).join('; ')}`);
  }
  console.log(`  ring   ${GROUPS.map((g) => cellText(diagnostics.ring, g)).filter(Boolean).join('; ')}`);
  console.log('\ncorridor splits');
  for (const a of diagnostics.areas) {
    if (Object.keys(a.corridor_tags).length > 1) console.log(`  ${a.la_code} ${a.la_name}: ${JSON.stringify(a.corridor_tags)} -> ${a.corridor}`);
  }
  console.log('\nattribution checks (planning authority district vs point district)');
  for (const c of output.attribution_checks) console.log(`  ${c.attributed_la_code} -> ${c.point_la_code}`);
  console.log(`\nelectricity: ${electricity.output.areas.length} areas from ${electricity.diagnostics.rowsForYear} rows for ${DESNZ.year}`);
  for (const d of electricity.diagnostics.nameDiffs) console.log(`  name differs: ${d.code} LAD "${d.lad}" vs DESNZ "${d.desnz}"`);
  console.log('cross-check against local_consumption.json (this file minus that file, GWh)');
  for (const c of crossCheck) {
    console.log(c.missing ? `  ${c.code} ${c.name}: missing here` : `  ${c.code} ${c.name.padEnd(22)} total ${c.total_diff} domestic ${c.domestic_diff}`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.download) await downloadDesnz();

  const features = JSON.parse(readFileSync(join(args.repo, COMPUTE_SOURCE.sitesFile), 'utf8')).features;
  const lads = JSON.parse(
    args.lad ? readFileSync(args.lad, 'utf8') : readRaw(LAD.file).toString('utf8'),
  ).features;
  const compute = deriveCompute({ features, lads, commit: sourceCommit(args.repo) });

  if (!existsSync(join(RAW_DIR, DESNZ.file))) {
    throw new Error(`data/raw/${DESNZ.file} is missing. Run: npm run derive:compute -- --download`);
  }
  const names = Object.fromEntries(lads.map((f) => [f.properties[LAD.codeKey], f.properties[LAD.nameKey]]));
  const electricity = deriveElectricity({
    csvText: readRaw(DESNZ.file).toString('utf8'),
    codes: compute.output.areas.map((a) => a.la_code),
    names,
  });

  const local = JSON.parse(readFileSync(join(args.repo, COMPUTE_SOURCE.consumptionFile), 'utf8'));
  const crossCheck = crossCheckConsumption(electricity.output.areas, local);

  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(join(OUT_DIR, 'compute-areas.json'), stableJson(compute.output));
  writeFileSync(join(OUT_DIR, 'electricity-consumption-2024.json'), stableJson(electricity.output));
  printSummary(compute, electricity, crossCheck);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
