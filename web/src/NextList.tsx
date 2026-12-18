import { useEffect, useRef, useState } from "react";
import { openItems, writeList } from "./openItems";
import type { Decision, Review } from "./review";

interface Props {
  review: Review;
  decisions: Record<string, Decision>;
  /** Where the officer's edits are kept in this browser. */
  saveKey: string;
  checking?: boolean;
  problem?: string;
  onBack: () => void;
}
interface Draft { from: string; text: string }

function loadDraft(key: string): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(key) ?? "null");
    return typeof d?.from === "string" && typeof d.text === "string" ? d : null;
  } catch {
    return null;
  }
}

/** The next correction list: still open items as text the officer can edit, copy and download. */
export function NextList({ review, decisions, saveKey, checking, problem, onBack }: Props) {
  const { count, undecided } = openItems(review, decisions);
  const fresh = writeList(review, decisions);
  const [draft, setDraft] = useState(() => loadDraft(saveKey));
  const edited = draft && draft.text !== draft.from ? draft : null;
  const text = edited?.text ?? fresh;
  const outdated = !!edited && edited.from !== fresh;
  const [said, setSaid] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);

  const save = (next: Draft | null) => {
    setDraft(next);
    setSaid("");
    try {
      if (next) localStorage.setItem(saveKey, JSON.stringify(next));
      else localStorage.removeItem(saveKey);
    } catch { /* private browsing */ }
  };
  useEffect(() => { scrollTo(0, 0); }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setSaid("Copied.");
    } catch {
      area.current?.select();
      setSaid("Press Ctrl+C to copy the selected text.");
    }
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${`correction list ${review.project}`.replace(/[^\w -]+/g, " ").trim()}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setSaid("Downloaded.");
  };

  return (
    <div className="start">
      <header className="top">
        <h1><a href="/">Resubmittal Check</a></h1>
        <span className="project">{review.project}</span>
      </header>
      {problem && <p className="problem" role="alert">{problem}</p>}
      <main className="next">
        <button className="back" onClick={onBack}>← Back to the review</button>
        <h2>Next correction list</h2>
        {checking && <p className="notice">Some corrections are still being checked. This list is not complete yet.</p>}
        {!checking && undecided > 0 && (
          <p className="notice">You have not decided on {undecided} {undecided === 1 ? "item" : "items"} yet. {undecided === 1 ? "It is" : "They are"} not in this list.</p>
        )}
        {count || edited ? (
          <>
            <p>{count === 1 ? "1 item is" : `${count} items are`} still open. You can change any word before you send it to the applicant.</p>
            {outdated && (
              <p className="notice" role="status">
                Your decisions changed after you edited this text.
                <button onClick={() => save(null)}>Write it again</button>
              </p>
            )}
            <textarea ref={area} aria-label="Next correction list" value={text} spellCheck
              onChange={(e) => save({ from: edited?.from ?? fresh, text: e.target.value })} />
            <div className="send">
              <button className="primary" onClick={copy}>Copy</button>
              <button className="second" onClick={download}>Download</button>
              {edited && !outdated && <button className="second" onClick={() => save(null)}>Undo my edits</button>}
              <p role="status">{said}</p>
            </div>
          </>
        ) : (
          <p>{undecided || checking ? "Items you reject will appear here." : "Nothing is still open. You accepted every item."}</p>
        )}
      </main>
    </div>
  );
}
