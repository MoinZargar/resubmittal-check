import { findScheduleRows, findSymbolInRoom, isRoom, parseMark, readNote, readRoom, readSchedule } from "./find";
import { showLength } from "./lengths";
import type { Condition, Drawing, Form, Place, Proof, Reading, Result } from "./types";

const unsure = (reason: string, old: Proof | null = null, now: Proof | null = null): Result => ({
  answer: "not_sure", reason, old, new: now,
});

/** Escape rules are about the part that opens, not the whole window. */
const OPENING = /\b(egress|escape|rescue|openable|operable|clear(?:\s+\w+)?\s+opening|net\s+clear)\b/i;

function readAll(doc: Drawing, target: string, c: Condition): Reading[] {
  const mark = parseMark(target);
  if (mark) {
    return findScheduleRows(doc, mark.kind, mark.mark)
      .map((r) => readSchedule(r, c.field))
      .filter((r) => r !== null);
  }
  return isRoom(target) ? readRoom(doc, target, c.field) : readNote(doc, target, c.field);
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
  const rows = conditions.map((c) => ({
    c, was: readAll(oldDoc, form.target, c), now: readAll(newDoc, form.target, c),
  }));
  const several = rows.length > 1;
  const proof = (side: "was" | "now"): Proof | null => {
    const first = rows.map((r) => r[side][0]).find(Boolean);
    if (!first) return null;
    const value = rows
      .filter((r) => r[side][0])
      .map((r) => (several ? `${FIELD_NAME[r.c.field]} ${r[side][0]!.shown}` : r[side][0]!.shown))
      .join(", ");
    return { page: first.page, box: first.box, value };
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

function checkPresent(form: Form, oldDoc: Drawing, newDoc: Drawing): Result {
  const item = form.rule.item?.trim();
  if (!item) return unsure("The correction does not say what must be added.");

  const mark = parseMark(form.target);
  if (mark) {
    const read = (doc: Drawing) => {
      const rows = findScheduleRows(doc, mark.kind, mark.mark);
      if (rows.length !== 1) return null;
      const column = rows[0]!.columns.find((c) => c.length > 3 && item.toUpperCase().startsWith(c.slice(0, 6)));
      if (!column) return null;
      const cell = rows[0]!.cells.get(column);
      const text = cell?.map((i) => i.text.trim()).join(" ") ?? "";
      const at = cell?.[0] ?? rows[0]!.mark;
      return { text, proof: { page: rows[0]!.page, box: at.box, value: text || "blank" } as Proof };
    };
    const was = read(oldDoc);
    const now = read(newDoc);
    if (!now) return unsure(`Could not find one clear row for "${form.target}" with a column for "${item}" in the new drawing.`, was?.proof ?? null);
    const yes = /^(Y|YES|X)$/i.test(now.text);
    const no = /^(N|NO|-)?$/i.test(now.text);
    if (!yes && !no) return unsure(`The table says "${now.text}", which is not a clear yes or no.`, was?.proof ?? null, now.proof);
    return {
      answer: yes ? "fixed" : "not_fixed",
      reason: yes ? `The table now marks it as ${item}.` : `The table does not mark it as ${item}.`,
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
    case "present": return checkPresent(form, oldDoc, newDoc);
    case "other": return unsure("This cannot be checked from the drawing text. Please check it by hand.");
    default: return unsure("This kind of check is not built yet. Please check it by hand.");
  }
}
