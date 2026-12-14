// Deterministic logic and illustrative data for Route 07's depot decision exercise.
// Everything here is an illustrative scenario: no named retailer, no location, no measured shortage rate.

export type DemandCondition = "steady" | "drops";
export type ReserveCondition = "limited" | "buffer";
export type DeliveryCondition = "monday" | "sunday_extra";

export interface DepotConditions {
  demand: DemandCondition;
  reserve: ReserveCondition;
  delivery: DeliveryCondition;
}

// Any whole number of cases: the main exercise offers 180 and 240, and "make your own call first" lets the reader choose.
export type OrderChoice = number;

// The range a reader can enter for their own order.
export const OWN_ORDER = { min: 100, max: 400, step: 10 } as const;

export type OutcomeTone = "shortage" | "strained" | "buffer_absorbs" | "surplus" | "forecast_matched" | "stocked";

export interface ShopOrderRecord {
  id: string;
  shop: string;
  recentAverage: number;
  lastWeekend: number;
  note: string;
  callReply: string;
}

export interface DepotOutcome {
  tone: OutcomeTone;
  headline: string;
  summary: string;
  demandCases: number;
  orderCases: OrderChoice;
  reserveCases: number;
  availableCases: number;
  shortfallCases: number;
  surplusCases: number;
  callCaveat: string;
}

export const FORECAST = {
  recommendedCases: 180 as OrderChoice,
  typicalCases: 240 as OrderChoice,
  deltaCases: -60,
  headline: "Recommend ordering 180 cases of milk for Saturday and Sunday (60 fewer than usual).",
  explanation:
    "Category chilled sales softened across non-dairy lines over the past fortnight, and last month's comparable weekend ran quiet. Cutting milk avoids Sunday spoilage.",
  metadata: [
    { label: "Model run", value: "Tuesday 14:00 (category blend)" },
    { label: "Store notes", value: "Not included in forecast" },
    { label: "Sign-off cut-off", value: "Friday 16:00" },
  ],
};

export const SHOP_ORDERS: ShopOrderRecord[] = [
  {
    id: "shop-a",
    shop: "Shop A",
    recentAverage: 95,
    lastWeekend: 96,
    note: "Chillers ran low on Sunday afternoon last week; expecting normal weekend trade.",
    callReply: "Manager confirms last Sunday cleared out by 16:00 and expects the same footfall.",
  },
  {
    id: "shop-b",
    shop: "Shop B",
    recentAverage: 80,
    lastWeekend: 82,
    note: "Local weekend event nearby on Saturday morning; no dip expected.",
    callReply: "Manager expects busier Saturday morning trade and asks not to trim milk.",
  },
  {
    id: "shop-c",
    shop: "Shop C",
    recentAverage: 65,
    lastWeekend: 64,
    note: "Steady weekend milk sales for the past four weeks.",
    callReply: "Manager reports normal weekday run-rate and no sign of a quiet weekend.",
  },
];

export const RECENT_ORDERS_TOTAL = SHOP_ORDERS.reduce((sum, s) => sum + s.recentAverage, 0);

export const DEFAULT_CONDITIONS: DepotConditions = {
  demand: "steady",
  reserve: "limited",
  delivery: "monday",
};

