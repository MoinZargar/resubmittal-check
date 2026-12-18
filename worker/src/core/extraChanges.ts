import { nameInSchedule } from "./find";
import { findSize, showLength } from "./lengths";
import type { TextItem } from "./readPdf";
import type { Drawing, Proof, Result } from "./types";

export interface ExtraChange {
  old: Proof | null;
  new: Proof | null;
  /** What happened, in plain words: "Door 4 is now narrower". */
  title: string;
  detail: string;
}
type Change = Pick<ExtraChange, "old" | "new">;

function describe(change: Change, oldDoc: Drawing, newDoc: Drawing): ExtraChange {
  const { old, new: now } = change;
  const name = (now && nameInSchedule(newDoc, now)) ?? (old && nameInSchedule(oldDoc, old));
  if (!old || !now) {
    const text = (now ?? old)!.value;
    return { ...change, title: `${name ? `${name}: text` : "Text"} ${now ? "added" : "removed"}`, detail: `"${text}" is only in the ${now ? "new" : "old"} drawing.` };
  }
  const a = findSize(old.value);
  const b = findSize(now.value);
  if (!name || !a || !b) return { ...change, title: `${name ?? "Text"} changed`, detail: `"${old.value}" is now "${now.value}".` };
  const tell = (what: string, i: 0 | 1) =>
    a[i] === b[i] ? `${what} is still ${showLength(b[i])}.` : `${what} changed from ${showLength(a[i])} to ${showLength(b[i])}.`;
  const words = [
    a[0] !== b[0] && (b[0] < a[0] ? "narrower" : "wider"),
    a[1] !== b[1] && (b[1] < a[1] ? "shorter" : "taller"),
  ].filter(Boolean).join(" and ");
  return { ...change, title: words ? `${name} is now ${words}` : `${name} changed`, detail: `${tell("Width", 0)} ${tell("Height", 1)}` };
}

const same = (a: TextItem, b: TextItem, reach: number) =>
  Math.abs((a.box[0] + a.box[2] - b.box[0] - b.box[2]) / 2) < reach &&
  Math.abs((a.box[1] + a.box[3] - b.box[1] - b.box[3]) / 2) < reach;

/** A longer list does not help the officer. The drawings are probably not versions of each other. */
export const TOO_MANY_CHANGES = 50;

/** Text that changed between the drawings and does not belong to a mistake on the list. */
export function findExtraChanges(oldDoc: Drawing, newDoc: Drawing, results: Result[]): ExtraChange[] {
  const changes: Change[] = [];
  for (const before of oldDoc) {
    const after = newDoc.find((p) => p.page === before.page);
    if (!after) continue;
    const left = [...after.items];
    const gone = before.items.filter((i) => {
      const at = left.findIndex((j) => j.text.trim() === i.text.trim() && same(i, j, 3));
      if (at >= 0) left.splice(at, 1);
      return at < 0;
    });
    const proof = (i: TextItem): Proof => ({ page: before.page, box: i.box, value: i.text.trim() });
    for (const i of gone) {
      const at = left.findIndex((j) => same(i, j, 8));
      changes.push({ old: proof(i), new: at >= 0 ? proof(left.splice(at, 1)[0]!) : null });
    }
    changes.push(...left.map((i) => ({ old: null, new: proof(i) })));
  }
  const at = (p: Proof | null, q: Proof | null) =>
    !!p && !!q && p.page === q.page && p.box[0] < q.box[2] && q.box[0] < p.box[2] && p.box[1] < q.box[3] && q.box[1] < p.box[3];
  const asked = changes.filter((c) => results.some((r) => at(c.new, r.new) || at(c.old, r.old)));
  // The same note is often repeated on other sheets.
  const key = (c: Change) => `${c.old?.value}|${c.new?.value}`;
  const known = new Set(asked.map(key));
  return changes.filter((c) => !known.has(key(c))).map((c) => describe(c, oldDoc, newDoc));
}
