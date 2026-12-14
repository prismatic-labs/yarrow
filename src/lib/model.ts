// Route 04 growth model. Deterministic arithmetic only: no probabilities, no thresholds.
//
//   IT capacity (MW)       = installed IT load + approved share x approved capacity + proposed share x proposed capacity
//   Facility power (MW)    = IT capacity x utilisation x PUE
//   Annual electricity (GWh) = facility power x 8,760 hours / 1,000
//
// Installed uses the stated IT load of operating sites. Approved and proposed use the maximum
// capacity stated in planning or operator documents. Sites that publish no figure are left out,
// so every result is a floor for the sites that disclose, not a total.

export const HOURS_PER_YEAR = 8760;

export interface ModelBaseline {
  installedItMw: number;
  approvedMw: number;
  proposedMw: number;
  sitesWithoutFigure: number;
  sitesTotal: number;
  localConsumptionGwh: number | null;
}

export interface ModelInputs {
  approvedShare: number; // 0..1, the share of approved capacity assumed built
  proposedShare: number; // 0..1, the share of proposed capacity assumed built
  utilisation: number; // 0..1, average share of IT capacity in use
  pue: number; // >= 1, facility power divided by IT power
}

export interface ModelResult {
  itMw: number;
  addedItMw: number;
  facilityMw: number;
  annualGwh: number;
  installedAnnualGwh: number;
  addedAnnualGwh: number;
  shareOfLocalUse: number | null;
  addedShareOfLocalUse: number | null;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export function annualGwh(itMw: number, utilisation: number, pue: number): number {
  return (itMw * utilisation * pue * HOURS_PER_YEAR) / 1000;
}

export function runModel(b: ModelBaseline, i: ModelInputs): ModelResult {
  const a = clamp(i.approvedShare, 0, 1);
  const p = clamp(i.proposedShare, 0, 1);
  const u = clamp(i.utilisation, 0, 1);
  const pue = Math.max(1, i.pue);
  const addedItMw = a * b.approvedMw + p * b.proposedMw;
  const itMw = b.installedItMw + addedItMw;
  const facilityMw = itMw * u * pue;
  const annual = annualGwh(itMw, u, pue);
  const installedAnnual = annualGwh(b.installedItMw, u, pue);
  const added = annual - installedAnnual;
  const local = b.localConsumptionGwh && b.localConsumptionGwh > 0 ? b.localConsumptionGwh : null;
  return {
    itMw,
    addedItMw,
    facilityMw,
    annualGwh: annual,
    installedAnnualGwh: installedAnnual,
    addedAnnualGwh: added,
    shareOfLocalUse: local ? annual / local : null,
    addedShareOfLocalUse: local ? added / local : null,
  };
}

// Presets are named scenario definitions, not forecasts.
export const PRESETS = [
  { id: "today", label: "Operating today", approvedShare: 0, proposedShare: 0 },
  { id: "approved", label: "Plus everything approved", approvedShare: 1, proposedShare: 0 },
  { id: "everything", label: "Plus everything proposed", approvedShare: 1, proposedShare: 1 },
] as const;

// Low, central and high assumptions from the Cloud Kettle Index methodology (claim c-cki-assumptions).
export const UTILISATION = { low: 0.4, central: 0.55, high: 0.7 } as const;
export const PUE = { low: 1.2, central: 1.4, high: 1.6 } as const;
