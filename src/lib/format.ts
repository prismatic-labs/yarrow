import type { AiInvolvement, EvidenceClass } from "./types";

// Plain labels for readers; the technical names (observed, assessed, scenario) live on the method page.
export const EVIDENCE: Record<EvidenceClass, { label: string; short: string; plain: string; technical: string }> = {
  observed: { label: "Happened", short: "Happened", plain: "It happened, or was measured in a test, and is publicly documented.", technical: "Observed" },
  assessed: { label: "Expert judgement", short: "Judgement", plain: "An official or expert judgement about what is likely, or official advice.", technical: "Assessed" },
  scenario_assumption: { label: "What if", short: "What if", plain: "A planning scenario or a hypothetical step. It has not happened.", technical: "Scenario" },
};

export const BREAK_STATUS: Record<string, string> = {
  done: "Already done",
  underway: "Under way",
  planned: "In emergency plans",
  advised: "Official advice",
  tested: "Shown in tests",
};

export const REACH_LABEL: Record<string, string> = { power: "Power", water: "Water", food: "Food" };

// Whether AI played a part in one real case, in the same words the home page uses for whole routes.
export const AI_INVOLVEMENT: Record<AiInvolvement, string> = {
  none_documented: "Without AI",
  assisted: "With AI",
  largely_automated: "Done by AI",
  not_established: "Maybe with AI",
};

export const KIND_LABEL: Record<string, string> = {
  ai_change: "What AI changes",
  first_failure: "What fails first",
  system: "Which system is affected",
  physical: "What physically stops or changes",
  people: "What people experience",
};

export const COUNTRY: Record<string, string> = {
  GB: "United Kingdom",
  UA: "Ukraine",
  US: "United States",
  HK: "Hong Kong",
  GLOBAL: "Worldwide",
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function formatDate(iso: string | null | undefined, precision?: "day" | "month" | "year"): string {
  if (!iso) return "Undated";
  const [y, m, d] = iso.split("-").map(Number);
  if (!m || precision === "year") return String(y);
  if (!d || precision === "month") return `${MONTHS[m - 1]} ${y}`;
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

export function formatMw(x: number | null | undefined): string {
  if (x == null) return "not published";
  if (x >= 1000) return `${(x / 1000).toFixed(2)} GW`;
  return `${Math.round(x).toLocaleString("en-GB")} MW`;
}

export function formatGwh(x: number): string {
  if (x >= 1000) return `${(x / 1000).toFixed(1)} TWh`;
  return `${Math.round(x).toLocaleString("en-GB")} GWh`;
}

export function pct(x: number | null, digits = 0): string {
  if (x == null) return "not available";
  return `${(x * 100).toFixed(digits)}%`;
}

export function withBase(path: string): string {
  const base = (import.meta.env.BASE_URL ?? "/").replace(/\/$/, "");
  return `${base}/${path.replace(/^\//, "")}`;
}

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
export function countWord(n: number): string {
  return WORDS[n] ?? String(n);
}

// A route's status tag as a chip style: happened without AI, happened with AI, maybe, only in tests, or a what-if.
export function tagClass(tag: string): string {
  if (tag.startsWith("What if")) return "whatif";
  if (tag.startsWith("Real")) return tag.includes("maybe") ? "real maybe" : "real";
  if (tag.startsWith("Only seen")) return "test";
  if (tag.includes("maybe")) return "unknown";
  if (tag.includes("with AI") && !tag.includes("not yet")) return "ai";
  return "none";
}
