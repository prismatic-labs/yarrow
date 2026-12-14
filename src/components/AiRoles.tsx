import { useState } from "react";
import type { AiRoleKind, Claim, Route, Source } from "../lib/types";
import { withBase } from "../lib/format";
import { ClaimList } from "./Evidence";

const ORDER: AiRoleKind[] = ["advises", "acts", "runs"];

// Routes 07, 02 and 08 side by side: AI that advises a person, AI that acts itself, and a system that runs
// a live service. Each kind of authority asks a different question of whoever is in charge.
export default function AiRoles({ routes, current, go, claimById, sourceById }: { routes: Route[]; current: Route; go: (id: string) => void; claimById: Map<string, Claim>; sourceById: Map<string, Source> }) {
  const [open, setOpen] = useState(false);
  const items = routes.filter((r) => r.ai_role).sort((a, b) => ORDER.indexOf(a.ai_role!.kind) - ORDER.indexOf(b.ai_role!.kind));
  const ids = [...new Set(items.flatMap((r) => r.ai_role!.evidence.claim_ids))];
  const claims = ids.map((id) => claimById.get(id)).filter((c): c is Claim => Boolean(c));
  return (
    <section className="airoles" aria-labelledby="airoles-title">
      <h2 id="airoles-title">Who is in charge?</h2>
      <p className="faint ar-intro">AI can advise a person, act by itself, or run a live service. Each asks a different question of whoever runs it.</p>
      <div className="ar-grid">
        {items.map((r) => {
          const role = r.ai_role!;
          const here = r.id === current.id;
          return (
            <div key={r.id} className={`ar-card ${role.kind} ${here ? "here" : ""}`} aria-current={here ? "true" : undefined}>
              <span className="ar-label">{role.label}</span>
              <p className="ar-ask"><span className="ar-askk">Ask</span> {role.ask}</p>
              <p className="ar-ev">{role.evidence.text}</p>
              {here ? (
                <span className="ar-here">This risk</span>
              ) : (
                <a href={withBase(`risks/${r.id}/`)} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go(r.id); }}>
                  Risk {r.number}: {r.title} →
                </a>
              )}
            </div>
          );
        })}
      </div>
      <button className="srcbtn" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "Hide sources" : `Sources (${claims.length})`}
      </button>
      {open ? <ClaimList claims={claims} sourceById={sourceById} /> : null}
    </section>
  );
}
