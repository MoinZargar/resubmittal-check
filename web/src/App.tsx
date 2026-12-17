import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DrawingPane, viewOf } from "./DrawingPane";
import { clampScale, type View } from "./pdf";
import { StartScreen } from "./StartScreen";
import { ANSWERS, answerInfo, type Answer, type Decision, type Review } from "./review";

const SAVE_KEY = "resubmittal-check:sample-decisions";
const START: View = { page: 2, x: 1296, y: 864, scale: 0.2 };
type Side = "old" | "new";

function Tag({ answer }: { answer: Answer }) {
  const { label, icon } = answerInfo(answer);
  return (
    <span className={`tag ${answer}`}>
      <svg viewBox="0 0 16 16" aria-hidden><path d={icon} /></svg>{label}
    </span>
  );
}

/** Two addresses for now: / to start and /sample for the sample review. */
export function App() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const back = () => setPath(location.pathname);
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  const go = (to: string) => { history.pushState(null, "", to); setPath(to); };
  return path === "/sample" ? <SampleReview /> : <StartScreen onSample={() => go("/sample")} />;
}

function SampleReview() {
  const [review, setReview] = useState<Review | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    fetch("/sample/review.json").then((r) => (r.ok ? r.json() : Promise.reject())).then(setReview, () => setFailed(true));
  }, []);
  if (failed) return <p className="full">The review did not load. Refresh the page to try again.</p>;
  if (!review) return <p className="full">Opening the review…</p>;
  return <ReviewScreen review={review} />;
}

