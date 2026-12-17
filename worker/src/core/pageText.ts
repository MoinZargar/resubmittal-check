/** One piece of text. box is [left, top, right, bottom] in PDF points, origin top left of the page as displayed. */
export interface TextItem {
  text: string;
  box: [number, number, number, number];
}

export interface PageText {
  page: number;
  width: number;
  height: number;
  items: TextItem[];
}

type Matrix = readonly number[];

/** Map a point through a PDF matrix [a b c d e f]. */
function apply(m: Matrix, x: number, y: number): [number, number] {
  return [m[0]! * x + m[2]! * y + m[4]!, m[1]! * x + m[3]! * y + m[5]!];
}

const round = (n: number) => Math.round(n * 10) / 10;

/**
 * Text starts at a point and runs along its own direction, which can be rotated.
 * Map the four corners to the displayed page and take the surrounding rectangle.
 */
export function textBox(
  transform: Matrix,
  width: number,
  viewport: Matrix,
): [number, number, number, number] {
  const [a, b, c, d, e, f] = transform as [number, number, number, number, number, number];
  const along = Math.hypot(a, b) || 1;
  const ux = (a / along) * width;
  const uy = (b / along) * width;
  const corners = [
    [e, f],
    [e + ux, f + uy],
    [e + c, f + d],
    [e + ux + c, f + uy + d],
  ].map(([x, y]) => apply(viewport, x!, y!));
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  return [round(Math.min(...xs)), round(Math.min(...ys)), round(Math.max(...xs)), round(Math.max(...ys))];
}

/** The part of a pdf.js document we use. The browser and Node open PDFs with different builds. */
interface PdfDocument {
  numPages: number;
  getPage(n: number): Promise<{
    getViewport(o: { scale: number }): { width: number; height: number; transform: Matrix };
    getTextContent(): Promise<{ items: object[] }>;
    cleanup(): unknown;
  }>;
}
interface PdfText { str: string; transform: number[]; width: number }

/** Read text with positions. Pass pages to read only some of them (1 is the first page). */
export async function readPages(
  doc: PdfDocument,
  pages = Array.from({ length: doc.numPages }, (_, i) => i + 1),
  onPage?: (done: number, total: number) => void,
): Promise<PageText[]> {
  const out: PageText[] = [];
  for (const number of pages) {
    const page = await doc.getPage(number);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const items: TextItem[] = [];
    for (const item of content.items) {
      if (!("str" in item)) continue;
      const { str, transform, width } = item as PdfText;
      if (str.trim()) items.push({ text: str, box: textBox(transform, width, viewport.transform) });
    }
    out.push({ page: number, width: viewport.width, height: viewport.height, items });
    page.cleanup();
    onPage?.(out.length, pages.length);
  }
  return out;
}

/** Plain text in reading order, for a normal letter. */
export function plainText(pages: PageText[]): string {
  return pages.map(({ items }) => {
    const lines: TextItem[][] = [];
    for (const item of [...items].sort((a, b) => a.box[3] - b.box[3])) {
      const line = lines.at(-1);
      const size = item.box[3] - item.box[1];
      if (line && Math.abs(line[0]!.box[3] - item.box[3]) < size * 0.5) line.push(item);
      else lines.push([item]);
    }
    return lines
      .map((l) => l.sort((a, b) => a.box[0] - b.box[0]).map((i) => i.text.trim()).join(" "))
      .join("\n");
  }).join("\n");
}
