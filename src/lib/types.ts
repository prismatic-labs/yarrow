// Types mirror schema/v1. The schemas are the contract; these keep the app honest about it.
export type EvidenceClass = "observed" | "assessed" | "scenario_assumption";
export type AiInvolvement = "none_documented" | "assisted" | "largely_automated" | "not_established";
export type StepKind = "ai_change" | "first_failure" | "system" | "physical" | "people";

export interface Source {
  id: string;
  title: string;
  publisher: string;
  publisher_country?: string; // where the newsroom that wrote it is based; set for every source the daily log cites
  url: string;
  published: string | null;
  retrieved: string;
  event_date?: string;
  licence: string;
  source_type: string;
  data_period?: string;
  method_note?: string;
}

export interface Claim {
  id: string;
  statement: string;
  subject_id: string;
  predicate: string;
  object_id: string;
  evidence_class: EvidenceClass;
  source_ids: string[];
  confidence: "high" | "medium" | "low";
  published_at: string | null;
  observation_date: string | null;
  locator?: string;
  quote?: string | null;
  methodology_note: string | null;
}

export interface Incident {
  id: string;
  title: string;
  record_type: "incident" | "controlled_evaluation";
  event_date: string;
  date_precision: "day" | "month" | "year";
  country: string;
  sector_ids: string[];
  route_ids: string[];
  what_failed_first: string;
  physical_effect: string;
  public_experience: string;
  fallback: { status: string; note: string };
  ai_involvement: AiInvolvement;
  claim_ids: string[];
  source_ids: string[];
  limitations: string;
}

export interface Entity {
  id: string;
  type: "sector" | "system" | "capability" | "region" | "organisation";
  name: string;
  sector_ids: string[];
  region_ids: string[];
  geometry_ref: string | null;
  geometry_level: string;
  attributes: Record<string, unknown>;
}

export interface Edge {
  id: string;
  source_id: string;
  target_id: string;
  relation_type: string;
  direction: string;
  claim_ids: string[];
}

export interface Step {
  id: string;
  route_id: string;
  order: number;
  kind: StepKind;
  title: string;
  text: string;
  evidence_class: EvidenceClass;
  claim_ids: string[];
  system_ids: string[];
  separate_from_prev?: boolean;
  transition_note?: string;
  focus?: StepFocus;
  figure?: StepFigure;
}

export type FocusLayer = "london_scenario" | "areas" | "compute" | "dno" | "none";
export interface StepFocus {
  layer: FocusLayer;
  caption: string;
  la_codes?: string[];
  claim_ids?: string[];
}

export type Reach = "power" | "water" | "food";
export type BreakStatus = "done" | "underway" | "planned" | "advised" | "tested";
export interface ChainBreak {
  after_step: number;
  who: string;
  status: BreakStatus;
  text: string;
  claim_ids: string[];
}
export interface ClaimedText {
  text: string;
  claim_ids: string[];
}

export type MapMode = "none" | "scenario_area" | "incident_area" | "compute";

export interface Route {
  id: string;
  number: string;
  title: string;
  subtitle: string;
  question: string;
  summary: string;
  ai_contribution: {
    what_happened: string;
    ai_role: string;
    new_capability: string;
    evidence_claim_ids: string[];
    downstream: string;
  };
  incident_ids: string[];
  step_ids: string[];
  relevant_region_ids: string[];
  claim_ids: string[];
  assumptions: string[];
  manual_fallback: { text: string; claim_ids: string[] };
  uncertainties: string[];
  map: { mode: MapMode; region_ids: string[]; evidence_class: EvidenceClass | null; caption: string; claim_ids: string[] };
  model?: string;
  lede: string;
  human_fact: ClaimedText & { short: string; tag: string };
  reaches: Reach[];
  breaks: ChainBreak[];
  you_can: HouseholdAction[];
  ai_role?: AiRole;
  lead_step?: string; // the step whose figure the stage shows first
  takeaway: { question: string; answer: string; happened_claim: string; ai_claim: string };
}

