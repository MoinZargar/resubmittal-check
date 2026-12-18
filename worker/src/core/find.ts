import { findLengths, findSize, plainQuotes, showLength } from "./lengths";
import type { PageText, TextItem } from "./readPdf";
import { placeName, type Kind } from "./subject";
import type { Drawing, Field, Place, Reading } from "./types";

const midX = (i: TextItem) => (i.box[0] + i.box[2]) / 2;
const midY = (i: TextItem) => (i.box[1] + i.box[3]) / 2;
const clean = (s: string) => plainQuotes(s).replace(/\s+/g, " ").trim().toUpperCase();

function around(items: TextItem[]): TextItem["box"] {
  return [
    Math.min(...items.map((i) => i.box[0])),
    Math.min(...items.map((i) => i.box[1])),
    Math.max(...items.map((i) => i.box[2])),
    Math.max(...items.map((i) => i.box[3])),
  ];
}

// ---------- Tables of windows and doors ----------

export interface ScheduleRow {
  page: number;
  mark: TextItem;
  /** Column names, including columns that are empty in this row. */
  heads: { name: string; item: TextItem }[];
  cells: Map<string, TextItem[]>;
}

const overlapX = (a: TextItem, b: TextItem) => Math.min(a.box[2], b.box[2]) - Math.max(a.box[0], b.box[0]);
const height = (i: TextItem) => i.box[3] - i.box[1];

interface Table {
  headMark: TextItem;
  heads: { name: string; item: TextItem }[];
  marks: TextItem[];
}

/** Find the table under a title such as "DOOR SCHEDULE". Its first column is called MARK, or WINDOW or DOOR. */
function findTable(page: PageText, title: TextItem, kind: Kind): Table | null {
  const isHead = (i: TextItem) => {
    if (clean(i.text) === "MARK") return true;
    if (!/^(WINDOW|DOOR)$/.test(clean(i.text))) return false;
    // "DOOR TYPE" can be two pieces of text. Then DOOR is not the name of the first column.
    return !page.items.some((j) => j !== i && Math.abs(midY(i) - midY(j)) < 3 && j.box[0] >= i.box[2] - 1 && j.box[0] - i.box[2] < height(i) * 1.2);
  };
  const starts = page.items.filter((i) => isHead(i) && i.box[1] > title.box[1] && i.box[1] - title.box[3] < 60);
  const headMark = starts
    .filter((i) => midX(i) <= midX(title) && (clean(i.text) === "MARK" || clean(i.text) === kind))
    .sort((a, b) => midX(b) - midX(a))[0];
  if (!headMark) return null;
  const line = height(headMark);

  // Names in the first column, one under the other.
  const marks: TextItem[] = [];
  let bottom = headMark.box[3];
  const column = page.items
    .filter((i) => /^([A-Z]|[A-Z]?\d{1,3})$/.test(clean(i.text)) && Math.abs(midX(i) - midX(headMark)) < line * 2 && i.box[1] > headMark.box[3] - 2)
    .sort((a, b) => midY(a) - midY(b));
  for (const i of column) {
    if (i.box[1] - bottom > line * 5) break;
    marks.push(i);
    bottom = i.box[3];
  }
  if (!marks.length) return null;

  // Column names can use two lines: HEAD above HEIGHT is the column "HEAD HEIGHT".
  const end = Math.min(Infinity, ...starts.filter((i) => i.box[0] > headMark.box[2] && midX(i) > midX(title)).map((i) => i.box[0] - 1));
  const band = page.items
    .filter((i) => midY(i) > title.box[3] && midY(i) < marks[0]!.box[1] && midX(i) < end && i.box[0] >= headMark.box[0] - 1 && height(i) < line * 2)
    .sort((a, b) => a.box[0] - b.box[0]);
  const near: TextItem[] = [];
  let right = headMark.box[2];
  for (const i of band) {
    if (i.box[0] - right > line * 25) break;
    near.push(i);
    right = Math.max(right, i.box[2]);
  }
  const heads = near
    .filter((i) => !near.some((j) => j !== i && midY(j) > midY(i) + line * 0.5 && overlapX(i, j) > 0))
    .map((item) => {
      const above = near.filter((j) => j !== item && midY(j) < midY(item) - line * 0.5 && overlapX(item, j) > 0).sort((a, b) => midY(a) - midY(b));
      return { name: [...above, item].map((i) => clean(i.text)).join(" "), item };
    });
  return heads.length ? { headMark, heads, marks } : null;
}

