import { useEffect, useRef, useState } from "react";
import type { ChainBreak, Claim, Incident, Source, Step } from "../lib/types";
import { BREAK_STATUS, EVIDENCE, KIND_LABEL } from "../lib/format";
import { ClaimList, EvLine } from "./Evidence";
import StepFigure from "./StepFigure";

// Steps travel from the digital (blue) to the physical (amber). The colour carries that one meaning.
// Sage marks the places where it can be stopped.
const STEP_COLOUR = ["var(--blue)", "#93a9d8", "#c2b29a", "#dca863", "var(--amber)"];

export function stepColour(order: number, total: number): string {
  if (total <= 1) return STEP_COLOUR[0];
  const idx = Math.round(((order - 1) / (total - 1)) * (STEP_COLOUR.length - 1));
  return STEP_COLOUR[idx];
}

interface Props {
  steps: Step[];
  claimById: Map<string, Claim>;
  sourceById: Map<string, Source>;
  drawKey: string;
  breaks?: ChainBreak[];
  aiNote?: string;
  activeId?: string | null;
  onActivate?: (id: string) => void;
  cases?: Incident[];
}

const pick = (ids: string[], m: Map<string, Claim>) => ids.map((id) => m.get(id)).filter((x): x is Claim => Boolean(x));

export default function Pathway({ steps, claimById, sourceById, drawKey, breaks = [], aiNote, activeId, onActivate, cases = [] }: Props) {
  const [open, setOpen] = useState<string | null>(null);
  const listRef = useRef<HTMLOListElement>(null);

  // Scrolling a step into the middle of the screen makes it the active step, so the map follows the reader.
  useEffect(() => {
    if (!onActivate || !listRef.current || typeof IntersectionObserver === "undefined") return;
    const obs = new IntersectionObserver(
      (entries) => {
        const hit = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        const id = hit?.target.getAttribute("data-step");
        if (id) onActivate(id);
      },
      { rootMargin: "-38% 0px -52% 0px" },
    );
    listRef.current.querySelectorAll("[data-step]").forEach((el) => obs.observe(el));
    return () => obs.disconnect();
  }, [onActivate, drawKey]);

  return (
    <ol className="path drawing" key={drawKey} ref={listRef} aria-label="Steps, from what AI changes to what people experience, with the places it can be stopped">
      {steps.map((s, i) => {
        const prev = steps[i - 1];
        const next = steps[i + 1];
        const c = stepColour(s.order, steps.length);
        const cNext = next ? stepColour(next.order, steps.length) : c;
        const claims = pick(s.claim_ids, claimById);
        const isOpen = open === s.id;
        const nextBreaks = Boolean(next?.separate_from_prev);
        const nextHasBoundary = Boolean(next?.transition_note);
        const boundaryTag = s.separate_from_prev
          ? "Separate study"
          : prev && prev.evidence_class !== s.evidence_class
            ? `${EVIDENCE[prev.evidence_class].short} → ${EVIDENCE[s.evidence_class].short}`
            : "Evidence boundary";
        const cuts = breaks.filter((b) => b.after_step === s.order);

        return (
          <li
            key={s.id}
            data-step={s.id}
            className={`pstep ${s.evidence_class} ${s.kind === "ai_change" ? "ai" : ""} ${s.transition_note ? "has-boundary" : ""} ${activeId === s.id ? "active" : ""} ${cuts.length ? "has-cut" : ""}`}
            style={{ ["--c" as string]: c, ["--c-next" as string]: cNext, ["--i" as string]: i }}
          >
            {s.transition_note ? (
              <div className={`pboundary ${s.separate_from_prev ? "separate" : "shift"}`}>
                <div className="pboundary-head">
                  <EvLine cls={s.evidence_class} color={s.separate_from_prev ? "var(--ivory-3)" : c} />
                  <span className="pboundary-tag">{boundaryTag}</span>
                </div>
                <p>{s.transition_note}</p>
              </div>
            ) : null}
            <div className="rail" aria-hidden="true">
              <span className="node" />
              {next && !nextBreaks ? (
                <span className={`seg ${nextHasBoundary ? `${s.evidence_class} seg-to-boundary` : next.evidence_class}`} />
              ) : null}
              {next && nextBreaks ? <span className="seg-break" /> : null}
            </div>
            <div className="card" onClick={() => onActivate?.(s.id)}>
              <div className="kind">
                {s.order} · {KIND_LABEL[s.kind]}
                {s.kind === "ai_change" ? <span className="sr-only"> (the step AI changes)</span> : null}
              </div>
              <h3>{s.title}</h3>
              <p className="ptext">{s.text}</p>
              {s.figure ? (
                // Phones have no stage beside the text, so the step's figure sits in its card.
                <div className="phone-only pfig">
                  <StepFigure figure={s.figure} step={s} colour={c} cases={cases} compact />
                </div>
              ) : null}
              {s.kind === "ai_change" && aiNote ? (
                <p className="ainote">
                  <span>In the real cases below:</span> {aiNote}
                </p>
              ) : null}
              <div className="meta">
                <span className="evchip" style={{ ["--c" as string]: c }} title={EVIDENCE[s.evidence_class].plain}>
                  <EvLine cls={s.evidence_class} color={c} />
                  {EVIDENCE[s.evidence_class].label}
                </span>
                {claims.length ? (
                  <button className="srcbtn" aria-expanded={isOpen} aria-controls={`ev-${s.id}`} onClick={(e) => { e.stopPropagation(); setOpen(isOpen ? null : s.id); }}>
                    {isOpen ? "Hide sources" : `Sources (${claims.length})`}
                  </button>
                ) : (
                  <span className="faint" style={{ fontSize: "0.76rem" }}>
                    A what-if step: no source shows it happening
                  </span>
                )}
              </div>
              {isOpen ? (
                <div id={`ev-${s.id}`}>
                  <ClaimList claims={claims} sourceById={sourceById} />
                </div>
              ) : null}
            </div>
            {cuts.map((b) => (
              <BreakCard key={`${s.id}-${b.who}`} b={b} claimById={claimById} sourceById={sourceById} />
            ))}
          </li>
        );
      })}
    </ol>
  );
}

function BreakCard({ b, claimById, sourceById }: { b: ChainBreak; claimById: Map<string, Claim>; sourceById: Map<string, Source> }) {
  const [open, setOpen] = useState(false);
  const claims = pick(b.claim_ids, claimById);
  return (
    <div className={`pcut ${b.status}`} role="note" aria-label="Where this can be stopped">
      <span className="cutmark" aria-hidden="true" />
      <div className="cutbody">
        <div className="cuthead">
          <span className="cutkick">This can be stopped here</span>
          <span className="cutstatus">{BREAK_STATUS[b.status]}</span>
        </div>
        <p>
          <strong>{b.who}.</strong> {b.text}
        </p>
        <button className="srcbtn" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Hide sources" : `Sources (${claims.length})`}
        </button>
        {open ? <ClaimList claims={claims} sourceById={sourceById} /> : null}
      </div>
    </div>
  );
}

// A five-segment signature of a route's evidence. Kept for the method page; the home list no longer uses it.
