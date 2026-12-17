/** Sizes on drawings, such as 4'-6", 72", 6FT or 1-3/8". Always returned in inches. */
const FEET = String.raw`(\d+(?:\.\d+)?)\s*(?:'|ft\b\.?|feet\b|foot\b)`;
const INCHES = String.raw`(?:(\d+(?:\.\d+)?)(?:[\s-]+(\d+)\/(\d+))?|(\d+)\/(\d+))\s*(?:"|in\b\.?|inch(?:es)?\b)`;
const LENGTH = new RegExp(String.raw`${FEET}(?:\s*-?\s*${INCHES})?|${INCHES}`, "gi");

/** Curly quotes, prime marks and two single quotes all become plain ' and ". */
export function plainQuotes(text: string): string {
  return text
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201c\u201d\u2033]/g, '"')
    .replace(/''/g, '"');
}

export interface Length {
  inches: number;
  start: number;
  end: number;
}

export function findLengths(text: string): Length[] {
  return [...plainQuotes(text).matchAll(LENGTH)].map((m) => {
    const n = (i: number) => (m[i] === undefined ? 0 : Number(m[i]));
    const part = (i: number) =>
      n(i) + (m[i + 2] ? n(i + 1) / n(i + 2) : 0) + (m[i + 4] ? n(i + 3) / n(i + 4) : 0);
    return { inches: n(1) * 12 + part(2) + part(7), start: m.index, end: m.index + m[0].length };
  });
}

/** The first "A x B" in the text, in inches. */
export function findSize(text: string): [number, number] | null {
  const plain = plainQuotes(text);
  const found = findLengths(plain);
  for (let i = 0; i + 1 < found.length; i++) {
    if (/^\s*x\s*$/i.test(plain.slice(found[i]!.end, found[i + 1]!.start))) {
      return [found[i]!.inches, found[i + 1]!.inches];
    }
  }
  return null;
}

export function showLength(inches: number): string {
  const feet = Math.floor(inches / 12);
  const rest = Math.round((inches - feet * 12) * 100) / 100;
  return `${feet}'-${rest}"`;
}
