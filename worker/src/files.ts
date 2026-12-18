import type { Drawing } from "./core/types";
import type { Env } from "./env";

export type Kind = "old" | "new";
export const KEEP_SECONDS = 7 * 24 * 60 * 60;
export const pdfKey = (reviewId: string, kind: Kind) => `${reviewId}/${kind}.pdf`;
export const textKey = (reviewId: string, kind: Kind) => `${reviewId}/${kind}.json`;

/** A new KV key can take about a minute to appear everywhere, so this is worth trying again later. */
export class FileNotReady extends Error {}

export async function loadDrawing(env: Env, reviewId: string, kind: Kind): Promise<Drawing> {
  const pages = await env.FILES.get<Drawing>(textKey(reviewId, kind), "json");
  if (!pages) throw new FileNotReady(`The text of the ${kind} drawing is not there yet`);
  return pages;
}

const isNumber = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** The browser reads the PDF, so check the shape of what it sends. Returns null if it is wrong. */
export function parseDrawing(json: string): Drawing | null {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (!Array.isArray(raw) || !raw.length || raw.length > 300) return null;
  const out: Drawing = [];
  for (const p of raw) {
    if (!p || !Number.isInteger(p.page) || p.page < 1 || !isNumber(p.width) || !isNumber(p.height) || !Array.isArray(p.items)) return null;
    const items: Drawing[number]["items"] = [];
    for (const i of p.items) {
      if (typeof i?.text !== "string" || !Array.isArray(i.box) || i.box.length !== 4 || !i.box.every(isNumber)) return null;
      items.push({ text: i.text, box: i.box });
    }
    out.push({ page: p.page, width: p.width, height: p.height, items });
  }
  return out;
}
