import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { clampScale, drawView, overlay, PAGE, type View } from "./pdf";
import type { Proof } from "./review";

interface Props {
  label: string;
  urls: string[]; // one drawing, or two to lay over each other
  view: View;
  proof: Proof | null;
  note?: string;
  onMove: (change: (v: View) => View) => void;
  onSize: (width: number, height: number) => void;
}

export function DrawingPane({ label, urls, view, proof, note, onMove, onSize }: Props) {
  const frame = useRef<HTMLDivElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const call = useRef({ onMove, onSize });
  call.current = { onMove, onSize };
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [drawn, setDrawn] = useState<View | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(true);
  const key = urls.join("|");

  useLayoutEffect(() => {
    const el = frame.current!;
    const measure = () => {
      setSize({ w: el.clientWidth, h: el.clientHeight });
      call.current.onSize(el.clientWidth, el.clientHeight);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  // Draw sharply once the view stops changing. Until then the last picture stays, moved and scaled.
  useEffect(() => {
    if (!size.w || !size.h) return;
    const stop = new AbortController();
    setBusy(true);
    const timer = setTimeout(async () => {
      try {
        const parts = await Promise.all(urls.map((u) => drawView(u, view, size.w, size.h, stop.signal)));
        if (stop.signal.aborted || parts.some((p) => !p)) return;
        holder.current!.replaceChildren(parts.length === 2 ? overlay(parts[0]!, parts[1]!) : parts[0]!);
        setDrawn(view);
        setFailed(false);
        setBusy(false);
      } catch {
        if (stop.signal.aborted) return;
        setFailed(true);
        setBusy(false);
      }
    }, drawn ? 90 : 0);
    return () => { clearTimeout(timer); stop.abort(); };
  }, [key, view, size, attempt]);

  useEffect(() => {
    const el = frame.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const dx = e.clientX - r.left - r.width / 2;
      const dy = e.clientY - r.top - r.height / 2;
      call.current.onMove((v) => {
        const scale = clampScale(v.scale * Math.exp(-e.deltaY * 0.0015));
        const k = 1 / v.scale - 1 / scale; // keep the point under the mouse still
        return { ...v, scale, x: v.x + dx * k, y: v.y + dy * k };
      });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  const last = useRef<{ x: number; y: number } | null>(null);
  const k = drawn ? view.scale / drawn.scale : 1;
  const samePage = drawn?.page === view.page;
  const transform = drawn && samePage
    ? `translate(${(drawn.x - view.x) * view.scale + (size.w / 2) * (1 - k)}px, ${(drawn.y - view.y) * view.scale + (size.h / 2) * (1 - k)}px) scale(${k})`
    : undefined;
  const box = proof?.page === view.page ? proof.box : null;

  return (
    <section className="pane" aria-label={`${label}, page ${view.page}`}>
      <header>
        <strong>{label}</strong>
        <span>Page {view.page}</span>
        <span className="busy" aria-hidden>{busy && !failed ? "Drawing…" : ""}</span>
      </header>
      <div
        ref={frame}
        className="frame"
        onPointerDown={(e) => {
          if ((e.target as Element).closest("button")) return;
          last.current = { x: e.clientX, y: e.clientY };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!last.current) return;
          const dx = e.clientX - last.current.x;
          const dy = e.clientY - last.current.y;
          last.current = { x: e.clientX, y: e.clientY };
          onMove((v) => ({ ...v, x: v.x - dx / v.scale, y: v.y - dy / v.scale }));
        }}
        onPointerUp={() => (last.current = null)}
        onPointerCancel={() => (last.current = null)}
      >
        <div ref={holder} className={samePage ? "picture" : "picture stale"} style={{ transform }} />
        {box && (
          <div
            className="box"
            style={{
              left: (box[0] - view.x) * view.scale + size.w / 2 - 6,
              top: (box[1] - view.y) * view.scale + size.h / 2 - 5,
              width: (box[2] - box[0]) * view.scale + 12,
              height: (box[3] - box[1]) * view.scale + 10,
            }}
          />
        )}
        {note && <p className="pane-note">{note}</p>}
        {failed && (
          <div className="pane-error" role="alert">
            <p>This drawing did not load.</p>
            <button onClick={() => { setFailed(false); setAttempt((n) => n + 1); }}>Try again</button>
          </div>
        )}
      </div>
    </section>
  );
}

/** Centre a proof box with enough around it to see where it is. */
export function viewOf(proof: Proof | null, w: number, h: number): View {
  if (!proof) {
    return { page: 2, x: PAGE.width / 2, y: PAGE.height / 2, scale: Math.min(w / PAGE.width, h / PAGE.height) * 0.97 };
  }
  const [l, t, r, b] = proof.box;
  const scale = Math.min(Math.max(w / 430, 19 / (b - t)), (w * 0.7) / (r - l), 4);
  return { page: proof.page, x: (l + r) / 2, y: (t + b) / 2, scale };
}
