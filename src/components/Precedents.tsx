import { useState } from "react";
import type { Incident } from "../lib/types";
import { AI_INVOLVEMENT, COUNTRY, formatDate } from "../lib/format";

const FALLBACK: Record<string, string> = {
  documented: "Documented",
  partial: "Partly documented",
  not_documented: "Not documented",
  varied: "Varied",
  not_applicable: "Not applicable",
};

// compact: on route pages the card shows what people experienced; the full record opens on demand.
export default function Precedents({ incidents, compact = false }: { incidents: Incident[]; compact?: boolean }) {
  return (
    <div className="precedents">
      {incidents.map((i) => <Card key={i.id} i={i} compact={compact} />)}
    </div>
  );
}

function Card({ i, compact }: { i: Incident; compact: boolean }) {
  const [open, setOpen] = useState(!compact);
  const outsideUk = i.country !== "GB";
  return (
    <article className={`prec ${i.record_type === "controlled_evaluation" ? "eval" : ""}`} aria-labelledby={`p-${i.id}`} id={`p-${i.id}`}>
      <div className="top">
        <span>{i.record_type === "controlled_evaluation" ? "Controlled test" : "Incident"}</span>
        <span>{formatDate(i.event_date, i.date_precision)}</span>
        <span>{COUNTRY[i.country] ?? i.country}</span>
        {outsideUk ? <span>Not on the UK map</span> : null}
      </div>
      <h3>{i.title}</h3>
      <div style={{ marginTop: 8 }}>
        <span className={`badge ai-${i.ai_involvement}`}>{AI_INVOLVEMENT[i.ai_involvement]}</span>
      </div>
      {compact ? <p className="prec-lede">{i.public_experience}</p> : null}
      {open ? (
        <>
          <dl>
            <dt>Failed first</dt>
            <dd>{i.what_failed_first}</dd>
            <dt>What stopped</dt>
            <dd>{i.physical_effect}</dd>
            <dt>What people saw</dt>
            <dd>{i.public_experience}</dd>
            <dt>Fallback</dt>
            <dd>
              <span style={{ color: "var(--ivory)" }}>{FALLBACK[i.fallback.status]}.</span> {i.fallback.note}
            </dd>
          </dl>
          <p className="lim">{i.limitations}</p>
        </>
      ) : null}
      {compact ? (
        <button className="srcbtn" style={{ marginTop: 12 }} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Less" : "The full record"}
        </button>
      ) : null}
    </article>
  );
}
