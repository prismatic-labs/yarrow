import type { Claim, Source } from "../lib/types";
import { EVIDENCE, formatDate } from "../lib/format";

export function EvLine({ cls, color }: { cls: string; color?: string }) {
  return <span className={`evline ${cls}`} style={color ? { borderTopColor: color } : undefined} aria-hidden="true" />;
}

export function EvidenceKey() {
  return (
    <div className="evkey" role="list" aria-label="How to read the evidence lines">
      {(["observed", "assessed", "scenario_assumption"] as const).map((c) => (
        <span className="evkey-item" role="listitem" key={c} title={EVIDENCE[c].plain}>
          <EvLine cls={c} />
          <span>
            <b style={{ fontWeight: 500, color: "var(--ivory)" }}>{EVIDENCE[c].label}</b>{" "}
            <span className="faint">{c === "observed" ? "it happened" : c === "assessed" ? "official judgement" : "planning assumption or hypothetical"}</span>
          </span>
        </span>
      ))}
    </div>
  );
}

export function ClaimList({ claims, sourceById }: { claims: Claim[]; sourceById: Map<string, Source> }) {
  return (
    <div className="evidence">
      {claims.map((c) => (
        <div className="claim" key={c.id} id={`claim-${c.id}`}>
          <p className="cst">{c.statement}</p>
          {c.quote ? <blockquote>“{c.quote}”</blockquote> : null}
          <div className="tags">
            <span>{EVIDENCE[c.evidence_class].label}</span>
            <span>{c.confidence} confidence</span>
          </div>
          {c.source_ids.map((sid) => {
            const s = sourceById.get(sid);
            if (!s) return null;
            return (
              <p className="csrc" key={sid}>
                <a href={s.url} target="_blank" rel="noopener noreferrer">
                  {s.title}
                </a>
                {", "}
                {s.publisher}, {formatDate(s.published)}
                {c.locator ? `, ${c.locator}` : ""}
              </p>
            );
          })}
          {c.methodology_note ? <p className="csrc">{c.methodology_note}</p> : null}
        </div>
      ))}
    </div>
  );
}
