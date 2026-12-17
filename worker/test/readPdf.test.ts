import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { readPdf, type PageText } from "../src/core/readPdf";

const sample = (name: string) => resolve(import.meta.dirname, "../../samples", name);
const key = JSON.parse(readFileSync(sample("answer-key.json"), "utf8"));
const docs: Record<string, PageText[]> = {};

beforeAll(async () => {
  for (const kind of ["old", "new"]) {
    docs[kind] = (await readPdf(new Uint8Array(readFileSync(sample(`${kind}.pdf`))))).pages;
  }
}, 120_000);

describe("readPdf on the sample drawings", () => {
  it("reads all 10 pages at the displayed size", () => {
    for (const kind of ["old", "new"]) {
      expect(docs[kind]).toHaveLength(10);
      expect([docs[kind]![1]!.width, docs[kind]![1]!.height]).toEqual([2592, 1728]);
    }
  });

  it("finds the changed value and not the old one", () => {
    const texts = (kind: string) => docs[kind]![1]!.items.map((i) => i.text.trim());
    expect(texts("old")).toContain(`2'-0" x 2'-0"`);
    expect(texts("new")).toContain(`4'-6" x 4'-0"`);
    expect(texts("new")).not.toContain(`2'-0" x 2'-0"`);
  });

  // The key's boxes were made by a different PDF library, so this checks the positions too.
  it("puts boxes where the answer key says they are", () => {
    for (const item of key.items) {
      for (const kind of ["old", "new"]) {
        const box = item[`${kind}_box`];
        if (!box) continue;
        const [x, y] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
        const hit = docs[kind]![item[`${kind}_page`] - 1]!.items.find(
          ({ box: b }) => b[0] <= x && x <= b[2] && b[1] <= y && y <= b[3],
        );
        expect(hit, `mistake ${item.id} ${kind}`).toBeDefined();
        expect(Math.abs(hit!.box[0] - box[0])).toBeLessThan(4);
        expect(Math.abs(hit!.box[2] - box[2])).toBeLessThan(4);
      }
    }
  });
});
