import { findRowsByPlace, findScheduleRows, findSymbolInRoom, isRoom, readCodes, readNote, readRoom, readSchedule, type ScheduleRow } from "./find";
import { showLength } from "./lengths";
import { findSubject, type Subject } from "./subject";
import type { Condition, Drawing, Form, Place, Proof, Reading, Result } from "./types";

const unsure = (reason: string, old: Proof | null = null, now: Proof | null = null): Result => ({
  answer: "not_sure", reason, old, new: now,
});

/** Escape rules are about the part that opens, not the whole window. */
const OPENING = /\b(egress|escape|rescue|openable|operable|clear(?:\s+\w+)?\s+opening|net\s+clear)\b/i;

/** These sentences are about a part of the window or door, or a distance. The size in a table does not answer them. */
const NOT_ITS_SIZE = /\b(sill|above|below|from|between|header|head|threshold|landing|clear|clearance|swing|hardware|handle|trim|frame)\b/i;

function findRows(doc: Drawing, subject: Subject): ScheduleRow[] {
  if (subject.type === "mark") return findScheduleRows(doc, subject.kind, subject.mark);
  return subject.type === "opening" ? findRowsByPlace(doc, subject.kind, subject.where) : [];
}

function readAll(doc: Drawing, subject: Subject, c: Condition): Reading[] {
  if (subject.type === "mark" || subject.type === "opening") {
    const rows = findRows(doc, subject);
    const values = rows.map((r) => readSchedule(r, c.field)).filter((r) => r !== null);
    // Every row must be readable. One unread row could be the wrong one.
    if (rows.length) return values.length === rows.length || subject.type === "mark" ? values : [];
    return subject.type === "opening" ? readCodes(doc, subject.kind, subject.where, c.field) : [];
  }
  if (subject.type === "unclear") return [];
  return isRoom(subject.name) || c.field === "ceiling_height" ? readRoom(doc, subject.name, c.field) : readNote(doc, subject.name, c.field);
}

const limit = (n: number, c: Condition) => (c.unit === "ft" ? n * 12 : n);
const passes = (r: Reading, c: Condition) =>
  (c.min === undefined || r.value >= limit(c.min, c) - 1e-6) &&
  (c.max === undefined || r.value <= limit(c.max, c) + 1e-6);

/** Write the limit the same way as the value read from the drawing. */
function describe(c: Condition, like: string): string {
  const show = (n: number) =>
    c.unit === "sq ft" ? `${n} sq ft` : like.includes("'") ? showLength(limit(n, c)) : `${limit(n, c)}"`;
  return [c.min !== undefined && `at least ${show(c.min)}`, c.max !== undefined && `at most ${show(c.max)}`]
    .filter(Boolean).join(" and ");
}

const sentenceCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const FIELD_NAME: Record<Condition["field"], string> = {
  area: "area", width: "width", height: "height", length: "length",
  ceiling_height: "ceiling height", headroom: "headroom",
};

function checkNumber(form: Form, sentence: string, oldDoc: Drawing, newDoc: Drawing): Result {
  const conditions = form.rule.conditions ?? [];
  if (!conditions.length || conditions.some((c) => c.min === undefined && c.max === undefined)) {
    return unsure("The correction does not give a number to check against.");
  }
  if (OPENING.test(sentence)) {
    return unsure("The correction asks about the part that opens. The drawing text gives only the whole size.");
  }
  const subject = findSubject(form.target, sentence, conditions.some((c) => c.field === "ceiling_height" || c.field === "headroom"));
  if (subject.type === "unclear") return unsure(subject.reason);
  const opening = subject.type === "mark" || subject.type === "opening";
  if (opening && NOT_ITS_SIZE.test(sentence)) {
    return unsure("The correction is about more than the width, height or area written in the drawing. Please check it by hand.");
  }
  const rows = conditions
    // A window has no length. The LLM sometimes says length for "3'-0\" high".
    .map((c) => (opening && c.field === "length" && /\b(high|height|tall)\b/i.test(sentence) ? { ...c, field: "height" as const } : c))
    .map((c) => ({ c, was: readAll(oldDoc, subject, c), now: readAll(newDoc, subject, c) }));
  const several = rows.length > 1;
  const proof = (side: "was" | "now"): Proof | null => {
    const first = rows.map((r) => r[side][0]).find(Boolean);
    if (!first) return null;
    const value = rows
      .filter((r) => r[side][0])
      .map((r) => (several ? `${FIELD_NAME[r.c.field]} ${r[side][0]!.shown}` : r[side][0]!.shown))
      .join(", ");
    // Width and height can be in two cells next to each other. Mark both.
    const boxes = rows.map((r) => r[side][0]).filter((r) => r?.page === first.page && Math.abs(r.box[1] - first.box[1]) < 10).map((r) => r!.box);
    const box: Place["box"] = [
      Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])),
      Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3])),
    ];
    return { page: first.page, box, value };
  };
  const old = proof("was");
  const now = proof("now");

  const missing = rows.find((r) => !r.now.length);
  if (missing) return unsure(`Could not find the ${FIELD_NAME[missing.c.field]} of "${form.target}" in the new drawing.`, old, now);
  const mixed = rows.find((r) => r.now.some((v) => Math.abs(v.value - r.now[0]!.value) > 0.01));
  if (mixed) return unsure(`The new drawing gives different values: ${[...new Set(mixed.now.map((v) => v.shown))].join(" and ")}.`, old, now);

  const good = rows.filter((r) => passes(r.now[0]!, r.c));
  const bad = rows.filter((r) => !good.includes(r));
  const tell = (r: (typeof rows)[number]) =>
    `${FIELD_NAME[r.c.field]} is ${r.now[0]!.shown}, needs ${describe(r.c, r.now[0]!.shown)}`;
  if (!bad.length) {
    if (rows.some((r) => r.now[0]!.labelOnly)) {
      return unsure("The label is now fine, but the drawn walls were not measured. Please check them.", old, now);
    }
    const before = rows.every((r) => r.was[0] && passes(r.was[0], r.c)) ? " The old drawing looked fine too." : "";
    return { answer: "fixed", reason: `${sentenceCase(rows.map(tell).join("; "))}.${before}`, old, new: now };
  }
  const improved = good.some((r) => !r.was[0] || !passes(r.was[0], r.c));
  // What is still wrong comes first. The applicant reads this too.
  const fine = good.map((r) => `${FIELD_NAME[r.c.field]} ${r.now[0]!.shown}`).join(" and ");
  return {
    answer: improved ? "partly_fixed" : "not_fixed",
    reason: `${sentenceCase(bad.map(tell).join("; "))}.${improved ? ` ${sentenceCase(fine)} ${good.length > 1 ? "are" : "is"} fine.` : ""}`,
    old, new: now,
  };
}

