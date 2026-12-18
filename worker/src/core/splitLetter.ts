/** Split a letter where every line is "1. ...", "2. ...". Any other layout returns null and needs the LLM. */
export function splitNumberedList(letter: string): string[] | null {
  const lines = letter.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const out: string[] = [];
  for (const line of lines) {
    const m = /^(\d{1,3})[.)]\s+(.+)$/.exec(line);
    if (!m || Number(m[1]) !== out.length + 1) return null;
    out.push(m[2]!);
  }
  return out.length ? out : null;
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** Keep the LLM honest: every mistake must be written in the letter, word for word. Returns null if not. */
export function validateSplit(raw: unknown, letter: string): string[] | null {
  const list = (raw as { mistakes?: unknown } | null)?.mistakes;
  if (!Array.isArray(list)) return null;
  const source = oneLine(letter);
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== "string") return null;
    const text = oneLine(item);
    if (!text) continue;
    if (!source.includes(text)) return null;
    out.push(text);
  }
  return out;
}
