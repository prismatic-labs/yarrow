import { useState } from "react";
import type { Claim, HeadlineCheck as HC, Route, Source } from "../lib/types";
import { formatDate, withBase } from "../lib/format";
import { ClaimList, EvLine } from "./Evidence";

// Takes an alarming headline seriously: a one-line answer a reader can pass on, then what was said, what officials judge, what has happened, where it can be stopped.
export default function HeadlineCheck({ check, claimById, sourceById, routes, go }: { check: HC; claimById: Map<string, Claim>; sourceById: Map<string, Source>; routes: Route[]; go: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const rows = [
    { key: "said", label: "What was said", part: check.said, mark: <span className="hc-dot" aria-hidden="true" /> },
    { key: "officials", label: "What UK officials judge", part: check.officials, mark: <EvLine cls="assessed" /> },
    { key: "happened", label: "What has happened", part: check.happened, mark: <EvLine cls="observed" /> },
    { key: "stopped", label: "Where it can be stopped", part: check.stopped, mark: <span className="cutmark small" aria-hidden="true" /> },
  ];
  const ids = [...new Set([check.answer, ...rows.map((r) => r.part)].flatMap((p) => p.claim_ids))];
  const claims = ids.map((id) => claimById.get(id)).filter((c): c is Claim => Boolean(c));
  const linked = check.route_ids.map((id) => routes.find((r) => r.id === id)).filter((r): r is Route => Boolean(r));
  return (
    <section className="hcheck" id="headline-check" aria-labelledby="hc-title">
      <span className="kicker">Headline check · {formatDate(check.date)}</span>
      <h2 id="hc-title">{check.headline}</h2>
      <p className="hc-answer"><b>In short:</b> {check.answer.text}</p>
      <dl>
        {rows.map((r) => (
          <div key={r.key} className={`hc-row ${r.key}`}>
            <dt>{r.mark}{r.label}</dt>
            <dd>{r.part.text}</dd>
          </div>
        ))}
        {check.watch ? (
          <div className="hc-row since">
            <dt><span className="hc-dot" aria-hidden="true" />Since the warning</dt>
            <dd>{check.watch.happened ? "It has happened. " : ""}{check.watch.text} Last checked {formatDate(check.watch.checked.slice(0, 10))}. <a href={withBase("log/")}>Read the daily log</a></dd>
          </div>
        ) : null}
      </dl>
      <div className="hc-foot">
        <span className="faint">Follow it through:</span>
        {linked.map((r) => (
          <a key={r.id} href={withBase(`risks/${r.id}/`)} onClick={(e) => { e.preventDefault(); go(r.id); }}>
            {r.number} {r.title} →
          </a>
        ))}
        <button className="srcbtn" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Hide sources" : `Sources (${claims.length})`}
        </button>
      </div>
      {open ? <ClaimList claims={claims} sourceById={sourceById} /> : null}
    </section>
  );
}
