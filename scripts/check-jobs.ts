/** Test the API and the queue jobs with the local database, a fake queue and a fake Gemini. Free and repeatable. */
import { readFileSync } from "node:fs";
import pg from "pg";
import { readPdf } from "../worker/src/core/readPdf";
import type { Env } from "../worker/src/env";
import worker from "../worker/src/index";

const LOCAL_DB = "postgresql://app:app@localhost:5434/resubmittal_check";
const db = new pg.Client({ connectionString: LOCAL_DB });
await db.connect();

let bad = 0;
const ok = (name: string, pass: boolean, got?: unknown) => {
  if (!pass) bad++;
  console.log(`${pass ? "ok  " : "FAIL"} ${name}${pass ? "" : ` got ${JSON.stringify(got)}`}`);
};

const kv = new Map<string, ArrayBuffer | string>();
const jobs: { queue: string; body: unknown }[] = [];
const producer = (queue: string) => ({
  send: async (body: unknown) => void jobs.push({ queue, body }),
  sendBatch: async (list: { body: unknown }[]) => void jobs.push(...list.map((m) => ({ queue, body: m.body }))),
});
const env = {
  HYPERDRIVE: { connectionString: LOCAL_DB },
  FILES: {
    put: async (k: string, v: ArrayBuffer | string) => void kv.set(k, v),
    get: async (k: string, type: string) => {
      const v = kv.get(k);
      return v === undefined ? null : type === "json" ? JSON.parse(v as string) : new Response(v).body;
    },
  },
  PREPARE_Q: producer("resub-prepare-q"),
  CHECKS_Q: producer("resub-checks-q"),
  GEMINI_API_KEY: "fake", GEMINI_MODEL: `fake-${Date.now()}`, DAILY_REVIEWS: "100000",
} as unknown as Env;

// Fake Gemini: knows window B and door 2. `failures` says how many calls must fail first.
let calls = 0;
let failures = 0;
globalThis.fetch = (async (_url: unknown, init: { body: string }) => {
  calls++;
  if (failures > 0) { failures--; return new Response("busy", { status: 503 }); }
  const form = init.body.includes("Window B")
    ? { target: "window B", check_type: "number", conditions: [{ field: "area", min: 5, unit: "sq ft" }] }
    : { target: "door 2", check_type: "number", conditions: [{ field: "width", min: 32, unit: "in" }] };
  return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(form) }] } }] });
}) as typeof fetch;

/** Deliver one job like Cloudflare does: 1 try and 3 retries, then the dead letter queue. Without the waiting. */
async function deliver(job: { queue: string; body: unknown }): Promise<void> {
  for (let attempts = 1; attempts <= 4; attempts++) {
    let again = false;
    await worker.queue({ queue: job.queue, messages: [{ body: job.body, attempts, ack() {}, retry() { again = true; } }] } as never, env);
    if (!again) return;
  }
  if (job.queue.endsWith("-q")) await deliver({ queue: job.queue.replace(/-q$/, "-dlq"), body: job.body });
}
async function drain() { while (jobs.length) await deliver(jobs.shift()!); }

const call = async (method: string, path: string, body?: BodyInit) => {
  const res = await worker.fetch(new Request(`http://local/api/reviews${path}`, { method, body }) as never, env, {} as never);
  return { status: res.status, body: (await res.json()) as any };
};
const texts = Object.fromEntries(await Promise.all((["old", "new"] as const).map(async (k) =>
  [k, JSON.stringify((await readPdf(new Uint8Array(readFileSync(`samples/${k}.pdf`)))).pages)])));
const made: string[] = [];
async function start(letter: string, newText = texts.new): Promise<string> {
  const id = (await call("POST", "", JSON.stringify({ letter }))).body.id as string;
  made.push(id);
  for (const k of ["old", "new"]) {
    await call("PUT", `/${id}/files/${k}`, "%PDF-1.7 test");
    await call("PUT", `/${id}/text/${k}`, k === "new" ? newText : texts[k]);
  }
  await call("POST", `/${id}/start`);
  return id;
}
const LETTER = "1. Window B is too small, min 5 sq ft.\n2. Door 2 must be at least 2'-8\" wide.";
console.warn = () => {};

