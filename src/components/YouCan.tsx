import { useState } from "react";
import type { Claim, HouseholdAction, Source } from "../lib/types";
import { ClaimList } from "./Evidence";

// Household actions, each with a link to the official page that explains how, where there is one.
export default function YouCan({ items, claimById, sourceById }: { items: HouseholdAction[]; claimById: Map<string, Claim>; sourceById: Map<string, Source> }) {
  const [open, setOpen] = useState(false);
  const ids = [...new Set(items.flatMap((y) => y.claim_ids))];
  const claims = ids.map((id) => claimById.get(id)).filter((c): c is Claim => Boolean(c));
  return (
    <div className="youcan">
      <span className="kicker">What you can do</span>
      <ul>
        {items.map((y) => (
          <li key={y.text}>
            {y.text}
            {y.actions?.length ? (
              <span className="yc-actions">
                {y.actions.map((a) => {
                  const s = sourceById.get(a.source_id);
                  return s ? (
                    <a key={a.source_id} href={s.url} target="_blank" rel="noopener noreferrer">
                      {a.label} ↗
                    </a>
                  ) : null;
                })}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      <button className="srcbtn" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "Hide sources" : `Sources (${claims.length})`}
      </button>
      {open ? <ClaimList claims={claims} sourceById={sourceById} /> : null}
    </div>
  );
}