function ReviewScreen({ review }: { review: Review }) {
  const mistakes = useMemo(() => {
    const rank = (a: Answer) => ANSWERS.findIndex((x) => x.key === a);
    return [...review.mistakes].sort((a, b) => rank(a.answer) - rank(b.answer) || a.id - b.id);
  }, [review]);
  const [tab, setTab] = useState<"mistakes" | "extra">("mistakes");
  const [filter, setFilter] = useState<Answer | null>(null);
  const [selected, setSelected] = useState(mistakes[0]!.id);
  const [extraAt, setExtraAt] = useState(0);
  const [laidOver, setLaidOver] = useState(false);
  const [linked, setLinked] = useState(true);
  const [decisions, setDecisions] = useState<Record<string, Decision>>(() => {
    try { return JSON.parse(localStorage.getItem(SAVE_KEY) ?? "{}"); } catch { return {}; }
  });
  useEffect(() => {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(decisions)); } catch { /* private browsing */ }
  }, [decisions]);

  const shown = filter ? mistakes.filter((m) => m.answer === filter) : mistakes;
  const item = mistakes.find((m) => m.id === selected)!;
  const extra = review.extra[extraAt] ?? null;
  const proofs = tab === "extra" ? extra : item;
  // Extra changes are decided too. Their saved names start with x.
  const ids = tab === "extra" ? review.extra.map((_, i) => `x${i}`) : shown.map((m) => String(m.id));
  const current = tab === "extra" ? `x${extraAt}` : String(selected);
  const pick = (id: string) => (id.startsWith("x") ? setExtraAt(Number(id.slice(1))) : setSelected(Number(id)));
  const total = mistakes.length + review.extra.length;
  const decided = [...mistakes.map((m) => m.id), ...review.extra.map((_, i) => `x${i}`)].filter((id) => decisions[id]).length;
  const decision = decisions[current];

  const paneSize = useRef({ w: 520, h: 500 });
  const onSize = (w: number, h: number) => { paneSize.current = { w, h }; };
  const [views, setViews] = useState<Record<Side, View>>({ old: START, new: START });
  const goToProof = useCallback(() => {
    const { w, h } = paneSize.current;
    setViews({
      old: viewOf(proofs?.old ?? proofs?.new ?? null, w, h),
      new: viewOf(proofs?.new ?? proofs?.old ?? null, w, h),
    });
  }, [proofs]);
  useEffect(goToProof, [goToProof, laidOver]);

  const moveFrom = (side: Side) => (change: (v: View) => View) =>
    setViews((both) => {
      const from = both[side];
      const to = change(from);
      if (!linked) return { ...both, [side]: to };
      const other = side === "old" ? "new" : "old";
      const o = both[other];
      const follow = { ...o, scale: clampScale(o.scale * (to.scale / from.scale)), x: o.x + to.x - from.x, y: o.y + to.y - from.y };
      return { ...both, [side]: to, [other]: follow };
    });
  const eachView = (change: (v: View) => View) => setViews((v) => ({ old: change(v.old), new: change(v.new) }));
  const zoom = (f: number) => eachView((v) => ({ ...v, scale: clampScale(v.scale * f) }));
  const wholePage = () => eachView((v) => ({ ...viewOf(null, paneSize.current.w, paneSize.current.h), page: v.page }));

  const decide = (d: Decision) => {
    if (!proofs) return;
    const next = { ...decisions, [current]: d };
    setDecisions(next);
    const at = ids.indexOf(current);
    const open = [...ids.slice(at + 1), ...ids.slice(0, at)].find((id) => !next[id]);
    if (open) pick(open);
  };
  const undo = () => setDecisions(({ [current]: _, ...rest }) => rest);

  const onKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    const letter = e.key.toLowerCase();
    if (step) {
      e.preventDefault();
      const to = ids[ids.indexOf(current) + step];
      if (to) pick(to);
    } else if (e.repeat) return;
    else if (letter === "a") decide("accepted");
    else if (letter === "r") decide("rejected");
    else if (letter === "u") undo();
  };
  const keyRef = useRef(onKey);
  keyRef.current = onKey;
  useEffect(() => {
    const listen = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);
  useEffect(() => { document.getElementById(`m${selected}`)?.scrollIntoView({ block: "nearest" }); }, [selected]);

  const pickFilter = (a: Answer | null) => {
    setFilter(a);
    const list = a ? mistakes.filter((m) => m.answer === a) : mistakes;
    if (!list.some((m) => m.id === selected) && list[0]) setSelected(list[0].id);
  };
  const noteFor = (side: Side) => {
    if (!proofs || proofs[side]) return undefined;
    return proofs[side === "old" ? "new" : "old"]
      ? `Nothing found in the ${side} drawing. Showing the same place.`
      : "No exact place found. Showing the whole floor plan.";
  };

  const buttons = (acceptMeans: string) => (
    <div className="decide">
      <button className="accept" aria-pressed={decision === "accepted"} onClick={() => decide("accepted")}>
        <span>Accept <kbd>A</kbd></span><small>{acceptMeans}</small>
      </button>
      <button className="reject" aria-pressed={decision === "rejected"} onClick={() => decide("rejected")}>
        <span>Reject <kbd>R</kbd></span><small>Put in next letter</small>
      </button>
    </div>
  );

  return (
    <div className="app">
      <header className="top">
        <h1><a href="/">Resubmittal Check</a></h1>
        <span className="project">{review.project}</span>
        <span className="progress">
          <progress max={total} value={decided} aria-label="Items decided" />
          {decided} of {total} decided
        </span>
      </header>

      <aside className="side">
        <div className="tabs">
          <button aria-pressed={tab === "mistakes"} onClick={() => setTab("mistakes")}>Mistakes <b>{mistakes.length}</b></button>
          <button aria-pressed={tab === "extra"} onClick={() => setTab("extra")}>Extra changes <b>{review.extra.length}</b></button>
        </div>
        {tab === "mistakes" ? (
          <>
            <div className="filters" role="group" aria-label="Show only">
              {ANSWERS.map((a) => {
                const n = mistakes.filter((m) => m.answer === a.key).length;
                return (
                  <button key={a.key} className={a.key} aria-pressed={filter === a.key} disabled={!n}
                    onClick={() => pickFilter(filter === a.key ? null : a.key)}>
                    <b>{n}</b> {a.label}
                  </button>
                );
              })}
            </div>
            <ol className="list">
              {shown.map((m) => (
                <li key={m.id} id={`m${m.id}`}>
                  <button className="row" aria-current={m.id === selected} onClick={() => setSelected(m.id)}>
                    <span className="no">{m.id}</span>
                    <span>{m.text}</span>
                    {m.old && m.new && m.old.value.length + m.new.value.length < 24 && (
                      <span className="line">{m.old.value === m.new.value ? `${m.new.value}, unchanged` : `${m.old.value} to ${m.new.value}`}</span>
                    )}
                    <span className="line">
                      <Tag answer={m.answer} />
                      {decisions[m.id] && <span className="done">{decisions[m.id] === "accepted" ? "Accepted" : "Rejected"}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </>
        ) : (
          <>
            <p className="hint">The designer also changed these. They were not on your list.</p>
            <ol className="list">
              {review.extra.map((x, i) => (
                <li key={i}>
                  <button className="row" aria-current={i === extraAt} onClick={() => setExtraAt(i)}>
                    <span className="no">{i + 1}</span>
                    <span>{x.title}</span>
                    <span className="line">
                      Page {(x.new ?? x.old)?.page}
                      {decisions[`x${i}`] && <span className="done">{decisions[`x${i}`] === "accepted" ? "Accepted" : "Rejected"}</span>}
                    </span>
                  </button>
                </li>
              ))}
              {!review.extra.length && <li className="hint">No other text changes found.</li>}
            </ol>
          </>
        )}
      </aside>

      <main className="work">
        {tab === "mistakes" ? (
          <section className="finding" aria-live="polite">
            <div className="said">
              <h2>{item.text}</h2>
              <p><Tag answer={item.answer} /> {item.reason}</p>
            </div>
            <dl>
              <div><dt>Old</dt><dd>{item.old?.value ?? "None found"}</dd></div>
              <div><dt>New</dt><dd>{item.new?.value ?? "None found"}</dd></div>
            </dl>
            {buttons("Close this item")}
          </section>
        ) : (
          <section className="finding">
            <div className="said">
              <h2>{extra?.title ?? "No extra changes"}</h2>
              {extra && <p>{extra.detail} This was not on your list of mistakes.</p>}
            </div>
            {extra && (
              <dl>
                <div><dt>Old</dt><dd>{extra.old?.value ?? "None"}</dd></div>
                <div><dt>New</dt><dd>{extra.new?.value ?? "None"}</dd></div>
              </dl>
            )}
            {extra && buttons("This change is fine")}
          </section>
        )}

        <div className="tools">
          <div className="group">
            <button onClick={() => zoom(1 / 1.35)} aria-label="Zoom out">−</button>
            <button onClick={() => zoom(1.35)} aria-label="Zoom in">+</button>
            <button onClick={goToProof}>Back to the place</button>
            <button onClick={wholePage}>Whole page</button>
          </div>
          {tab === "extra"
            ? (
              <div className="group">
                {laidOver && <p className="legend"><i className="old" /> Old only <i className="new" /> New only <i className="both" /> Same in both</p>}
                <button aria-pressed={!laidOver} onClick={() => setLaidOver(false)}>Side by side</button>
                <button aria-pressed={laidOver} onClick={() => setLaidOver(true)}>On top of each other</button>
              </div>
            )
            : <label><input type="checkbox" checked={linked} onChange={(e) => setLinked(e.target.checked)} /> Move both drawings together</label>}
        </div>

        <div className="panes">
          {tab === "extra" && laidOver ? (
            <DrawingPane key="both" label="Old and new" urls={[review.oldPdf, review.newPdf]} view={views.new}
              proof={extra?.new ?? extra?.old ?? null} onMove={moveFrom("new")} onSize={onSize} />
          ) : (
            (["old", "new"] as const).map((side) => (
              <DrawingPane key={side} label={side === "old" ? "Old drawing" : "New drawing"}
                urls={[side === "old" ? review.oldPdf : review.newPdf]} view={views[side]}
                proof={proofs?.[side] ?? null} note={noteFor(side)} onMove={moveFrom(side)} onSize={onSize} />
            ))
          )}
        </div>

        <footer>
          <span><kbd>↑</kbd> <kbd>↓</kbd> move <kbd>A</kbd> accept <kbd>R</kbd> reject <kbd>U</kbd> undo</span>
          <span>Test sample based on a public LA County plan. Changed for testing. Not for construction.</span>
        </footer>
      </main>
    </div>
  );
}