/** Rows of every window or door table, or only the row with this mark. */
export function findScheduleRows(doc: Drawing, kind: Kind, mark?: string): ScheduleRow[] {
  const rows: ScheduleRow[] = [];
  for (const page of doc) {
    for (const title of page.items.filter((i) => clean(i.text) === `${kind} SCHEDULE`)) {
      const table = findTable(page, title, kind);
      if (!table) continue;
      const { headMark, heads, marks } = table;
      const line = height(headMark);
      const last = heads.reduce((a, b) => (b.item.box[2] > a.item.box[2] ? b : a)).item;
      for (const found of marks) {
        if (mark !== undefined && clean(found.text) !== mark) continue;
        const cells = new Map<string, TextItem[]>();
        for (const i of page.items) {
          const away = Math.abs(midY(i) - midY(found));
          if (marks.includes(i) || away > line * 0.6 || marks.some((m) => Math.abs(midY(i) - midY(m)) < away)) continue;
          if (midX(i) < headMark.box[0] || midX(i) > last.box[2] + line * 6) continue;
          const home = heads.reduce((best, h) => (Math.abs(midX(h.item) - midX(i)) < Math.abs(midX(best.item) - midX(i)) ? h : best));
          cells.set(home.name, [...(cells.get(home.name) ?? []), i]);
        }
        for (const list of cells.values()) list.sort((a, b) => a.box[0] - b.box[0]);
        rows.push({ page: page.page, mark: found, heads, cells });
      }
    }
  }
  return rows;
}

/** Rows whose LOCATION column says exactly this place, such as "KITCHEN WINDOW" or "LIVING/BEDROOM WINDOW". */
export function findRowsByPlace(doc: Drawing, kind: Kind, where: string): ScheduleRow[] {
  return findScheduleRows(doc, kind).filter((row) => {
    const text = clean(row.cells.get("LOCATION")?.map((i) => i.text).join(" ") ?? "");
    return text.replace(/\b(WINDOW|DOOR)S?\b/g, " ").split("/").some((part) => placeName(part) === where);
  });
}

/** Which window or door does this piece of text belong to? For example "Door 4". */
export function nameInSchedule(doc: Drawing, place: Place): string | null {
  const page = doc.filter((p) => p.page === place.page);
  const marks = new Set(page.flatMap((p) => p.items.map((i) => clean(i.text))).filter((t) => /^([A-Z]|[A-Z]?\d{1,3})$/.test(t)));
  for (const kind of ["WINDOW", "DOOR"] as const) {
    for (const mark of marks) {
      for (const row of findScheduleRows(page, kind, mark)) {
        const cells = [...row.cells.values()].flat();
        if (cells.some((c) => c.box.every((n, i) => n === place.box[i]))) return `${kind === "DOOR" ? "Door" : "Window"} ${mark}`;
      }
    }
  }
  return null;
}

/** The one length in a cell. Anything else in the cell makes it unclear. */
function onlyLength(cell: TextItem[] | undefined): number | null {
  const text = plainQuotes(cell?.map((i) => i.text).join(" ") ?? "").trim();
  const found = findLengths(text);
  return found.length === 1 && found[0]!.start === 0 && found[0]!.end === text.length ? found[0]!.inches : null;
}

export function readSchedule(row: ScheduleRow, field: Field): Reading | null {
  const named = (what: RegExp) => {
    const heads = row.heads.filter((h) => what.test(h.name));
    return heads.length === 1 ? row.cells.get(heads[0]!.name) : undefined;
  };
  const cell = named(/^(DIMENSIONS?|((WINDOW|DOOR) )?SIZE)$/);
  // Some tables have one column for the width and one for the height. HEAD HEIGHT is something else.
  const wide = named(/^((WINDOW|DOOR) )?(SIZE )?WIDTH$/);
  const high = named(/^((WINDOW|DOOR) )?(SIZE )?HEIGHT$/);
  const size = (cell && findSize(cell.map((i) => i.text).join(" "))) ?? [onlyLength(wide), onlyLength(high)];
  const place = (items: TextItem[]): Place => ({ page: row.page, box: around(items) });
  const both = cell ?? [...(wide ?? []), ...(high ?? [])];
  if (field === "area") {
    if (size[0] === null || size[1] === null) return null;
    const value = (size[0] * size[1]) / 144;
    return { ...place(both), value, shown: `${Math.round(value * 100) / 100} sq ft` };
  }
  if (field !== "width" && field !== "height") return null;
  const value = field === "width" ? size[0] : size[1];
  if (value === null) return null;
  return { ...place(cell ?? (field === "width" ? wide : high)!), value, shown: showLength(value) };
}

