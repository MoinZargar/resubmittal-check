import { plainQuotes } from "./lengths";

export type Kind = "WINDOW" | "DOOR";
export type Subject =
  | { type: "mark"; kind: Kind; mark: string }
  /** A window or door named by where it is, such as "kitchen window". `where` is "KITCHEN". */
  | { type: "opening"; kind: Kind; where: string }
  | { type: "other"; name: string }
  | { type: "unclear"; reason: string };

/** A number followed by a unit is a size, not a name: "door 36 inches wide". */
const NOT_SIZE = String.raw`(?!\s*(?:'|"|-|x\b|\.\d|\d|in\b|inch|ft\b|feet|foot|sq))`;
const MARK = new RegExp(String.raw`\b(window|door)\s+(?:(?:type|mark|marked|number|no\.?)\s+)?#?\s*([a-z]?\d{1,3}|[a-z])\b${NOT_SIZE}`, "gi");
const PLACE_WORD = String.raw`(?:(?:front|side|rear|back|main|entry|entrance|master|primary|bed|bath|bedroom|bathroom|washroom|wash|kitchen|living|dining|family|laundry|powder|utility|sleeping|garage|office|den|hall|hallway|closet|pantry|mechanical|storage|water|heater|patio|interior|exterior|room|area)\b|#?\d\b)`;
const BEFORE = new RegExp(String.raw`((?:${PLACE_WORD}\s+)+)(window|door)\b`, "gi");
const AFTER = new RegExp(String.raw`\b(window)\s+(?:in|at|of)\s+(?:the\s+)?((?:${PLACE_WORD}\s*)+)`, "gi");

/** "Living Room" and "LIVING", "Hallway" and "HALL", "Bedroom #2" and "BEDROOM 2" are the same place. */
export const placeName = (s: string) =>
  s.toUpperCase().replace(/#/g, " ").replace(/\bHALLWAY\b/g, "HALL").replace(/\bENTRANCE\b/g, "ENTRY")
    .replace(/(BED|BATH|WASH)ROOM\b/g, "$1").replace(/\b(ROOM|AREA)\b/g, " ")
    .replace(/\b(FRONT|SIDE|REAR) ENTRY\b/g, "$1").replace(/\s+/g, " ").trim();

const kindOf = (s: string) => s.toUpperCase() as Kind;

/** Split "Window B" into a table name and a mark. */
export function parseMark(target: string): { kind: Kind; mark: string } | null {
  const m = /^(?:the\s+)?(window|door)\s+(?:(?:type|mark|marked|number|no\.?)\s+)?#?\s*([a-z]?\d{1,3}|[a-z])$/i.exec(target.trim());
  return m ? { kind: kindOf(m[1]!), mark: m[2]!.toUpperCase() } : null;
}

/**
 * What is the correction about? The LLM often shortens "bathroom window" to "bathroom" and
 * "Bedroom #2" to "bedroom", so the officer's own sentence decides.
 */
export function findSubject(target: string, sentence: string, aboutRoom: boolean): Subject {
  const text = plainQuotes(sentence);
  const given = parseMark(target);
  // A single letter must be a capital, or "window a minimum" would be window A.
  const marks = new Map([...text.matchAll(MARK)].filter((m) => !/^[a-z]$/.test(m[2]!)).map((m) => [`${m[1]} ${m[2]}`.toUpperCase(), m]));
  // "Windows A and B": checking only one of them could give a wrong Fixed.
  const several = marks.size > 1 || ((given || !aboutRoom) && /\b(windows|doors)\b/i.test(text));
  if (given && !several) return { type: "mark", ...given };
  if (several) return { type: "unclear", reason: "The correction names more than one window or door. Please check them by hand." };

  if (!aboutRoom && /\b(window|door)s?\b/i.test(`${text} ${target}`)) {
    for (const m of marks.values()) return { type: "mark", kind: kindOf(m[1]!), mark: m[2]!.toUpperCase() };
    for (const from of [text, target]) {
      const found = new Map<string, Subject>();
      for (const m of from.matchAll(BEFORE)) found.set(`${m[2]} ${placeName(m[1]!)}`.toUpperCase(), { type: "opening", kind: kindOf(m[2]!), where: placeName(m[1]!) });
      for (const m of from.matchAll(AFTER)) found.set(`${m[1]} ${placeName(m[2]!)}`.toUpperCase(), { type: "opening", kind: kindOf(m[1]!), where: placeName(m[2]!) });
      if (found.size > 1) return { type: "unclear", reason: "The correction names more than one window or door. Please check them by hand." };
      for (const s of found.values()) return s;
    }
    return { type: "unclear", reason: "The correction does not say which window or door it means." };
  }

  const base = placeName(target);
  if (/^(BED|BATH)$/.test(base)) {
    const numbers = new Set([...text.matchAll(new RegExp(String.raw`\b${base}(?:room)?\s*(?:#|no\.?\s*|number\s*)?\s*(\d)\b${NOT_SIZE}`, "gi"))].map((m) => m[1]!));
    if (numbers.size > 1) return { type: "unclear", reason: "The correction names more than one room. Please check them by hand." };
    for (const n of numbers) return { type: "other", name: `${target} ${n}` };
  }
  return { type: "other", name: target };
}