// Derived compute aggregates (data/v1/derived/compute-areas.json).
export interface MwCell {
  sum: number | null;
  disclosed: number;
  suppressed?: boolean;
}
type OperatingGroup = { sites: number; it_load_mw: MwCell; max_proposed_mw?: never };
type PipelineGroup = { sites: number; max_proposed_mw: MwCell; it_load_mw?: never };
export type GroupName = "operating" | "approved" | "proposed";
export interface ComputeBlock {
  groups: { operating: OperatingGroup; approved: PipelineGroup; proposed: PipelineGroup };
  sites_by_status?: Record<string, number>;
}
export interface ComputeArea extends Partial<ComputeBlock> {
  la_code: string;
  la_name: string;
  corridor: string;
  suppressed: boolean;
}
export interface ComputeCorridor extends ComputeBlock {
  corridor: string;
}
export interface ComputeAreas {
  source: Record<string, unknown>;
  rule: { min_sites_for_area_figures: number; note: string };
  measures: { operating: "it_load_mw"; approved: "max_proposed_mw"; proposed: "max_proposed_mw" };
  areas: ComputeArea[];
  corridors: ComputeCorridor[];
  ring_total: ComputeBlock;
}

export interface ElectricityArea {
  la_code: string;
  la_name: string;
  total_gwh: number;
  domestic_gwh: number;
  non_domestic_gwh: number;
}

export interface HeadlineWatch {
  days: number;
  from: string;
  checked: string;
  happened: boolean;
  text: string;
}

export interface HeadlineCheck {
  id: string;
  date: string;
  watch?: HeadlineWatch;
  headline: string;
  teaser: ClaimedText;
  answer: ClaimedText;
  said: ClaimedText;
  officials: ClaimedText;
  happened: ClaimedText;
  stopped: ClaimedText;
  route_ids: string[];
}

// One day's check of the 60-day warning. The newest entry is the clock's answer.
export interface LogItem {
  reach: "power" | "water" | "food";
  title: string;
  what: string;
  ai: string;
  counts: string;
  source_ids: string[];
  org_ids?: string[];
}
export interface LogEntry {
  date: string;
  checked: string;
  happened: boolean;
  summary: string;
  items: LogItem[];
  also?: { text: string; source_ids: string[]; org_ids?: string[] }[];
}
// An organisation the log reports on, placed on the log map by country.
export interface LogOrganisation {
  id: string;
  name: string;
  country: string; // ISO 3166-1 alpha-2, as in data/geo/world.geojson
  reach: "power" | "water" | "food";
  attack: boolean; // an attack, break-in or suspected intrusion was reported
  ai_said: boolean; // the organisation or a government agency said attackers used AI
}

// A household action, with optional links to the official page that explains how.
export interface HouseholdAction extends ClaimedText {
  actions?: { label: string; source_id: string }[];
}

export type AiRoleKind = "advises" | "acts" | "runs";
export interface AiRole {
  kind: AiRoleKind;
  label: string;
  ask: string;
  evidence: ClaimedText;
}

// Starting from what people would notice: what it has looked like, what is imagined, and what you can do.
export interface Impact {
  reach: Reach;
  title: string;
  happened: ClaimedText;
  what_if?: ClaimedText;
  incident_ids: string[];
  you_can: HouseholdAction[];
}

// What the stage shows for a step: a pictogram count, a local map, or a network map.
export type FigureIcon = "plane" | "house" | "person" | "monitor" | "bot" | "banknote" | "plug" | "alert" | "smartphone" | "hospital" | "cloud";
export type Qualifier = "about" | "more than" | "at least";
export interface FigureRow {
  value: number;
  qualifier?: Qualifier;
  label: string;
  icon?: FigureIcon; // when rows count different things
  unit_label?: string;
  tone?: "muted";
  part?: { value: number; qualifier?: Qualifier; label: string };
}
export interface StepFigure {
  kind: "count" | "place" | "network" | "depends" | "bars";
  heading?: string;
  claim_ids: string[];
  caption?: string;
  icon?: FigureIcon;
  unit?: number;
  unit_label?: string;
  rows?: FigureRow[];
  places?: { code: string; incident_id?: string; label: string }[];
  layer?: "uk-airports";
  items?: { icon: FigureIcon; label: string }[];
}
