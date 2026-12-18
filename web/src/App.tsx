import { useEffect, useState } from "react";
import { LiveReview } from "./LiveReview";
import { ReviewScreen } from "./ReviewScreen";
import { StartScreen } from "./StartScreen";
import type { Decision, Review } from "./review";

/** Addresses: / to start, /sample for the sample, /r/<id> for a real review. */
export function App() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const back = () => setPath(location.pathname);
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  const go = (to: string) => { history.pushState(null, "", to); setPath(to); };
  const id = /^\/r\/([0-9a-f-]+)\/?$/.exec(path)?.[1];
  if (id) return <LiveReview key={id} id={id} />;
  return path === "/sample" ? <SampleReview /> : <StartScreen onSample={() => go("/sample")} onReview={(r) => go(`/r/${r}`)} />;
}

const SAVE_KEY = "resubmittal-check:sample-decisions";

/** The sample needs no server. Its decisions stay in this browser. */
function SampleReview() {
  const [review, setReview] = useState<Review | null>(null);
  const [failed, setFailed] = useState(false);
  const [decisions, setDecisions] = useState<Record<string, Decision>>(() => {
    try { return JSON.parse(localStorage.getItem(SAVE_KEY) ?? "{}"); } catch { return {}; }
  });
  useEffect(() => {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(decisions)); } catch { /* private browsing */ }
  }, [decisions]);
  useEffect(() => {
    fetch("/sample/review.json").then((r) => (r.ok ? r.json() : Promise.reject())).then(setReview, () => setFailed(true));
  }, []);
  if (failed) return <p className="full">The review did not load. Refresh the page to try again.</p>;
  if (!review) return <p className="full">Opening the review…</p>;
  return (
    <ReviewScreen review={review} decisions={decisions}
      onDecide={(key, d) => setDecisions(({ [key]: _, ...rest }) => (d ? { ...rest, [key]: d } : rest))}
      footnote="Test sample based on a public LA County plan. Changed for testing. Not for construction." />
  );
}