// ---------- Sizes written as codes on the plan ----------

/** 3068 is 3'-0" wide and 6'-8" high. Words after it must be known, so "2036 North Broadway" is not a size. */
const CODE = /^(\d)(\d)(\d)(\d)((?:\s+(?:SH|DH|SC|HC|BP|BF|SL|SLDR|SLIDER|SLIDING|FIXED|FIX|FX|DBL|SINGL|SINGLE|DOUBLE|CSMNT|CSMT|CASEMENT|AWN|AWNING|BARN|PKT|POCKET|HUNG|FRENCH|GL)\.?)*)$/;

/**
 * A code does not say which room it belongs to. Use it only if one room's name is clearly the closest.
 * The front door is the door clearly closest to the porch.
 */
export function readCodes(doc: Drawing, kind: Kind, where: string, field: Field): Reading[] {
  const out: Reading[] = [];
  for (const page of doc) {
    const codes = page.items.flatMap((item) => {
      const m = CODE.exec(clean(item.text));
      if (!m) return [];
      const wide = Number(m[1]) * 12 + Number(m[2]);
      const high = Number(m[3]) * 12 + Number(m[4]);
      if (wide < 12 || high < 12) return [];
      return [{ item, wide, high, kind: high >= 78 ? "DOOR" : "WINDOW" }];
    });
    if (codes.length < 4) continue;
    const labels = findRoomLabels(page);
    const far = (a: TextItem, b: TextItem) => Math.hypot(midX(a) - midX(b), midY(a) - midY(b));
    let hits: typeof codes = [];
    if (kind === "DOOR" && where === "FRONT") {
      const porch = labels.filter((l) => placeName(l.text) === "PORCH");
      if (porch.length !== 1) continue;
      const doors = codes.filter((c) => c.kind === "DOOR").sort((a, b) => far(a.item, porch[0]!) - far(b.item, porch[0]!));
      if (doors[0] && (!doors[1] || far(doors[0].item, porch[0]!) * 2 < far(doors[1].item, porch[0]!))) hits = [doors[0]];
    } else if (kind === "WINDOW") {
      const mine = labels.filter((l) => placeName(l.text) === where);
      if (mine.length !== 1) continue;
      const others = labels.filter((l) => l !== mine[0]);
      if (!others.length) continue;
      const near = codes.filter((c) => c.kind === "WINDOW").map((c) => ({ c, here: far(c.item, mine[0]!), next: Math.min(...others.map((l) => far(c.item, l))) }));
      // One window that could belong to this room or the next one makes the answer unclear.
      if (near.some((n) => n.here < n.next * 1.2 && n.here * 1.2 >= n.next)) continue;
      hits = near.filter((n) => n.here * 1.2 < n.next).map((n) => n.c);
    }
    for (const h of hits) {
      const place = { page: page.page, box: h.item.box };
      if (field === "area") out.push({ ...place, value: (h.wide * h.high) / 144, shown: `${Math.round((h.wide * h.high) / 1.44) / 100} sq ft` });
      else if (field === "width" || field === "height") {
        const value = field === "width" ? h.wide : h.high;
        out.push({ ...place, value, shown: showLength(value) });
      }
    }
  }
  return out;
}

// ---------- Rooms ----------

const ROOM = /^((MASTER|PRIMARY) )?(BED|BATH|LIVING|DINING|LAUNDRY|POWDER|FAMILY)( \d)?$|^(KITCHEN|HALL|GARAGE|OFFICE|DEN|PORCH)$/;
const roomName = (s: string) => placeName(clean(s));
export const isRoom = (s: string) => ROOM.test(roomName(s));

export function findRoomLabels(page: PageText): TextItem[] {
  return page.items.filter((i) => isRoom(i.text));
}

/** Lines written directly under a room's name. */
function underLabel(page: PageText, label: TextItem): TextItem[] {
  const size = label.box[3] - label.box[1];
  return page.items.filter(
    (i) => i !== label && midY(i) > midY(label) && i.box[1] - label.box[3] < size * 2 && Math.abs(midX(i) - midX(label)) < size * 2,
  );
}

