/** Copy what the website needs: pdf.js fonts, the sample PDFs and the sample's saved result. */
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { checkMistake } from "../worker/src/core/check";
import { findExtraChanges } from "../worker/src/core/extraChanges";
import { readPdf } from "../worker/src/core/readPdf";
import type { Form } from "../worker/src/core/types";

const PUBLIC = "web/public";
mkdirSync(`${PUBLIC}/sample`, { recursive: true });
for (const dir of ["standard_fonts", "wasm"]) {
  cpSync(`node_modules/pdfjs-dist/${dir}`, `${PUBLIC}/pdfjs/${dir}`, { recursive: true });
}
for (const f of ["old.pdf", "new.pdf"]) cpSync(`samples/${f}`, `${PUBLIC}/sample/${f}`);

// Forms the LLM really returned for the first 12 mistakes. Our code works out the answers again.
const saved = JSON.parse(readFileSync("samples/scores/gemini-3.5-flash-lite.json", "utf8"));
const rows = (saved.rows as { id: number; mistake: string; form: Form }[]).filter((r) => r.id <= 12);
const load = async (f: string) => (await readPdf(new Uint8Array(readFileSync(`samples/${f}`)))).pages;
const [before, after] = [await load("old.pdf"), await load("new.pdf")];
const mistakes = rows.map((r) => ({ id: r.id, text: r.mistake, status: "done", ...checkMistake(r.form, r.mistake, before, after) }));
writeFileSync(`${PUBLIC}/sample/review.json`, JSON.stringify({
  project: "Small house, plan C",
  oldPdf: "/sample/old.pdf",
  newPdf: "/sample/new.pdf",
  mistakes,
  extra: findExtraChanges(before, after, mistakes).map((x, i) => ({ id: `x${i}`, ...x })),
}));
