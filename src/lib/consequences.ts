// Editorial comparisons for the everyday consequences covered by the atlas.
// Every route reference and contrast stays grounded in data/v1/routes.json.

export type ConsequenceId = "power" | "water" | "food";

export interface ConsequenceStory {
  routeId: string;
  tag: string;
  summary: string;
  interruption: string;
}

export interface ConsequenceEntry {
  id: ConsequenceId;
  label: string;
  inlineText: string;
  sector: string;
  heading: string;
  intro: string;
  routeIds: string[];
  stories: ConsequenceStory[];
  crossCuttingNote: string;
}

export const CONSEQUENCES: Record<ConsequenceId, ConsequenceEntry> = {
  power: {
    id: "power",
    label: "Power",
    inlineText: "power",
    sector: "Power",
    heading: "Four different risks to electricity",
    intro:
      "Power can be affected by hostile intrusion, by long-term competition for grid capacity, by slower manual recovery after a fault, or by fake instructions during an outage.",
    routeIds: ["someone-gets-in", "ai-demands-more", "the-fallback-is-gone", "trust-breaks-down"],
    stories: [
      {
        routeId: "someone-gets-in",
        tag: "Hostile intrusion",
        summary: "Attackers reach electricity control systems (Ukraine, 2015: 225,000 customers lost power). UK assessments judge AI speeds up finding weak points.",
        interruption: "Defend control technology and keep manual operation ready.",
      },
      {
        routeId: "ai-demands-more",
        tag: "Grid capacity pressure",
        summary: "Data-centre projects ask for 75.8 GW across Britain; in West London, demand delayed new housing connection dates up to 2035.",
        interruption: "Separate speculative queue requests from confirmed builds when planning reinforcement.",
      },
      {
        routeId: "the-fallback-is-gone",
        tag: "Slow or lost manual fallback",
        summary: "At North Hyde (71,655 customers), manual reconfiguration took 10 to 12 hours. Heavy reliance on AI risks weakening those skills.",
        interruption: "Practise manual switch-overs and keep fail-safes independent of automation.",
      },
      {
        routeId: "trust-breaks-down",
        tag: "Confused outage response",
        summary: "Convincing fakes during a power cut could delay restoration or leave residents unsure which restoration message to trust.",
        interruption: "Verify operational instructions out of band before acting.",
      },
    ],
    crossCuttingNote: "Risks 02 (autonomous agents) and 03 (shared software outages) can also disrupt utility IT and business workflows.",
  },
  water: {
    id: "water",
    label: "Water",
    inlineText: "water",
    sector: "Water",
    heading: "Four different risks to tap water",
    intro:
      "Water supply can be affected by attackers reaching control systems, competition for water in water-stressed areas, weaker manual fallbacks, or false safety messages during an incident.",
    routeIds: ["someone-gets-in", "ai-demands-more", "the-fallback-is-gone", "trust-breaks-down"],
    stories: [
      {
        routeId: "someone-gets-in",
        tag: "Control system takeover",
        summary: "Attackers took over a US water pressure station in 2023; the UK's London planning scenario assumes over a million people lose water and wastewater services.",
        interruption: "Detect intrusion quickly and maintain manual pumping capability.",
      },
      {
        routeId: "ai-demands-more",
        tag: "Water-stressed areas",
        summary: "West London compute sits in Affinity Water and Thames Water supply areas (both classed seriously water stressed), though half of surveyed sites use waterless cooling.",
        interruption: "Track site-level cooling demand separately from company-wide stress ratings.",
      },
      {
        routeId: "the-fallback-is-gone",
        tag: "Running stations by hand",
        summary: "At Aliquippa, an alarm alerted staff and crews ran the station manually. Joint guidance warns heavy AI reliance can weaken those skills.",
        interruption: "Retain manual controls and trained staff who can operate them.",
      },
      {
        routeId: "trust-breaks-down",
        tag: "Conflicting safety advice",
        summary: "During a water incident, convincing fakes could issue a false all-clear or leave residents unsure whether tap water is safe.",
        interruption: "Establish verified public channels and check critical instructions independently.",
      },
    ],
    crossCuttingNote: "Risks 02 (autonomous agents) and 03 (shared software outages) can also affect water company business and scheduling systems.",
  },
  food: {
    id: "food",
    label: "Food",
    inlineText: "food",
    sector: "Food",
    heading: "Two different causes of food shortages in shops",
    intro:
      "Compare what happens when ordering systems are knocked offline against what happens when ordering systems work normally and a person approves too little stock.",
    routeIds: ["someone-gets-in", "someone-acts-on-bad-advice"],
    stories: [
      {
        routeId: "someone-gets-in",
        tag: "Ordering systems become unavailable",
        summary:
          "In 2025, Co-op shut down IT systems during a cyberattack and fresh food deliveries were disrupted. No AI role in that incident is documented.",
        interruption: "Interrupt by defending IT systems and prioritising lifeline stores during containment.",
      },
      {
        routeId: "someone-acts-on-bad-advice",
        tag: "Ordering systems work, stock is under-ordered",
        summary:
          "In this exercise the ordering system stays online. If the manager signs for less milk than the shops need, a working system delivers the wrong quantity.",
        interruption: "Interrupt before sign-off by checking recent shop orders or calling the shops.",
      },
    ],
    crossCuttingNote: "Risks 02 (autonomous agents) and 03 (shared software outages) could also interrupt retail ordering and delivery scheduling.",
  },
};

export const CONSEQUENCE_ORDER: ConsequenceId[] = ["power", "water", "food"];