/** The length that belongs to the word CEILING or CLG, as in 8'-1" CLG. or CEILING HEIGHT 8'-0". */
function ceilingHeight(text: string): number | null {
  const plain = clean(text);
  const word = /\b(CEILING|CLG)\b\.?/.exec(plain);
  if (!word) return null;
  const all = findLengths(plain);
  const before = all.find((l) => l.end <= word.index && /^\s*(HIGH|HT\.?)?\s*$/.test(plain.slice(l.end, word.index)));
  const after = all.find((l) => l.start > word.index && /^\s*(HEIGHT|HT\.?|HGT\.?)?\s*[:=@-]?\s*$/.test(plain.slice(word.index + word[0].length, l.start)));
  return (before ?? after)?.inches ?? null;
}

export function readRoom(doc: Drawing, room: string, field: Field): Reading[] {
  const out: Reading[] = [];
  for (const page of doc) {
    for (const label of page.items.filter((l) => roomName(l.text) === roomName(room))) {
      for (const i of underLabel(page, label)) {
        const place = { page: page.page, box: i.box };
        if (field === "ceiling_height") {
          const value = ceilingHeight(i.text);
          if (value !== null) out.push({ ...place, value, shown: showLength(value) });
        }
        const size = findSize(i.text);
        if (!size) continue;
        const value =
          field === "width" ? Math.min(...size)
          : field === "length" ? Math.max(...size)
          : field === "area" ? (size[0] * size[1]) / 144
          : null;
        if (value === null) continue;
        const shown = field === "area" ? `${Math.round(value * 100) / 100} sq ft` : showLength(value);
        out.push({ ...place, value, shown, labelOnly: true });
      }
    }
  }
  return out;
}

// ---------- Notes written on the plan ----------

/** Join lines of text that sit directly under each other into one note. */
export function findNotes(page: PageText): TextItem[][] {
  const left = [...page.items].sort((a, b) => a.box[1] - b.box[1]);
  const notes: TextItem[][] = [];
  for (const item of left) {
    const size = item.box[3] - item.box[1];
    const home = notes.find((n) => {
      const last = n[n.length - 1]!;
      const lastSize = last.box[3] - last.box[1];
      const gap = item.box[1] - last.box[3];
      return (
        Math.abs(size - lastSize) < lastSize * 0.15 &&
        gap > -lastSize * 0.5 &&
        gap < lastSize * 0.8 &&
        item.box[0] < last.box[2] &&
        last.box[0] < item.box[2]
      );
    });
    if (home) home.push(item);
    else notes.push([item]);
  }
  return notes;
}

/** Read a value from any note that names the target, such as "ATTIC ACCESS". */
export function readNote(doc: Drawing, target: string, field: Field): Reading[] {
  const words = clean(target).split(" ");
  const out: Reading[] = [];
  for (const page of doc) {
    for (const note of findNotes(page)) {
      const text = note.map((i) => clean(i.text)).join(" ");
      if (!words.every((w) => new RegExp(`\\b${w.replace(/[^A-Z0-9]/g, "")}\\b`).test(text))) continue;
      let value: number | undefined;
      if (field === "width" || field === "length") {
        const size = findSize(text);
        if (size) value = field === "width" ? Math.min(...size) : Math.max(...size);
      } else if (field === "height" || field === "headroom") {
        const word = text.indexOf(field.toUpperCase());
        // The number just before the word, with only MIN, MAX or CLEAR between them.
        value = findLengths(text).find(
          (l) => l.end <= word && /^[\s.]*(MIN|MAX|MINIMUM|MAXIMUM|CLEAR)?[\s.]*$/.test(text.slice(l.end, word)),
        )?.inches;
      }
      if (value === undefined) continue;
      const line = note.find((i) => findLengths(i.text).some((l) => Math.abs(l.inches - value) < 0.01)) ?? note[0]!;
      out.push({ page: page.page, box: line.box, value, shown: field === "height" ? showLength(value) : `${value}"` });
    }
  }
  return out;
}

// ---------- Symbols, such as a smoke detector ----------

/** Officers say detector or alarm for the same thing. */
const device = (s: string) => clean(s).replace(/\b(ALARM|DETECTOR)S?\b/, "ALARM");

