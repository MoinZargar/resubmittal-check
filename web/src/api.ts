import type { Decision, Mistake, Proof, Review } from "./review";
import type { ReadFile } from "./readFile";

/** A problem to show the officer as it is. */
export class ApiProblem extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function call<T>(method: string, path: string, body?: BodyInit, headers?: HeadersInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/reviews${path}`, { method, body, headers });
  } catch {
    throw new ApiProblem("No connection. Check your internet and try again.", 0);
  }
  const reply = await res.json().catch(() => null) as (T & { error?: string }) | null;
  if (!res.ok || !reply) throw new ApiProblem(reply?.error ?? "Something went wrong. Please try again.", res.status);
  return reply;
}

type Officer = "waiting" | Decision;
interface Reply {
  project: string | null;
  status: LiveReview["status"];
  error: string | null;
  tooManyChanges: boolean;
  mistakes: { id: string; no: number; text: string; status: Mistake["status"]; answer: Mistake["answer"]; reason: string | null; old: Proof | null; new: Proof | null; officer: Officer }[];
  extras: { id: string; title: string; detail: string; old: Proof | null; new: Proof | null; officer: Officer }[];
}

export interface LiveReview {
  status: "preparing" | "checking" | "done" | "failed";
  error: string | null;
  review: Review;
  decisions: Record<string, Decision>;
}

export async function getReview(id: string): Promise<LiveReview> {
  const r = await call<Reply>("GET", `/${id}`);
  const decisions: Record<string, Decision> = {};
  for (const x of r.mistakes) if (x.officer !== "waiting") decisions[x.no] = x.officer;
  for (const x of r.extras) if (x.officer !== "waiting") decisions[`x${x.id}`] = x.officer;
  return {
    status: r.status,
    error: r.error,
    decisions,
    review: {
      project: r.project ?? "",
      tooManyChanges: r.tooManyChanges,
      oldPdf: `/api/reviews/${id}/files/old`,
      newPdf: `/api/reviews/${id}/files/new`,
      mistakes: r.mistakes.map((m) => ({ id: m.no, saveId: m.id, text: m.text, status: m.status, answer: m.answer, reason: m.reason ?? "", old: m.old, new: m.new })),
      extra: r.extras.map((x) => ({ id: `x${x.id}`, title: x.title, detail: x.detail, old: x.old, new: x.new })),
    },
  };
}

export const saveDecision = (id: string, list: "mistakes" | "extras", item: string, decision: Decision | null) =>
  call("PATCH", `/${id}/${list}/${item}`, JSON.stringify({ officer: decision ?? "waiting" }));

export const retryMistake = (id: string, item: string) => call("POST", `/${id}/mistakes/${item}/retry`);

export const createReview = (project: string, letter: string) =>
  call<{ id: string }>("POST", "", JSON.stringify({ project, letter }));

export async function sendDrawing(id: string, kind: "old" | "new", read: ReadFile): Promise<void> {
  await call("PUT", `/${id}/files/${kind}`, read.file, { "content-type": "application/pdf", "x-file-sha256": read.sha256 });
  await call("PUT", `/${id}/text/${kind}`, JSON.stringify(read.pages));
}

export const startReview = (id: string) => call("POST", `/${id}/start`);