export function evaluateDepotOutcome(
  orderCases: OrderChoice,
  calledShops: boolean,
  conditions: DepotConditions,
): DepotOutcome {
  const demandCases = conditions.demand === "steady" ? 240 : 180;
  const reserveCases = conditions.reserve === "buffer" ? 60 : 10;
  const availableCases = orderCases + reserveCases;
  const shortfallCases = Math.max(0, demandCases - availableCases);
  const surplusCases = Math.max(0, orderCases - demandCases);
  const callCaveat =
    "A call gives the manager another piece of evidence. It does not guarantee a full shelf: supplier fulfilment, delivery delays or unexpected demand still sit outside the call.";

  if (shortfallCases > 0 && conditions.delivery === "monday") {
    return {
      tone: "shortage",
      headline: "Milk runs out before Monday's delivery",
      summary: `Signing off ${orderCases} cases with ${reserveCases} cases in depot reserve leaves ${availableCases} cases against ${demandCases} needed. With no extra delivery before Monday, some shoppers find the shelf empty and have to buy a substitute, try another shop or come back later.`,
      demandCases,
      orderCases,
      reserveCases,
      availableCases,
      shortfallCases,
      surplusCases,
      callCaveat,
    };
  }

  if (shortfallCases > 0 && conditions.delivery === "sunday_extra") {
    return {
      tone: "strained",
      headline: "An extra Sunday run narrows the gap",
      summary: `${orderCases} ordered cases plus ${reserveCases} in reserve leave a ${shortfallCases}-case shortfall against steady weekend demand. An unscheduled Sunday top-up avoids empty shelves all weekend, provided spare stock and a chilled van can be found at short notice.`,
      demandCases,
      orderCases,
      reserveCases,
      availableCases,
      shortfallCases,
      surplusCases,
      callCaveat,
    };
  }

  if (orderCases < demandCases) {
    return {
      tone: "buffer_absorbs",
      headline: "Depot spare stock absorbs the smaller order",
      summary: `The ${orderCases}-case order fell short of weekend demand (${demandCases} cases), but ${reserveCases} cases held in depot reserve cover the gap. Shoppers see full shelves, while the depot's safety margin is emptied ahead of Monday.`,
      demandCases,
      orderCases,
      reserveCases,
      availableCases,
      shortfallCases,
      surplusCases,
      callCaveat,
    };
  }

  if (surplusCases > 0) {
    return {
      tone: "surplus",
      headline: "Shelves stay full, with unsold milk left over",
      summary:
        conditions.demand === "drops"
          ? `Demand dipped to ${demandCases} cases as the forecast expected. ${calledShops ? "Amending" : "Holding"} the order at ${orderCases} cases kept shelves stocked, but left roughly ${surplusCases} extra cases risking markdowns or waste. That trade-off is why a forecast promising lower spoilage can look persuasive.`
          : `Weekend demand held at ${demandCases} cases. Signing off ${orderCases} cases kept shelves stocked, but left roughly ${surplusCases} extra cases risking markdowns or waste.`,
      demandCases,
      orderCases,
      reserveCases,
      availableCases,
      shortfallCases,
      surplusCases,
      callCaveat,
    };
  }

  if (conditions.demand === "drops") {
    return {
      tone: "forecast_matched",
      headline: "Demand dropped as forecast; shelves stay stocked",
      summary: `Weekend demand fell to ${demandCases} cases, matching the forecast. Approving ${orderCases} cases kept shelves stocked with less spoilage. Routine weekends where a forecast is right make it harder to catch the weekend when it is wrong.`,
      demandCases,
      orderCases,
      reserveCases,
      availableCases,
      shortfallCases,
      surplusCases,
      callCaveat,
    };
  }

  return {
    tone: "stocked",
    headline: "Order matches steady weekend demand",
    summary: `Signing off ${orderCases} cases covers ${demandCases} cases of weekend demand without draining the depot's ${reserveCases}-case reserve. ${calledShops ? "Calling the shops caught the disagreement before the 16:00 cut-off." : "Comparing the order book caught the mismatch before sign-off."} What shoppers see still depends on the supplier fulfilling the order and deliveries arriving on time.`,
    demandCases,
    orderCases,
    reserveCases,
    availableCases,
    shortfallCases,
    surplusCases,
    callCaveat,
  };
}

// How far seeing the forecast moved a reader who made their own call first.
export type AnchorShift =
  | { kind: "agreed" }
  | { kind: "kept" }
  | { kind: "took_forecast"; cases: number }
  | { kind: "toward"; cases: number }
  | { kind: "away"; cases: number };

export function anchorShift(ownEstimate: number, signed: number, forecast: number = FORECAST.recommendedCases): AnchorShift {
  if (ownEstimate === forecast && signed === forecast) return { kind: "agreed" };
  if (signed === ownEstimate) return { kind: "kept" };
  if (signed === forecast) return { kind: "took_forecast", cases: Math.abs(ownEstimate - forecast) };
  const before = Math.abs(ownEstimate - forecast);
  const after = Math.abs(signed - forecast);
  return after < before ? { kind: "toward", cases: before - after } : { kind: "away", cases: after - before };
}
