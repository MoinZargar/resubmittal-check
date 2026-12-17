import { findLengths, findSize, plainQuotes, showLength } from "./lengths";
import type { PageText, TextItem } from "./readPdf";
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
  columns: string[];
  cells: Map<string, TextItem[]>;
}

/** Split "Window B" into a table name and a mark. */
export function parseMark(target: string): { kind: "WINDOW" | "DOOR"; mark: string } | null {
  const m = /^(window|door)\s+(?:type\s+|mark\s+)?([a-z]?\d{1,3}|[a-z])$/i.exec(target.trim());
  return m ? { kind: m[1]!.toUpperCase() as "WINDOW" | "DOOR", mark: m[2]!.toUpperCase() } : null;
}

export function findScheduleRows(doc: Drawing, kind: "WINDOW" | "DOOR", mark: string): ScheduleRow[] {
  const rows: ScheduleRow[] = [];
  for (const page of doc) {
    for (const title of page.items.filter((i) => clean(i.text) === `${kind} SCHEDULE`)) {
      const headMark = page.items
        .filter((i) => clean(i.text) === "MARK" && i.box[1] > title.box[1] && i.box[1] - title.box[3] < 60)
        .sort((a, b) => Math.abs(midX(a) - midX(title)) - Math.abs(midX(b) - midX(title)))[0];
      if (!headMark) continue;
      const span = Math.abs(midX(title) - midX(headMark));
      const heads = page.items
        .filter((i) => Math.abs(midY(i) - midY(headMark)) < 5 && Math.abs(midX(i) - midX(title)) <= span * 1.3)
        .sort((a, b) => midX(a) - midX(b));
      const columnOf = (i: TextItem) =>
        heads.reduce((best, h) => (Math.abs(midX(h) - midX(i)) < Math.abs(midX(best) - midX(i)) ? h : best));
      const lineHeight = headMark.box[3] - headMark.box[1];
      const found = page.items.find(
        (i) =>
          clean(i.text) === mark &&
          columnOf(i) === headMark &&
          Math.abs(midX(i) - midX(headMark)) < lineHeight * 2 &&
          i.box[1] > headMark.box[3] - 2 &&
          i.box[1] - headMark.box[3] < 600,
      );
      if (!found) continue;
      const cells = new Map<string, TextItem[]>();
      for (const i of page.items) {
        if (i === found || Math.abs(midY(i) - midY(found)) > lineHeight * 0.6) continue;
        if (Math.abs(midX(i) - midX(title)) > span * 1.4) continue;
        const name = clean(columnOf(i).text);
        cells.set(name, [...(cells.get(name) ?? []), i]);
      }
      rows.push({ page: page.page, mark: found, columns: heads.map((h) => clean(h.text)), cells });
    }
  }
  return rows;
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

export function readSchedule(row: ScheduleRow, field: Field): Reading | null {
  const cell = [...row.cells].find(([name]) => /^(DIMENSIONS?|SIZE)$/.test(name))?.[1];
  const size = cell && findSize(cell.map((i) => i.text).join(" "));
  if (!cell || !size) return null;
  const place: Place = { page: row.page, box: around(cell) };
  if (field === "area") {
    const value = (size[0] * size[1]) / 144;
    return { ...place, value, shown: `${Math.round(value * 100) / 100} sq ft` };
  }
  if (field !== "width" && field !== "height") return null;
  const value = field === "width" ? size[0] : size[1];
  return { ...place, value, shown: showLength(value) };
}

// ---------- Rooms ----------

const ROOM = /^(MASTER |PRIMARY )?(BED|BATH|LIVING|DINING|LAUNDRY|POWDER|FAMILY)(ROOM| ROOM)?( \d)?$|^(KITCHEN|HALL|HALLWAY|GARAGE|OFFICE|DEN)$/;
const roomName = (s: string) => clean(s).replace(/\s*ROOM\b/, "").replace(/^HALLWAY$/, "HALL");
export const isRoom = (s: string) => ROOM.test(clean(s));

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

export function readRoom(doc: Drawing, room: string, field: Field): Reading[] {
  const out: Reading[] = [];
  for (const page of doc) {
    for (const label of findRoomLabels(page).filter((l) => roomName(l.text) === roomName(room))) {
      for (const i of underLabel(page, label)) {
        const place = { page: page.page, box: i.box };
        if (field === "ceiling_height" && /CEILING/i.test(i.text)) {
          const value = findLengths(i.text)[0]?.inches;
          if (value !== undefined) out.push({ ...place, value, shown: showLength(value) });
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
