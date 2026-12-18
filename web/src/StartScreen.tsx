import { useRef, useState } from "react";
import { ApiProblem, createReview, sendDrawing, startReview } from "./api";
import { plainText } from "../../worker/src/core/pageText";
import { FileProblem, MAX_MB, readFile, type ReadFile } from "./readFile";

type Slot =
  | { state: "empty" }
  | { state: "reading"; name: string; done: number; total: number }
  | { state: "ready"; read: ReadFile }
  | { state: "problem"; name: string; message: string };

/** Read one chosen file. A newer choice replaces an older one that is still being read. */
function useSlot(onReady?: (read: ReadFile) => void) {
  const [slot, setSlot] = useState<Slot>({ state: "empty" });
  const turn = useRef(0);
  const choose = async (file: File) => {
    const mine = ++turn.current;
    const set = (s: Slot) => { if (mine === turn.current) setSlot(s); };
    set({ state: "reading", name: file.name, done: 0, total: 0 });
    try {
      const read = await readFile(file, (done, total) => set({ state: "reading", name: file.name, done, total }));
      if (mine !== turn.current) return;
      setSlot({ state: "ready", read });
      onReady?.(read);
    } catch (e) {
      const message = e instanceof FileProblem ? e.message : "This file could not be read. Try choosing it again.";
      set({ state: "problem", name: file.name, message });
    }
  };
  return { slot, choose };
}

function FilePicker({ title, slot, choose }: { title: string; slot: Slot; choose: (f: File) => void }) {
  const [over, setOver] = useState(false);
  return (
    <label
      className={`drop ${slot.state}${over ? " over" : ""}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) choose(f); }}
    >
      <input type="file" accept="application/pdf,.pdf"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) choose(f); }} />
      <strong>{title}</strong>
      <span aria-live="polite">
        {slot.state === "empty" && <>Drop a PDF here or <u>choose a file</u></>}
        {slot.state === "reading" && <>{slot.name}<br />{slot.total ? `Reading page ${Math.min(slot.done + 1, slot.total)} of ${slot.total}` : "Opening…"}</>}
        {slot.state === "ready" && <>{slot.read.name}<br /><b className="good">Ready, {slot.read.pages.length} {slot.read.pages.length === 1 ? "page" : "pages"}</b></>}
        {slot.state === "problem" && <>{slot.name}<br /><b className="bad">{slot.message}</b></>}
      </span>
    </label>
  );
}

export function StartScreen({ onSample, onReview }: { onSample: () => void; onReview: (id: string) => void }) {
  const [letter, setLetter] = useState("");
  const [tried, setTried] = useState(false);
  const before = useSlot();
  const after = useSlot();
  const letterFile = useSlot((read) => setLetter(plainText(read.pages)));
  const [over, setOver] = useState(false);

  const missing: string[] = [];
  if (before.slot.state !== "ready") missing.push(before.slot.state === "reading" ? "Wait for the old drawing to be read." : "Add the old drawing.");
  if (after.slot.state !== "ready") missing.push(after.slot.state === "reading" ? "Wait for the new drawing to be read." : "Add the new drawing.");
  if (before.slot.state === "ready" && after.slot.state === "ready" && before.slot.read.sha256 === after.slot.read.sha256) {
    missing.push("The old and new drawing are the same file. Choose a different one.");
  }
  if (!letter.trim()) missing.push("Add your correction list.");

  const [step, setStep] = useState("");
  const [problem, setProblem] = useState("");
  // If sending stops half way, the next try uses the same review and does not count as a new one.
  const begun = useRef<{ id: string; letter: string } | null>(null);
  const send = async () => {
    setTried(true);
    if (missing.length || step || before.slot.state !== "ready" || after.slot.state !== "ready") return;
    setProblem("");
    try {
      setStep("Starting…");
      if (begun.current?.letter !== letter) {
        begun.current = { id: (await createReview(after.slot.read.name.replace(/\.pdf$/i, ""), letter)).id, letter };
      }
      const { id } = begun.current!;
      setStep("Sending the old drawing…");
      await sendDrawing(id, "old", before.slot.read);
      setStep("Sending the new drawing…");
      await sendDrawing(id, "new", after.slot.read);
      await startReview(id);
      onReview(id);
    } catch (e) {
      if (e instanceof ApiProblem && (e.status === 404 || e.status === 409)) begun.current = null;
      setProblem(e instanceof ApiProblem ? e.message : "Something went wrong. Please try again.");
      setStep("");
    }
  };

  return (
    <div className="start">
      <header className="top"><h1>Resubmittal Check</h1></header>
      <main>
        <section className="intro">
          <div>
            <h2>Check if your corrections were made in the new drawings</h2>
            <p>For each correction you see the old value, the new value and the exact place in both drawings. You decide.</p>
          </div>
          <div className="try">
            <button className="primary" onClick={onSample}>Try sample</button>
            <small>A small house with 12 corrections</small>
          </div>
        </section>

        <form onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <h3>Check your own drawings</h3>
          <fieldset disabled={!!step}>
          <div className="drops">
            <FilePicker title="Old drawing" {...before} />
            <FilePicker title="New drawing" {...after} />
          </div>
          <div
            className={`letter${over ? " over" : ""}`}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              const f = e.dataTransfer.files[0];
              setOver(false);
              if (f) { e.preventDefault(); void letterFile.choose(f); }
            }}
          >
            <label htmlFor="letter"><strong>Correction list</strong></label>
            <label className="link">
              <input type="file" accept="application/pdf,.pdf"
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void letterFile.choose(f); }} />
              <u>Choose it as a PDF</u>
            </label>
            <textarea id="letter" rows={8} maxLength={50_000} value={letter} onChange={(e) => setLetter(e.target.value)}
              placeholder={"Paste your correction list here, for example:\n1. Window B is too small, min 5 sq ft.\n2. Add a smoke detector in the bedroom."} />
            {letterFile.slot.state === "reading" && <p>Reading {letterFile.slot.name}…</p>}
            {letterFile.slot.state === "problem" && <p className="bad" role="alert">{letterFile.slot.message}</p>}
          </div>
          </fieldset>
          <div className="send">
            <button className="primary" type="submit" disabled={!!step}>Check drawings</button>
            {step && <p role="status">{step}</p>}
            <div role="alert">
              {tried && missing.length > 0 && <ul className="bad">{missing.map((m) => <li key={m}>{m}</li>)}</ul>}
              {!missing.length && problem && <p className="bad">{problem}</p>}
            </div>
          </div>
          <p className="limits">PDF up to {MAX_MB} MB each. Scanned drawings do not work yet. Drawings are deleted after 7 days.</p>
        </form>
      </main>
    </div>
  );
}