try {
  ok("empty letter refused", (await call("POST", "", "{}")).status === 400);
  const early = (await call("POST", "", JSON.stringify({ letter: LETTER }))).body.id;
  made.push(early);
  ok("start without drawings refused", (await call("POST", `/${early}/start`)).status === 409);
  ok("file that is not a PDF refused", (await call("PUT", `/${early}/files/old`, "hello")).status === 400);
  ok("text before the PDF refused", (await call("PUT", `/${early}/text/old`, texts.old)).status === 409);
  ok("broken text refused", (await call("PUT", `/${early}/text/old`, '[{"page":1}]')).status === 400);
  ok("unknown review is 404", (await call("GET", "/00000000-0000-0000-0000-000000000000")).status === 404);

  const id = await start(LETTER);
  await drain();
  let r = (await call("GET", `/${id}`)).body;
  ok("review is done", r.status === "done", r.status);
  ok("window B fixed, 4 to 18 sq ft", r.mistakes[0]?.answer === "fixed" && r.mistakes[0].old.value === "4 sq ft" && r.mistakes[0].new.value === "18 sq ft", r.mistakes[0]);
  ok("both mistakes have a result", r.mistakes.every((m: any) => m.answer), r.mistakes);
  ok("other changes are listed", r.extras.length > 0, r.extras);
  ok("files are locked after the start", (await call("PUT", `/${id}/files/old`, "%PDF-1.7")).status === 409);

  const first = r.mistakes[0].id;
  await call("PATCH", `/${id}/mistakes/${first}`, '{"officer":"accepted"}');
  const before = calls;
  await deliver({ queue: "resub-prepare-q", body: { reviewId: id } });
  await deliver({ queue: "resub-checks-q", body: { correctionId: first } });
  await drain();
  r = (await call("GET", `/${id}`)).body;
  ok("same jobs twice: still 2 results, decision kept, no LLM call", r.mistakes.length === 2 && r.mistakes[0].officer === "accepted" && calls === before, r.mistakes);
  ok("decision through another review refused", (await call("PATCH", `/${early}/mistakes/${first}`, '{"officer":"rejected"}')).status === 404);

  const at = calls;
  const second = await start(LETTER);
  await drain();
  ok("same sentences in a new review cost no LLM call", calls === at && (await call("GET", `/${second}`)).body.status === "done", calls - at);

  failures = 1;
  const once = await start("1. Window B must be bigger, min 5 sq ft.");
  await drain();
  r = (await call("GET", `/${once}`)).body;
  ok("LLM fails once: retried and done", r.status === "done" && r.mistakes[0].answer === "fixed", r);

  failures = 4;
  const dead = await start("1. Window B needs at least 5 sq ft.");
  await drain();
  r = (await call("GET", `/${dead}`)).body;
  const extrasBefore = r.extras.length;
  ok("LLM always fails: shown as failed, review still ends", r.status === "done" && r.mistakes[0].status === "failed" && !r.mistakes[0].answer, r);
  ok("retry accepted", (await call("POST", `/${dead}/mistakes/${r.mistakes[0].id}/retry`)).status === 202);
  await drain();
  r = (await call("GET", `/${dead}`)).body;
  ok("after Retry it is fixed and leaves the extra changes", r.status === "done" && r.mistakes[0].answer === "fixed" && r.extras.length < extrasBefore, [r.status, extrasBefore, r.extras.length]);
  ok("second Retry refused", (await call("POST", `/${dead}/mistakes/${r.mistakes[0].id}/retry`)).status === 409);

  const lost = await start("1. Window B is too small, min 5 sq ft.");
  kv.delete(`${lost}/new.json`);
  await drain();
  r = (await call("GET", `/${lost}`)).body;
  ok("drawing text is gone: review failed with a message", r.status === "failed" && !!r.error, r.status);

  const other = await start("1. Window B is too small, min 5 sq ft.", JSON.stringify([{ page: 1, width: 612, height: 792, items: Array.from({ length: 60 }, (_, i) => ({ text: `Other ${i}`, box: [10, i * 12, 60, i * 12 + 9] })) }]));
  await drain();
  r = (await call("GET", `/${other}`)).body;
  ok("very different drawings: one message, no long list", r.status === "done" && r.tooManyChanges === true && r.extras.length === 0, [r.status, r.tooManyChanges, r.extras.length]);

  ok("daily limit", (await worker.fetch(new Request("http://local/api/reviews", { method: "POST", body: JSON.stringify({ letter: "1. a" }) }) as never, { ...env, DAILY_REVIEWS: "1" }, {} as never)).status === 429);
} finally {
  await db.query("DELETE FROM resubmittal.reviews WHERE id = ANY($1::uuid[])", [made]);
  await db.end();
}
console.log(bad ? `${bad} failed` : "all ok");
process.exitCode = bad ? 1 : 0;
