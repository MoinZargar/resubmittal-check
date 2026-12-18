/** Read the text of the generated reviews once and keep it, so scoring is fast. Part n of m: read-reviews.ts <n> <m> */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { readPdf } from "../worker/src/core/readPdf";

const [part, parts] = process.argv.slice(2).map(Number) as [number, number];
const DIR = "samples/generated";
const files = readdirSync(DIR, { withFileTypes: true }).filter((d) => d.isDirectory())
  .flatMap((d) => ["old", "new"].map((k) => `${DIR}/${d.name}/${k}`));
for (const [i, f] of files.entries()) {
  if (i % parts !== part || existsSync(`${f}.json`)) continue;
  const t = Date.now();
  writeFileSync(`${f}.json`, JSON.stringify((await readPdf(new Uint8Array(readFileSync(`${f}.pdf`)))).pages));
  console.log(f, Date.now() - t, "ms");
}