/** Use the drawing's own legend to learn the symbol: "S.D" sits left of "SMOKE DETECTOR". */
function findSymbol(page: PageText, item: string): { legend: TextItem; symbol: TextItem } | null {
  for (const legend of page.items.filter((i) => device(i.text) === device(item))) {
    const symbol = page.items
      .filter((i) => i !== legend && Math.abs(midY(i) - midY(legend)) < 5 && i.box[2] <= legend.box[0] && legend.box[0] - i.box[2] < 60)
      .sort((a, b) => b.box[2] - a.box[2])[0];
    if (symbol && clean(symbol.text).length <= 5) return { legend, symbol };
  }
  return null;
}

const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]!;

/**
 * Sheets often show the same plan at another scale without room names.
 * Words that appear once on both sheets give the scale and the shift. Medians ignore a few moved words.
 */
export function alignPages(from: PageText, to: PageText): ((x: number, y: number) => [number, number]) | null {
  const single = (p: PageText) => {
    const seen = new Map<string, TextItem[]>();
    for (const i of p.items) seen.set(clean(i.text), [...(seen.get(clean(i.text)) ?? []), i]);
    return new Map([...seen].filter(([, v]) => v.length === 1).map(([k, v]) => [k, v[0]!]));
  };
  const b = single(to);
  // Only plan words: skip the title block and notes, which sit at the same place on every sheet.
  const pairs = [...single(from)]
    .filter(([k, i]) => b.has(k) && Math.hypot(midX(i) - midX(b.get(k)!), midY(i) - midY(b.get(k)!)) > 10)
    .map(([k, i]) => [midX(i), midY(i), midX(b.get(k)!), midY(b.get(k)!)] as const);
  if (pairs.length < 5) return null;
  const slopes: number[] = [];
  for (let i = 0; i < pairs.length; i++) {
    for (let j = i + 1; j < pairs.length; j++) {
      const d1 = Math.hypot(pairs[i]![0] - pairs[j]![0], pairs[i]![1] - pairs[j]![1]);
      const d2 = Math.hypot(pairs[i]![2] - pairs[j]![2], pairs[i]![3] - pairs[j]![3]);
      if (d1 > 60) slopes.push(d2 / d1);
    }
  }
  if (!slopes.length) return null;
  const s = median(slopes);
  const dx = median(pairs.map((p) => p[2] - s * p[0]));
  const dy = median(pairs.map((p) => p[3] - s * p[1]));
  const close = pairs.filter((p) => Math.hypot(s * p[0] + dx - p[2], s * p[1] + dy - p[3]) < 45);
  if (close.length < Math.max(5, pairs.length * 0.6)) return null;
  return (x, y) => [s * x + dx, s * y + dy];
}

export interface SymbolSearch {
  legendFound: boolean;
  inRoom: Place[];
  /** Symbols that could belong to this room or the next one. */
  unclear: Place[];
}

export function findSymbolInRoom(doc: Drawing, item: string, room: string): SymbolSearch {
  const result: SymbolSearch = { legendFound: false, inRoom: [], unclear: [] };
  for (const page of doc) {
    const known = findSymbol(page, item);
    if (!known) continue;
    let labels = findRoomLabels(page).map((l) => ({ name: roomName(l.text), x: midX(l), y: midY(l) }));
    if (!labels.some((l) => l.name === roomName(room))) {
      for (const other of doc) {
        if (other === page) continue;
        const source = findRoomLabels(other);
        if (!source.some((l) => roomName(l.text) === roomName(room))) continue;
        const move = alignPages(other, page);
        if (!move) continue;
        labels = source.map((l) => {
          const [x, y] = move(midX(l), midY(l));
          return { name: roomName(l.text), x, y };
        });
        break;
      }
    }
    if (!labels.some((l) => l.name === roomName(room))) continue;
    result.legendFound = true;
    for (const i of page.items) {
      if (i === known.symbol || clean(i.text) !== clean(known.symbol.text)) continue;
      const byDistance = labels
        .map((l) => ({ name: l.name, d: Math.hypot(l.x - midX(i), l.y - midY(i)) }))
        .sort((a, b) => a.d - b.d);
      const here = byDistance.find((l) => l.name === roomName(room))!;
      const rival = byDistance.find((l) => l.name !== roomName(room));
      const place = { page: page.page, box: i.box };
      // Walls are not read, so ask for a clear difference in distance.
      if (!rival || here.d * 1.2 < rival.d) result.inRoom.push(place);
      else if (here.d < rival.d * 1.1) result.unclear.push(place);
    }
  }
  return result;
}
