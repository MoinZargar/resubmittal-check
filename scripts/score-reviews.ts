/**
 * Score the checker on the generated reviews. First run samples/make_reviews.py and scripts/read-reviews.ts.
 *   npx tsx --env-file=.env scripts/score-reviews.ts <name for this score> [practice]
 * "practice" uses only the 6 houses we look at while changing the checker.
 * Gemini's forms are kept in samples/generated/forms.json, so a second run after a code change is free.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { checkMistake } from "../worker/src/core/check";
import { findExtraChanges, TOO_MANY_CHANGES } from "../worker/src/core/extraChanges";
import type { Drawing, Form } from "../worker/src/core/types";
import { PROMPT_VERSION, readMistake, RetryableError } from "../worker/src/services/llm";

const DIR = "samples/generated";
const MODEL = "gemini-3.5-flash-lite";
const name = process.argv[2] ?? "latest";
const apiKey = process.env.GEMINI_API_KEY!;
interface Item { no: number; kind: string; correction: string; expected: string; old: string | null; new: string | null; page: number | null; box: number[] | null }
interface Labels { review: string; items: Item[]; extra: { name: string; page: number; box: number[] } | null }

const PRACTICE = ["ADU_A_1200", "ADU_B_1200", "SAC_1BED", "sa1", "sa2", "sa4"];
const reviews: Labels[] = readdirSync(DIR, { withFileTypes: true }).filter((d) => d.isDirectory() && (process.argv[3] !== "practice" || PRACTICE.includes(d.name.replace(/-\d$/, ""))))
  .map((d) => JSON.parse(readFileSync(`${DIR}/${d.name}/labels.json`, "utf8")));
const CACHE = `${DIR}/forms.json`;
const forms: Record<string, Form> = existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, "utf8")) : {};
const keyOf = (s: string) => `${PROMPT_VERSION}|${MODEL}|${s}`;

// 1. Gemini turns every sentence into a form, slowly, because the free plan limits calls per minute.
const todo = [...new Set(reviews.flatMap((r) => r.items.map((i) => i.correction)))].filter((s) => !forms[keyOf(s)]);
const asked = todo.length;
let retries = 0;
const worker = async () => {
  for (let s = todo.pop(); s; s = todo.pop()) {
    await new Promise((r) => setTimeout(r, 4500));
    for (let n = 1; ; n++) {
      try { forms[keyOf(s)] = (await readMistake(apiKey, MODEL, s)).form; break; } catch (e) {
        if (!(e instanceof RetryableError) || n === 5) { console.error(`no form: ${s}: ${(e as Error).message.slice(0, 120)}`); break; }
        retries++;
        await new Promise((r) => setTimeout(r, n * 15_000));
      }
    }
    writeFileSync(CACHE, JSON.stringify(forms, null, 1));
  }
};
await Promise.all(Array.from({ length: 1 }, worker));

// 2. Our code checks each one.
const near = (a: number[], b: number[]) => a[0]! < b[2]! + 40 && b[0]! < a[2]! + 40 && a[1]! < b[3]! + 12 && b[1]! < a[3]! + 12;
const rows: (Item & { review: string; got: string; reason: string; place: boolean | null; form?: Form })[] = [];
let unchangedFixed = 0;
const extras = { planted: 0, found: 0, other: 0, tooMany: 0 };
for (const r of reviews) {
  const load = async (f: string) => JSON.parse(readFileSync(`${DIR}/${r.review}/${f}.json`, "utf8")) as Drawing;
  const [before, after] = await Promise.all([load("old"), load("new")]);
  const results = [];
  for (const i of r.items) {
    const form = forms[keyOf(i.correction)];
    if (!form) { rows.push({ ...i, review: r.review, got: "failed", reason: "no form", place: null }); continue; }
    const res = checkMistake(form, i.correction, before, after);
    results.push(res);
    // Send the old drawing again. Nothing was corrected, so Fixed is never right.
    if (checkMistake(form, i.correction, before, before).answer === "fixed") unchangedFixed++;
    const spot = res.new ?? res.old;
    rows.push({ ...i, review: r.review, got: res.answer, reason: res.reason, form, place: i.box && spot ? spot.page === i.page && near(spot.box, i.box) : null });
  }
  const found = findExtraChanges(before, after, results);
  if (found.length > TOO_MANY_CHANGES) extras.tooMany++;
  if (r.extra) {
    extras.planted++;
    const hit = found.some((x) => { const p = x.new ?? x.old; return p?.page === r.extra!.page && near(p.box, r.extra!.box); });
    if (hit) extras.found++;
  }
  extras.other += found.length;
}

const score = (list: typeof rows) => ({
  total: list.length, correct: list.filter((r) => r.got === r.expected).length,
  wrongFixed: list.filter((r) => r.got === "fixed" && r.expected !== "fixed").length,
  otherWrong: list.filter((r) => r.got !== r.expected && r.got !== "not_sure" && r.got !== "fixed").length,
  saidNotSure: list.filter((r) => r.got === "not_sure" && r.expected !== "not_sure").length,
});
const by = (f: (r: (typeof rows)[number]) => string) => Object.fromEntries([...new Set(rows.map(f))].sort().map((k) => [k, score(rows.filter((r) => f(r) === k))]));
const placed = rows.filter((r) => r.place !== null);
console.log("calls", asked, "retries", retries);
console.log("ALL", score(rows), "place right", placed.filter((r) => r.place).length, "of", placed.length, "extras", extras, "said Fixed when the old drawing was sent again", unchangedFixed);
console.table(by((r) => (PRACTICE.includes(r.review.replace(/-\d$/, "")) ? "practice" : "held out")));
console.table(by((r) => r.review.replace(/-\d$/, "")));
console.table(by((r) => r.kind));
for (const r of rows.filter((x) => x.got !== x.expected && x.got !== "not_sure")) console.log(`WRONG ${r.review} ${r.no} want ${r.expected} got ${r.got} | ${r.correction} | ${r.old} -> ${r.new} | ${r.reason}`);
for (const r of rows.filter((x) => x.place === false)) console.log(`PLACE ${r.review} ${r.no} | ${r.correction} | ${r.got} | ${r.reason}`);
const why: Record<string, number> = {};
for (const r of rows.filter((x) => x.got === "not_sure" && x.expected !== "not_sure")) { const k = `${r.kind}: ${r.reason.replace(/"[^"]*"/g, '"..."').slice(0, 110)}`; why[k] = (why[k] ?? 0) + 1; }
console.log(Object.entries(why).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} x ${k}`).join("\n"));
writeFileSync(`samples/scores/reviews-${name}.json`, JSON.stringify({ model: MODEL, reviews: reviews.length, ...score(rows), extras, unchanged_said_fixed: unchangedFixed, by_house: by((r) => r.review.replace(/-\d$/, "")), by_kind: by((r) => r.kind), rows: rows.map(({ form, box, ...r }) => r) }, null, 1) + "\n");
