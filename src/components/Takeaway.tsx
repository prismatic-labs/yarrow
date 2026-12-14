import { useState } from "react";
import type { Claim, Route, Source } from "../lib/types";
import { EVIDENCE, formatDate } from "../lib/format";
import { EvLine } from "./Evidence";

// One question per route that a reader can carry to the next alarming headline:
// what happened, and what part AI played. The reader answers first, then sees the two pieces of evidence side by side.
// A finding from a study or a controlled test is labelled as such, so it never reads as a real-world event.
function seenIn(claim: Claim, sourceById: Map<string, Source>): string {
  const types = claim.source_ids.map((id) => sourceById.get(id)?.source_type);
  if (types.includes("peer_reviewed")) return "Seen in a study";
  if (types.includes("controlled_evaluation")) return "Seen in a test";
  return EVIDENCE[claim.evidence_class].label;
}

export default function Takeaway({ route, claimById, sourceById }: { route: Route; claimById: Map<string, Claim>; sourceById: Map<string, Source> }) {
  const [shown, setShown] = useState(false);
  const t = route.takeaway;
  const pair = [
    { label: "What happened", claim: claimById.get(t.happened_claim) },
    { label: "Where AI comes in", claim: claimById.get(t.ai_claim) },
  ];
  return (
    <section className="takeaway" aria-labelledby={`tk-${route.id}`}>
      <span className="kicker">A question to take away</span>
      <h3 id={`tk-${route.id}`}>{t.question}</h3>
      {!shown ? (
        <button className="tk-reveal" onClick={() => setShown(true)}>
          Answer it in your head, then check
        </button>
      ) : (
        <div className="tk-answer" aria-live="polite">
          <p>{t.answer}</p>
          <div className="tk-pair">
            {pair.map(({ label, claim }) =>
              claim ? (
                <div key={label} className="tk-card">
                  <span className="tk-label">
                    <EvLine cls={claim.evidence_class} /> {label === "What happened" ? label : `${label} · ${seenIn(claim, sourceById)}`}
                  </span>
                  <p>{claim.statement}</p>
                  {claim.source_ids.slice(0, 1).map((sid) => {
                    const s = sourceById.get(sid);
                    return s ? (
                      <a key={sid} href={s.url} target="_blank" rel="noopener noreferrer">
                        {s.publisher.split(/, with | with /)[0]}, {formatDate(s.published)}
                      </a>
                    ) : null;
                  })}
                </div>
              ) : null,
            )}
          </div>
        </div>
      )}
    </section>
  );
}
