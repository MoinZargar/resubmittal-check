import { findLengths, plainQuotes } from "./lengths";
import type { CheckType, Condition, Field, Form } from "./types";

export const CHECK_TYPES: CheckType[] = ["number", "distance", "present", "text", "count", "other"];
export const FIELDS: Field[] = ["area", "width", "height", "length", "ceiling_height", "headroom"];
const UNITS: Condition["unit"][] = ["ft", "in", "sq ft"];

const MIN_WORDS = /\b(min|minimum|at least|no less|not less|too (small|narrow|low|short))\b/i;
const MAX_WORDS = /\b(max|maximum|at most|no more|not more|not exceed|exceeds?|too (big|large|wide|high|tall))\b/i;

/** Is this number really written in the sentence? */
function isWritten(n: number, unit: Condition["unit"], sentence: string): boolean {
  if (unit === "sq ft") {
    return [...sentence.replace(/(\d),(?=\d{3})/g, "$1").matchAll(/\d+(?:\.\d+)?/g)].some((m) => Number(m[0]) === n);
  }
  const inches = unit === "ft" ? n * 12 : n;
  return findLengths(sentence).some((l) => Math.abs(l.inches - inches) < 0.05);
}

/**
 * Check what the LLM returned. A number that is not in the officer's sentence, or a limit in the
 * wrong direction, is removed. The check then answers Not sure. Returns null if the shape is wrong.
 */
export function validateForm(raw: unknown, sentence: string): Form | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.target !== "string" || !CHECK_TYPES.includes(r.check_type as CheckType)) return null;
  const text = plainQuotes(sentence);
  const form: Form = { target: r.target.trim().slice(0, 200), check_type: r.check_type as CheckType, rule: {} };
  if (typeof r.item === "string" && r.item.trim()) form.rule.item = r.item.trim().slice(0, 200);
  if (Array.isArray(r.conditions)) {
    form.rule.conditions = [];
    for (const c of r.conditions as Record<string, unknown>[]) {
      if (!FIELDS.includes(c?.field as Field) || !UNITS.includes(c.unit as Condition["unit"])) return null;
      const unit = c.unit as Condition["unit"];
      const good: Condition = { field: c.field as Field, unit };
      const onlyMin = MIN_WORDS.test(text) && !MAX_WORDS.test(text);
      const onlyMax = MAX_WORDS.test(text) && !MIN_WORDS.test(text);
      if (typeof c.min === "number" && isWritten(c.min, unit, text) && !onlyMax) good.min = c.min;
      if (typeof c.max === "number" && isWritten(c.max, unit, text) && !onlyMin) good.max = c.max;
      form.rule.conditions.push(good);
    }
  }
  return form;
}