/** Does the table say yes for this row? Either its own column says Y, or REMARKS says TEMPERED. */
function readYesNo(doc: Drawing, subject: Subject, item: string): { yes: boolean | null; text: string; proof: Proof } | null {
  const rows = findRows(doc, subject);
  if (rows.length !== 1) return null;
  const row = rows[0]!;
  const proofOf = (text: string, at: { box: Place["box"] }) => ({ page: row.page, box: at.box, value: text || "blank" });

  const own = row.heads.find((h) => h.name.length > 3 && item.toUpperCase().startsWith(h.name.slice(0, 6)));
  if (own) {
    // Only text right under the column's name. Long notes in the next column can reach over.
    const cell = (row.cells.get(own.name) ?? []).filter((i) => i.box[0] < own.item.box[2] && i.box[2] > own.item.box[0]);
    const text = cell.map((i) => i.text.trim()).join(" ");
    const yes = /^(Y|YES|X)$/i.test(text) ? true : /^(N|NO|-)?$/i.test(text) ? false : null;
    return { yes, text, proof: proofOf(text, cell[0] ?? row.mark) };
  }

  const tempered = /\b(TEMPERED|TEMP\.?|SAFETY GLA(SS|ZING))(?=\W|$)/i;
  if (!/temper|safety gla/i.test(item)) return null;
  const said = (r: ScheduleRow) => r.heads.filter((h) => /^(REMARKS?|NOTES?|COMMENTS?)$/.test(h.name)).flatMap((h) => r.cells.get(h.name) ?? []);
  const cell = said(row);
  const text = cell.map((i) => i.text.trim()).join(" ");
  // A blank cell means no only if these tables really use this column for tempered glass.
  const used = (["WINDOW", "DOOR"] as const).some((k) => findScheduleRows(doc, k).some((r) => said(r).some((i) => tempered.test(i.text))));
  const yes = tempered.test(text) ? (/\b(NOT|NON|NO|UN)\b/i.test(text) ? null : true) : !text && used ? false : null;
  return { yes, text, proof: proofOf(text, cell[0] ?? row.mark) };
}

function checkPresent(form: Form, sentence: string, oldDoc: Drawing, newDoc: Drawing): Result {
  const item = form.rule.item?.trim();
  if (!item) return unsure("The correction does not say what must be added.");

  const subject = findSubject(form.target, sentence, !/temper|glaz|glass/i.test(item));
  if (subject.type === "unclear") return unsure(subject.reason);
  if (subject.type === "mark" || subject.type === "opening") {
    const was = readYesNo(oldDoc, subject, item);
    const now = readYesNo(newDoc, subject, item);
    if (!now) return unsure(`Could not find one clear row for "${form.target}" with a column for "${item}" in the new drawing.`, was?.proof ?? null);
    if (now.yes === null) {
      return unsure(now.text ? `The table says "${now.text}", which is not a clear yes or no.` : `The table does not show whether it is ${item}.`, was?.proof ?? null, now.proof);
    }
    return {
      answer: now.yes ? "fixed" : "not_fixed",
      reason: now.yes ? `The table now marks it as ${item}.` : `The table does not mark it as ${item}.`,
      old: was?.proof ?? null, new: now.proof,
    };
  }

  if (!isRoom(form.target)) return unsure(`Cannot tell where "${form.target}" is on the drawing.`);
  const was = findSymbolInRoom(oldDoc, item, form.target);
  const now = findSymbolInRoom(newDoc, item, form.target);
  const proof = (p?: Place): Proof | null => (p ? { ...p, value: "present" } : null);
  if (!now.legendFound) return unsure(`Could not find the symbol for "${item}" or the room in the new drawing.`);
  if (now.inRoom.length) {
    return { answer: "fixed", reason: `The symbol for ${item} is next to the ${form.target} label.`, old: proof(was.inRoom[0]), new: proof(now.inRoom[0]) };
  }
  if (now.unclear.length) {
    return unsure(`There is a symbol for ${item}, but it could be in the next room.`, proof(was.inRoom[0]), proof(now.unclear[0]));
  }
  return { answer: "not_fixed", reason: `No symbol for ${item} found in the ${form.target}.`, old: proof(was.inRoom[0]), new: null };
}

/** Decide one mistake. Plain code only: the LLM never chooses the answer. */
export function checkMistake(form: Form, sentence: string, oldDoc: Drawing, newDoc: Drawing): Result {
  switch (form.check_type) {
    case "number": return checkNumber(form, sentence, oldDoc, newDoc);
    case "present": return checkPresent(form, sentence, oldDoc, newDoc);
    case "other": return unsure("This cannot be checked from the drawing text. Please check it by hand.");
    default: return unsure("This kind of check is not built yet. Please check it by hand.");
  }
}
