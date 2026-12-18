import { useCallback, useEffect, useRef, useState } from "react";
import { ApiProblem, getReview, retryMistake, saveDecision, type LiveReview as Live } from "./api";
import type { Decision } from "./review";
import { NextList } from "./NextList";
import { ReviewScreen } from "./ReviewScreen";

/** A real review. Its id is in the address, so a refresh opens it again. */
export function LiveReview({ id, next, go }: { id: string; next: boolean; go: (to: string) => void }) {
  const [live, setLive] = useState<Live | null>(null);
  const [gone, setGone] = useState("");
  const [problem, setProblem] = useState("");
  const [round, setRound] = useState(0);
  // Decisions made here win over what the server says, until the page is opened again.
  const [mine, setMine] = useState<Record<string, Decision | null>>({});
  const saves = useRef(Promise.resolve());

  useEffect(() => {
    let timer = 0;
    let stopped = false;
    const ask = async () => {
      let again = true;
      try {
        const next = await getReview(id);
        if (stopped) return;
        setLive(next);
        setProblem("");
        again = next.status === "preparing" || next.status === "checking";
      } catch (e) {
        if (stopped) return;
        if (e instanceof ApiProblem && e.status === 404) { setGone(e.message); return; }
        setProblem("We cannot reach the server. Trying again…");
      }
      if (again) timer = window.setTimeout(ask, 2000);
    };
    void ask();
    return () => { stopped = true; clearTimeout(timer); };
  }, [id, round]);

  const onDecide = useCallback((key: string, decision: Decision | null) => {
    setMine((m) => ({ ...m, [key]: decision }));
    const extra = key.startsWith("x");
    const item = extra ? key.slice(1) : live?.review.mistakes.find((m) => String(m.id) === key)?.saveId;
    if (!item) return;
    // One after another, so an undo cannot arrive before the decision it undoes.
    saves.current = saves.current.then(() => saveDecision(id, extra ? "extras" : "mistakes", item, decision)).then(
      () => setProblem(""),
      () => {
        setMine(({ [key]: _, ...rest }) => rest);
        setProblem("Your last decision was not saved. Please choose again.");
      },
    );
  }, [id, live]);

  const onRetry = async (item: string) => {
    try {
      await retryMistake(id, item);
    } catch (e) {
      setProblem((e as Error).message);
    }
    setRound((n) => n + 1);
  };

  if (gone) return <Message title={gone} text="Check the address, or start a new check." />;
  if (!live) return <Message title={problem || "Opening the review…"} />;
  if (live.status === "failed") return <Message title="This check could not finish" text={live.error ?? "Please start again."} />;
  if (live.status === "preparing") {
    return <Message title="Reading your correction list…" text="We are finding each correction in it. You can leave this page open, or come back to this address later." busy />;
  }
  const decisions: Record<string, Decision> = {};
  for (const [key, d] of Object.entries({ ...live.decisions, ...mine })) if (d) decisions[key] = d;
  const checking = live.status === "checking";
  if (next) {
    return <NextList review={live.review} decisions={decisions} checking={checking} problem={problem}
      saveKey={`resubmittal-check:list:${id}`} onBack={() => go(`/r/${id}`)} />;
  }
  return (
    <ReviewScreen review={live.review} checking={checking} decisions={decisions} problem={problem}
      onNext={() => go(`/r/${id}/next`)} onDecide={onDecide} onRetry={onRetry} footnote="The drawings are deleted after 7 days." />
  );
}

function Message({ title, text, busy }: { title: string; text?: string; busy?: boolean }) {
  return (
    <div className="start">
      <header className="top"><h1><a href="/">Resubmittal Check</a></h1></header>
      <main className="message" role="status">
        <h2>{title}</h2>
        {text && <p>{text}</p>}
        {busy ? <progress aria-label="Working" /> : text && <p><a href="/">Start a new check</a></p>}
      </main>
    </div>
  );
}
