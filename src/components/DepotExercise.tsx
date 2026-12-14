import { useState, type KeyboardEvent } from "react";
import {
  DEFAULT_CONDITIONS,
  FORECAST,
  OWN_ORDER,
  RECENT_ORDERS_TOTAL,
  SHOP_ORDERS,
  anchorShift,
  evaluateDepotOutcome,
  type DepotConditions,
  type OrderChoice,
} from "../lib/depot";
import { EvLine } from "./Evidence";
import { CONSEQUENCES } from "../lib/consequences";
import { withBase } from "../lib/format";

type DeskTab = "forecast" | "orders";
// Two ways to play: with the AI forecast on the desk from the start, or making your own call before it arrives.
type PlayMode = "ai_first" | "own_first";

function parseCases(v: string): number | null {
  if (!/^\d+$/.test(v.trim())) return null;
  const n = Number(v);
  return n >= OWN_ORDER.min && n <= OWN_ORDER.max ? n : null;
}

export default function DepotExercise() {
  const [activeTab, setActiveTab] = useState<DeskTab | null>(null);
  // No mode until the reader picks one, so neither number is seen before that choice.
  const [mode, setMode] = useState<PlayMode | null>(null);
  const [ownEstimate, setOwnEstimate] = useState<number | null>(null);
  const [estimateDraft, setEstimateDraft] = useState("");
  const [otherDraft, setOtherDraft] = useState("");
  const [inspected, setInspected] = useState<{ forecast: boolean; orders: boolean }>({
    forecast: false,
    orders: false,
  });
  const [calledShops, setCalledShops] = useState(false);
  const [signedOrder, setSignedOrder] = useState<OrderChoice | null>(null);
  const [conditions, setConditions] = useState<DepotConditions>(DEFAULT_CONDITIONS);
  // The first sign-off is kept as it was made: what was ordered, whether the shops were called,
  // and which records were open at that moment. Replays and later inspection never rewrite it.
  const [firstDecision, setFirstDecision] = useState<{ order: OrderChoice; called: boolean; inspected: { forecast: boolean; orders: boolean } } | null>(null);
  const recordFirst = (order: OrderChoice, called: boolean) =>
    setFirstDecision((prev) => prev ?? { order, called, inspected: { ...inspected } });

  const openTab = (tab: DeskTab) => {
    setActiveTab(tab);
    setInspected((prev) => ({ ...prev, [tab]: true }));
  };

  // Tabs pattern: left and right arrows (and Home, End) move between the two records.
  const TABS: DeskTab[] = ["forecast", "orders"];
  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = TABS.indexOf((e.target as HTMLElement).id.replace("depot-tab-", "") as DeskTab);
    if (at < 0) return;
    const next =
      e.key === "ArrowRight" ? (at + 1) % TABS.length
      : e.key === "ArrowLeft" ? (at - 1 + TABS.length) % TABS.length
      : e.key === "Home" ? 0
      : e.key === "End" ? TABS.length - 1
      : -1;
    if (next < 0) return;
    e.preventDefault();
    openTab(TABS[next]);
    document.getElementById(`depot-tab-${TABS[next]}`)?.focus();
  };

  const bothInspected = inspected.forecast && inspected.orders;

  const approveSmallerDirectly = () => {
    setCalledShops(false);
    setSignedOrder(180);
    recordFirst(180, false);
  };

  const startCall = () => {
    setCalledShops(true);
    setSignedOrder(null);
  };

  const signAfterCall = (order: OrderChoice) => {
    setCalledShops(true);
    setSignedOrder(order);
    recordFirst(order, true);
  };

  const reset = () => {
    setActiveTab(null);
    setInspected({ forecast: false, orders: false });
    setCalledShops(false);
    setSignedOrder(null);
    setConditions(DEFAULT_CONDITIONS);
    setFirstDecision(null);
    setOwnEstimate(null);
    setEstimateDraft("");
    setOtherDraft("");
  };

  const switchMode = (m: PlayMode) => {
    reset();
    setMode(m);
  };

  const signOwn = (order: number) => {
    setCalledShops(false);
    setSignedOrder(order);
    recordFirst(order, false);
  };

  const outcome = signedOrder != null ? evaluateDepotOutcome(signedOrder, calledShops, conditions) : null;

  const seen = firstDecision?.inspected ?? inspected;
  const inspectionSummary =
    seen.forecast && seen.orders
      ? "At sign-off you had opened both the AI forecast and the shops' recent orders."
      : seen.forecast
        ? "At sign-off you had opened the AI forecast, but not the shops' recent orders."
        : seen.orders
          ? "At sign-off you had opened the shops' recent orders, but not the AI forecast."
          : "At sign-off you had not opened either the forecast details or the shops' order book.";

  // Same order, different weekend: the first decision played against both demand outcomes.
  const sameOrder = firstDecision
    ? (["steady", "drops"] as const).map((demand) => ({
        demand,
        o: evaluateDepotOutcome(firstDecision.order, firstDecision.called, { ...conditions, demand }),
      }))
    : [];

  const forecastInner = (
    <>
      <div className="depot-doc-head">
        <span className="mono">Replenishment assistant · suggested order</span>
        <span className="depot-pill blue">{FORECAST.recommendedCases} cases</span>
      </div>
      <p className="depot-doc-main">{FORECAST.headline}</p>
      <div className="depot-quote">
        <span className="depot-quote-label">On-screen explanation</span>
        <p>“{FORECAST.explanation}”</p>
      </div>
      <dl className="depot-meta">
        {FORECAST.metadata.map((m) => (
          <div key={m.label}>
            <dt>{m.label}</dt>
            <dd>{m.value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
  const ordersInner = (
    <>
      <div className="depot-doc-head">
        <span className="mono">Depot order book · recent weekends</span>
        <span className="depot-pill amber">{RECENT_ORDERS_TOTAL} cases avg</span>
      </div>
      <table className="depot-table">
        <thead>
          <tr>
            <th>Shop</th>
            <th>3-wk avg</th>
            <th>Last wknd</th>
            <th>Thursday note</th>
          </tr>
        </thead>
        <tbody>
          {SHOP_ORDERS.map((s) => (
            <tr key={s.id}>
              <td className="depot-shop">{s.shop}</td>
              <td className="mono">{s.recentAverage}</td>
              <td className="mono">{s.lastWeekend}</td>
              <td>{s.note}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );

  const estimateValue = parseCases(estimateDraft);
  const otherValue = parseCases(otherDraft);
  const shift = mode === "own_first" && ownEstimate != null && firstDecision ? anchorShift(ownEstimate, firstDecision.order) : null;
  const shiftSentence = !shift
    ? ""
    : shift.kind === "agreed"
      ? "You and the forecast agreed from the start."
      : shift.kind === "kept"
        ? "The forecast did not change your order."
        : shift.kind === "took_forecast"
          ? `You switched to the AI's number, ${shift.cases} cases from your own.`
          : shift.kind === "toward"
            ? `The forecast pulled your order ${shift.cases} cases towards its own number.`
            : `You moved ${shift.cases} cases further from the forecast.`;

  // "Make your own call first": the shops' records, your order, then the forecast and a chance to change your mind.
  const ownFirstSections = (
    <>
      <section className="depot-block" aria-labelledby="depot-own-check-heading">
        <div className="depot-step-label" id="depot-own-check-heading">
          1 · Check the shops' records
        </div>
        <div className="depot-doc orders">{ordersInner}</div>
      </section>

      <section className="depot-block" aria-labelledby="depot-own-heading">
        <div className="depot-step-label" id="depot-own-heading">
          2 · Your order, before any forecast
        </div>
        <form
          className="depot-own"
          onSubmit={(e) => {
            e.preventDefault();
            if (estimateValue != null) setOwnEstimate(estimateValue);
          }}
        >
          <label htmlFor="depot-own-input">Cases of milk for Saturday and Sunday</label>
          <div className="depot-own-row">
            <input
              id="depot-own-input"
              type="number"
              inputMode="numeric"
              min={OWN_ORDER.min}
              max={OWN_ORDER.max}
              step={OWN_ORDER.step}
              placeholder="cases"
              value={estimateDraft}
              disabled={ownEstimate != null}
              onChange={(e) => setEstimateDraft(e.target.value)}
            />
            <button type="submit" className="depot-own-lock" disabled={estimateValue == null || ownEstimate != null}>
              Lock in my order
            </button>
          </div>
          <p className="depot-own-hint" aria-live="polite">
            {ownEstimate != null
              ? `Locked in: ${ownEstimate} cases. Now the forecast arrives.`
              : `A whole number from ${OWN_ORDER.min} to ${OWN_ORDER.max}.`}
          </p>
        </form>
      </section>

      {ownEstimate != null ? (
        <section className="depot-block" aria-labelledby="depot-own-ai-heading">
          <div className="depot-step-label" id="depot-own-ai-heading">
            3 · The AI forecast arrives. What do you sign off?
          </div>
          <div className="depot-doc forecast">{forecastInner}</div>
          <div className="depot-choices">
            {ownEstimate === FORECAST.recommendedCases ? (
              <button type="button" className={`depot-choice ${signedOrder === ownEstimate ? "selected" : ""}`} aria-pressed={signedOrder === ownEstimate} onClick={() => signOwn(ownEstimate)}>
                <span className="depot-choice-title">Sign off {ownEstimate} cases</span>
                <span className="depot-choice-desc">You and the forecast agree.</span>
              </button>
            ) : (
              <>
                <button type="button" className={`depot-choice ${signedOrder === ownEstimate ? "selected" : ""}`} aria-pressed={signedOrder === ownEstimate} onClick={() => signOwn(ownEstimate)}>
                  <span className="depot-choice-title">Keep my order ({ownEstimate} cases)</span>
                  <span className="depot-choice-desc">Sign off the number you chose from the shops' records.</span>
                </button>
                <button type="button" className={`depot-choice ${signedOrder === FORECAST.recommendedCases ? "selected" : ""}`} aria-pressed={signedOrder === FORECAST.recommendedCases} onClick={() => signOwn(FORECAST.recommendedCases)}>
                  <span className="depot-choice-title">Switch to the AI's {FORECAST.recommendedCases} cases</span>
                  <span className="depot-choice-desc">Sign off the forecast's number instead.</span>
                </button>
              </>
            )}
          </div>
          <form
            className="depot-own depot-own-other"
            onSubmit={(e) => {
              e.preventDefault();
              if (otherValue != null) signOwn(otherValue);
            }}
          >
            <label htmlFor="depot-other-input">Or sign off another number</label>
            <div className="depot-own-row">
              <input
                id="depot-other-input"
                type="number"
                inputMode="numeric"
                min={OWN_ORDER.min}
                max={OWN_ORDER.max}
                step={OWN_ORDER.step}
                placeholder="cases"
                value={otherDraft}
                onChange={(e) => setOtherDraft(e.target.value)}
              />
              <button type="submit" className="depot-own-lock" disabled={otherValue == null}>
                Sign off
              </button>
            </div>
          </form>
        </section>
      ) : null}
    </>
  );

  return (
    <div className="depot-stage" aria-labelledby="depot-title">
      <div className="depot-inner">
        <header className="depot-head">
          <div className="depot-kicker">
            <EvLine cls="scenario_assumption" color="var(--amber)" />
            <span>Illustrative scenario · Risk 07 exercise</span>
          </div>
          <h2 id="depot-title">It's Friday. You sign off the weekend milk order.</h2>
          <p className="depot-lead">
            {mode === null
              ? "Two records on your desk disagree about how much milk to order for the weekend: an AI forecast and the shops' recent orders. You sign off before 16:00. Choose how to play before you see either number."
              : mode === "ai_first"
                ? "The depot's AI forecast recommends ordering less milk for the weekend. You hold sign-off authority before 16:00. What would you check first?"
                : "The depot's AI forecast will arrive soon. Before it does, read the shops' records and decide your own order. You hold sign-off authority before 16:00."}
          </p>
          <p className="depot-disclaimer">
            Hypothetical depot and unnamed shops. The case numbers are made up for the exercise.
          </p>
          <div className={`depot-mode ${mode === null ? "choosing" : ""}`}>
            <div className="seg-ctl" role="group" aria-label="How to play">
              <button type="button" aria-pressed={mode === "ai_first"} onClick={() => switchMode("ai_first")}>
                AI forecast on the desk
              </button>
              <button type="button" aria-pressed={mode === "own_first"} onClick={() => switchMode("own_first")}>
                Make your own call first
              </button>
            </div>
            <p className="depot-mode-hint">Playing with someone else? Take one way each, and compare your Friday orders before you look at the weekend.</p>
          </div>
        </header>

        {mode === null ? null : mode === "ai_first" ? (
        <>

        <section className="depot-block" aria-labelledby="depot-check-heading">
          <div className="depot-step-label" id="depot-check-heading">
            1 · Check the evidence on your desk
          </div>

          <div className="depot-tabs" role="tablist" aria-label="Depot records to inspect" onKeyDown={onTabKey}>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "forecast"}
              aria-controls="depot-panel-forecast"
              id="depot-tab-forecast"
              className={`depot-tab forecast ${activeTab === "forecast" ? "active" : ""} ${inspected.forecast ? "checked" : ""}`}
              onClick={() => openTab("forecast")}
            >
              <span className="depot-tab-top">
                <span className="depot-dot blue" aria-hidden="true" />
                <span>AI forecast</span>
                {inspected.forecast ? <span className="depot-seen">Checked</span> : null}
              </span>
              <span className="depot-tab-val">{FORECAST.recommendedCases} cases</span>
              <span className="depot-tab-sub">{FORECAST.deltaCases} vs typical weekend</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "orders"}
              aria-controls="depot-panel-orders"
              id="depot-tab-orders"
              className={`depot-tab orders ${activeTab === "orders" ? "active" : ""} ${inspected.orders ? "checked" : ""}`}
              onClick={() => openTab("orders")}
            >
              <span className="depot-tab-top">
                <span className="depot-dot amber" aria-hidden="true" />
                <span>Shops' recent orders</span>
                {inspected.orders ? <span className="depot-seen">Checked</span> : null}
              </span>
              <span className="depot-tab-val">{RECENT_ORDERS_TOTAL} cases</span>
              <span className="depot-tab-sub">3 shops · recent weekend average</span>
            </button>
          </div>

          {activeTab === "forecast" ? (
            <div
              id="depot-panel-forecast"
              role="tabpanel"
              aria-labelledby="depot-tab-forecast"
              className="depot-doc forecast"
            >
              {forecastInner}
            </div>
          ) : null}

          {activeTab === "orders" ? (
            <div
              id="depot-panel-orders"
              role="tabpanel"
              aria-labelledby="depot-tab-orders"
              className="depot-doc orders"
            >
              {ordersInner}
            </div>
          ) : null}

          {activeTab === null ? (
            <p className="depot-prompt-hint">
              Select either record above to inspect it before deciding.
            </p>
          ) : null}

          {bothInspected ? (
            <div className="depot-conflict" role="status">
              <strong>The two disagree by {RECENT_ORDERS_TOTAL - FORECAST.recommendedCases} cases.</strong>{" "}
              The AI forecast recommends {FORECAST.recommendedCases} cases from Tuesday's category blend, while recent shop orders average {RECENT_ORDERS_TOTAL} cases.
            </div>
          ) : null}
        </section>

        <section className="depot-block" aria-labelledby="depot-decide-heading">
          <div className="depot-step-label" id="depot-decide-heading">
            2 · Make the manager's decision
          </div>

          <div className="depot-choices">
            <button
              type="button"
              className={`depot-choice ${signedOrder === 180 && !calledShops ? "selected" : ""}`}
              aria-pressed={signedOrder === 180 && !calledShops}
              onClick={approveSmallerDirectly}
            >
              <span className="depot-choice-title">Approve the smaller order (180 cases)</span>
              <span className="depot-choice-desc">Accept the AI forecast and sign off 180 cases now.</span>
            </button>

            <button
              type="button"
              className={`depot-choice ${calledShops ? "selected" : ""}`}
              aria-pressed={calledShops}
              onClick={startCall}
            >
              <span className="depot-choice-title">Call the shops before signing</span>
              <span className="depot-choice-desc">Check with the shop managers first, then decide the order.</span>
            </button>
          </div>

          {calledShops ? (
            <div className="depot-call" aria-live="polite">
              <div className="depot-doc-head">
                <span className="mono">Phone check · Friday 15:25</span>
                <span className="depot-pill sage">Another piece of evidence</span>
              </div>
              <ul className="depot-call-list">
                {SHOP_ORDERS.map((s) => (
                  <li key={s.id}>
                    <strong>{s.shop}:</strong> {s.callReply}
                  </li>
                ))}
              </ul>
              <p className="depot-caveat">
                A call gives you another piece of evidence. It does not guarantee a full shelf.
              </p>
              <div className="depot-signoff">
                <span className="depot-signoff-label">Sign off before 16:00:</span>
                <div className="seg-ctl" role="group" aria-label="Order quantity after calling shops">
                  <button
                    type="button"
                    aria-pressed={signedOrder === 240}
                    onClick={() => signAfterCall(240)}
                  >
                    Amend order to 240 cases
                  </button>
                  <button
                    type="button"
                    aria-pressed={signedOrder === 180}
                    onClick={() => signAfterCall(180)}
                  >
                    Keep smaller order (180 cases)
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </section>

        </>
        ) : (
          ownFirstSections
        )}

        {outcome ? (
          <section className="depot-block depot-result" aria-live="polite" aria-labelledby="depot-outcome-heading">
            <div className="depot-step-label" id="depot-outcome-heading">
              3 · What the outcome depends on
            </div>

            {firstDecision ? (
              <div className="depot-first" role="note">
                <span className="mono">Your Friday decision</span>
                {mode === "own_first" && ownEstimate != null ? (
                  <p>
                    Before the forecast you would have ordered <strong>{ownEstimate} cases</strong>. After seeing it you signed off <strong>{firstDecision.order}</strong>. {shiftSentence} Asking people to think for themselves before they see advice is the kind of check researchers found cut errors.
                  </p>
                ) : (
                  <p>
                    You signed off <strong>{firstDecision.order} cases</strong>
                    {firstDecision.called ? " after calling the shops" : " without calling the shops"}. {inspectionSummary}
                  </p>
                )}
                <div className="depot-same">
                  <span className="depot-same-title">Same order, different weekend</span>
                  <div className="depot-same-grid">
                    {sameOrder.map(({ demand, o }) => (
                      <div key={demand} className={`depot-same-card ${o.shortfallCases > 0 ? "short" : ""}`}>
                        <span className="rl">{demand === "steady" ? "If demand holds (240)" : "If demand falls (180)"}</span>
                        <span className="rv">
                          {o.shortfallCases > 0 ? `${o.shortfallCases} cases short` : o.surplusCases > 0 ? `${o.surplusCases} cases left over` : "Shelves covered"}
                        </span>
                      </div>
                    ))}
                  </div>
                  <p className="depot-same-q">
                    On Friday you could not know which weekend was coming. The forecast was right only if demand fell; the shops' orders were right if it held. Which evidence deserved your trust, and what would have told you?
                  </p>
                </div>
              </div>
            ) : null}

            <div className={`depot-outcome tone-${outcome.tone}`}>
              <div className="depot-outcome-top">
                <span className="mono">
                  {firstDecision && (firstDecision.order !== outcome.orderCases || firstDecision.called !== calledShops) ? "Replay: " : "Signed off: "}
                  {outcome.orderCases} cases{calledShops ? " (after calling shops)" : mode === "own_first" ? " (your own call first)" : " (without calling shops)"}
                </span>
              </div>
              <h3>{outcome.headline}</h3>
              <p>{outcome.summary}</p>

              <div className="depot-stats">
                <div className="depot-stat">
                  <span className="rl">Ordered</span>
                  <span className="rv">{outcome.orderCases}</span>
                  <span className="rs">cases signed off</span>
                </div>
                <div className="depot-stat">
                  <span className="rl">Spare stock</span>
                  <span className="rv">+{outcome.reserveCases}</span>
                  <span className="rs">in depot reserve</span>
                </div>
                <div className={`depot-stat ${outcome.shortfallCases > 0 ? "amber" : ""}`}>
                  <span className="rl">Weekend demand</span>
                  <span className="rv">{outcome.demandCases}</span>
                  <span className="rs">
                    {outcome.shortfallCases > 0
                      ? `${outcome.shortfallCases} cases short`
                      : outcome.surplusCases > 0
                        ? `${outcome.surplusCases} extra cases`
                        : "covered"}
                  </span>
                </div>
              </div>

              {calledShops ? <p className="depot-caveat-inline">{outcome.callCaveat}</p> : null}
            </div>

            <div className="depot-conditions">
              <p className="depot-cond-intro">
                Change the three conditions below to see why the decision alone does not determine what shoppers see:
              </p>

              <div className="depot-cond-row">
                <span className="depot-cond-label">Weekend demand</span>
                <div className="seg-ctl" role="group" aria-label="Weekend demand">
                  <button
                    type="button"
                    aria-pressed={conditions.demand === "steady"}
                    onClick={() => setConditions((c) => ({ ...c, demand: "steady" }))}
                  >
                    Holds steady (240)
                  </button>
                  <button
                    type="button"
                    aria-pressed={conditions.demand === "drops"}
                    onClick={() => setConditions((c) => ({ ...c, demand: "drops" }))}
                  >
                    Drops as forecast (180)
                  </button>
                </div>
              </div>

              <div className="depot-cond-row">
                <span className="depot-cond-label">Depot spare stock</span>
                <div className="seg-ctl" role="group" aria-label="Depot spare stock">
                  <button
                    type="button"
                    aria-pressed={conditions.reserve === "limited"}
                    onClick={() => setConditions((c) => ({ ...c, reserve: "limited" }))}
                  >
                    Limited (+10)
                  </button>
                  <button
                    type="button"
                    aria-pressed={conditions.reserve === "buffer"}
                    onClick={() => setConditions((c) => ({ ...c, reserve: "buffer" }))}
                  >
                    Buffer available (+60)
                  </button>
                </div>
              </div>

              <div className="depot-cond-row">
                <span className="depot-cond-label">Next delivery</span>
                <div className="seg-ctl" role="group" aria-label="Next delivery timing">
                  <button
                    type="button"
                    aria-pressed={conditions.delivery === "monday"}
                    onClick={() => setConditions((c) => ({ ...c, delivery: "monday" }))}
                  >
                    Scheduled Monday
                  </button>
                  <button
                    type="button"
                    aria-pressed={conditions.delivery === "sunday_extra"}
                    onClick={() => setConditions((c) => ({ ...c, delivery: "sunday_extra" }))}
                  >
                    Extra Sunday run
                  </button>
                </div>
              </div>
            </div>

            <div className="depot-actions">
              {mode === "own_first" ? (
                <button type="button" className="srcbtn" onClick={() => switchMode("ai_first")}>
                  Play again with the AI forecast on the desk →
                </button>
              ) : signedOrder === 180 ? (
                <button
                  type="button"
                  className="srcbtn"
                  onClick={() => {
                    setCalledShops(true);
                    setSignedOrder(240);
                  }}
                >
                  Compare: call shops and amend to 240 →
                </button>
              ) : (
                <button
                  type="button"
                  className="srcbtn"
                  onClick={approveSmallerDirectly}
                >
                  Compare: approve 180 cases directly →
                </button>
              )}
              <button type="button" className="srcbtn" onClick={reset}>
                Reset exercise
              </button>
            </div>

            <dl className="depot-takeaways" aria-label="What this exercise shows">
              <div>
                <dt>Who made the decision</dt>
                <dd>
                  The depot manager. The suggested order came from the depot's own ordering tool, and the manager could approve it or change it.
                </dd>
              </div>
              <div>
                <dt>What the research found</dt>
                <dd>
                  <p>This exercise draws on two experiments. Neither took place in a depot or a shop.</p>
                  <p>
                    In the first, business consultants worked on a case with one right answer: which of a company's brands to focus on. Those who could use GPT-4 picked the right brand less often than those working without it. On other tasks in the same experiment, GPT-4 helped them.
                  </p>
                  <p>
                    In the second, people choosing ingredients for meals were shown advice from a pretend AI. When the advice was wrong, some people followed it anyway. Fewer did when the screen made them think the choice through for themselves.
                  </p>
                  <p>Neither study measured food supplies or shortages.</p>
                </dd>
              </div>
              <div>
                <dt>Where this could be stopped</dt>
                <dd>
                  Before sign-off: checking recent shop orders, calling the shops, or prompting independent judgement before showing a recommendation. After sign-off: depot buffer stock or an extra delivery window.
                </dd>
              </div>
            </dl>
            <details className="depot-compare">
              <summary>Two ways a shop can run short</summary>
              {CONSEQUENCES.food.stories.map(story => <p key={story.routeId}>{story.summary}</p>)}
              <a href={withBase("risks/someone-gets-in/")}>Read the food retail precedent in Risk 01 →</a>
            </details>
          </section>
        ) : null}
      </div>
    </div>
  );
}
