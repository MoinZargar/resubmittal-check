import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DrawingPane, viewOf } from "./DrawingPane";
import { clampScale, pageSizes, type PageSize, type View } from "./pdf";
import { openItems } from "./openItems";
import { ANSWERS, answerInfo, type Answer, type Decision, type Mistake, type Review } from "./review";

const START: View = { page: 1, x: 0, y: 0, scale: 0.2 };
type Side = "old" | "new";
const TOO_MANY = "These drawings are very different, so we cannot list the extra changes.";

function Tag({ mistake: { answer, status } }: { mistake: Mistake }) {
  if (!answer) return <span className={`tag ${status}`}>{status === "failed" ? "Couldn't check" : "Checking…"}</span>;
  const { label, icon } = answerInfo(answer);
  return (
    <span className={`tag ${answer}`}>
      <svg viewBox="0 0 16 16" aria-hidden><path d={icon} /></svg>{label}
    </span>
  );
}

/** The page most proofs are on. It is nearly always the floor plan. */
function mainPage(review: Review): number {
  const count = new Map<number, number>();
  for (const x of [...review.mistakes, ...review.extra]) {
    const page = (x.new ?? x.old)?.page;
    if (page) count.set(page, (count.get(page) ?? 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 1;
}

interface Props {
  review: Review;
  /** Some mistakes are still being checked. */
  checking?: boolean;
  decisions: Record<string, Decision>;
  problem?: string;
  footnote: string;
  onDecide: (key: string, decision: Decision | null) => void;
  onRetry?: (saveId: string) => void;
  onNext: () => void;
}

export function ReviewScreen({ review, checking = false, decisions, problem, footnote, onDecide, onRetry, onNext }: Props) {
  const mistakes = useMemo(() => {
    // Keep the order of the letter while answers arrive, so the list does not jump. A failed check comes first.
    const rank = (m: Mistake) => (checking ? 0 : ANSWERS.findIndex((x) => x.key === m.answer));
    return [...review.mistakes].sort((a, b) => rank(a) - rank(b) || a.id - b.id);
  }, [review, checking]);
  const [tab, setTab] = useState<"mistakes" | "extra">("mistakes");
  const [filter, setFilter] = useState<Answer | null>(null);
  const [selected, setSelected] = useState(mistakes[0]!.id);
  const [extraAt, setExtraAt] = useState(0);
  const [laidOver, setLaidOver] = useState(false);
  const [linked, setLinked] = useState(true);

  const shown = filter ? mistakes.filter((m) => m.answer === filter) : mistakes;
  const item = mistakes.find((m) => m.id === selected)!;
  const extra = review.extra[extraAt] ?? null;
  const proofs = tab === "extra" ? extra : item;
  // Extra changes are decided too. Their ids start with x.
  const ids = tab === "extra" ? review.extra.map((x) => x.id) : shown.map((m) => String(m.id));
  const current = tab === "extra" ? extra?.id ?? "" : String(selected);
  const pick = (id: string) => (id.startsWith("x") ? setExtraAt(review.extra.findIndex((x) => x.id === id)) : setSelected(Number(id)));
  // Only an answer can be accepted or rejected.
  const hasAnswer = (id: string) => id.startsWith("x") || !!mistakes.find((m) => String(m.id) === id)?.answer;
  const all = [...mistakes.filter((m) => m.answer).map((m) => String(m.id)), ...review.extra.map((x) => x.id)];
  const total = all.length;
  const decided = all.filter((id) => decisions[id]).length;
  const checked = mistakes.filter((m) => m.status !== "queued").length;
  const decision = decisions[current];

  const paneSize = useRef({ w: 520, h: 500 });
  const onSize = (w: number, h: number) => { paneSize.current = { w, h }; };
  const [views, setViews] = useState<Record<Side, View>>({ old: START, new: START });
  const [sizes, setSizes] = useState<Record<Side, PageSize[] | null>>({ old: null, new: null });
  useEffect(() => {
    let stopped = false;
    for (const side of ["old", "new"] as const) {
      // If it does not load, the drawing itself shows the error and a button.
      pageSizes(side === "old" ? review.oldPdf : review.newPdf).then((s) => { if (!stopped) setSizes((v) => ({ ...v, [side]: s })); }, () => {});
    }
    return () => { stopped = true; };
  }, [review.oldPdf, review.newPdf]);

  // New answers arrive every two seconds. Only move the drawings when the chosen place really changed.
  const places = JSON.stringify([current, proofs?.old ?? null, proofs?.new ?? null]);
  const main = proofs?.old || proofs?.new ? 0 : mainPage(review);
  const hasPage = (side: Side, page: number) => !sizes[side] || page <= sizes[side].length;
  const goToProof = useCallback(() => {
    const { w, h } = paneSize.current;
    const [, before, after] = JSON.parse(places) as [string, Mistake["old"], Mistake["new"]];
    const show = (side: Side, place: Mistake["old"]): View => {
      const list = sizes[side];
      if (place && (!list || place.page <= list.length)) return viewOf(place, w, h);
      const page = Math.min(main || place?.page || 1, list?.length ?? 1);
      return wholeOf(page, list?.[page - 1], w, h);
    };
    setViews({ old: show("old", before ?? after), new: show("new", after ?? before) });
  }, [places, sizes, main]);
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
  const wholePage = () => setViews((v) => {
    const { w, h } = paneSize.current;
    return { old: wholeOf(v.old.page, sizes.old?.[v.old.page - 1], w, h), new: wholeOf(v.new.page, sizes.new?.[v.new.page - 1], w, h) };
  });

  const decide = (d: Decision) => {
    if (!proofs || !hasAnswer(current)) return;
    onDecide(current, d);
    const at = ids.indexOf(current);
    const open = [...ids.slice(at + 1), ...ids.slice(0, at)].find((id) => !decisions[id] && hasAnswer(id));
    if (open) pick(open);
  };
  const undo = () => { if (decisions[current]) onDecide(current, null); };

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
    if (tab === "mistakes" && !item.answer) return undefined;
    const page = (proofs.old ?? proofs.new)?.page;
    if (page && !hasPage(side, page)) return `The ${side} drawing has no page ${page}.`;
    return proofs[side === "old" ? "new" : "old"]
      ? `Nothing found in the ${side} drawing. Showing the same place.`
      : "No exact place found. Showing the whole page.";
  };

  const buttons = (acceptMeans: string) => (
    <div className="decide">
      <button className="accept" aria-pressed={decision === "accepted"} onClick={() => decide("accepted")}>
        <span>Accept <kbd>A</kbd></span><small>{acceptMeans}</small>
      </button>
      <button className="reject" aria-pressed={decision === "rejected"} onClick={() => decide("rejected")}>
        <span>Reject <kbd>R</kbd></span><small>Add to next list</small>
      </button>
    </div>
  );

  return (
    <div className="app">
      <header className="top">
        <h1><a href="/">Resubmittal Check</a></h1>
        <span className="project">{review.project}</span>
        <span className="progress">
          {checking
            ? <><progress max={mistakes.length} value={checked} aria-label="Corrections checked" /> {checked} of {mistakes.length} checked</>
            : <><progress max={total} value={decided} aria-label="Items decided" /> {decided} of {total} decided</>}
        </span>
        <button className={`to-next${!checking && total > 0 && decided === total ? " ready" : ""}`} onClick={onNext}>
          Next correction list <b>{openItems(review, decisions).count}</b>
        </button>
      </header>

      {problem && <p className="problem" role="alert">{problem}</p>}

      <aside className="side">
        <div className="tabs">
          <button aria-pressed={tab === "mistakes"} onClick={() => setTab("mistakes")}>Corrections <b>{mistakes.length}</b></button>
          <button aria-pressed={tab === "extra"} onClick={() => setTab("extra")}>Extra changes <b>{review.tooManyChanges ? "" : review.extra.length}</b></button>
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
                      <Tag mistake={m} />
                      {decisions[m.id] && <span className="done">{decisions[m.id] === "accepted" ? "Accepted" : "Rejected"}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </>
        ) : (
          <>
            {!checking && review.extra.length > 0 && <p className="hint">The applicant also changed these. They were not on your correction list.</p>}
            <ol className="list">
              {review.extra.map((x, i) => (
                <li key={x.id}>
                  <button className="row" aria-current={i === extraAt} onClick={() => setExtraAt(i)}>
                    <span className="no">{i + 1}</span>
                    <span>{x.title}</span>
                    <span className="line">
                      Page {(x.new ?? x.old)?.page}
                      {decisions[x.id] && <span className="done">{decisions[x.id] === "accepted" ? "Accepted" : "Rejected"}</span>}
                    </span>
                  </button>
                </li>
              ))}
              {!review.extra.length && <li className="hint">{checking ? "We look for these after all your corrections are checked." : review.tooManyChanges ? TOO_MANY : "No other text changes found."}</li>}
            </ol>
          </>
        )}
      </aside>

      <main className="work">
        {tab === "mistakes" ? (
          <section className="finding" aria-live="polite">
            <div className="said">
              <h2>{item.text}</h2>
              <p>
                <Tag mistake={item} />{" "}
                {item.answer ? item.reason : item.status === "failed" ? "Something went wrong on our side. Try it again, or check this one yourself." : "The answer will appear here."}
              </p>
            </div>
            {item.answer && (
              <dl>
                <div><dt>Old</dt><dd>{item.old?.value ?? "None found"}</dd></div>
                <div><dt>New</dt><dd>{item.new?.value ?? "None found"}</dd></div>
              </dl>
            )}
            {item.answer && buttons("Close this item")}
            {item.status === "failed" && onRetry && <button className="primary" onClick={() => onRetry(item.saveId!)}>Try again</button>}
          </section>
        ) : (
          <section className="finding">
            <div className="said">
              <h2>{extra?.title ?? (checking ? "Not ready yet" : review.tooManyChanges ? "Too many changes to list" : "No extra changes")}</h2>
              {extra && <p>{extra.detail} This was not on your correction list.</p>}
              {!extra && !checking && review.tooManyChanges && <p>{TOO_MANY}</p>}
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
          <span>{footnote}</span>
        </footer>
      </main>
    </div>
  );
}

/** The whole page. Until its size is known, guess a large drawing sheet. */
function wholeOf(page: number, size: PageSize | undefined, w: number, h: number): View {
  const { width, height } = size ?? { width: 2592, height: 1728 };
  return { page, x: width / 2, y: height / 2, scale: Math.min(w / width, h / height) * 0.97 };
}
