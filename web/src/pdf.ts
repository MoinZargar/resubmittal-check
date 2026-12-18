import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl;

const FILES = { standardFontDataUrl: "/pdfjs/standard_fonts/", wasmUrl: "/pdfjs/wasm/" };
export const loadPdf = (data: Uint8Array) => getDocument({ data, ...FILES });

const open = new Map<string, Promise<PDFDocumentProxy>>();

/** Each PDF is loaded once and kept. */
export function openPdf(url: string): Promise<PDFDocumentProxy> {
  let doc = open.get(url);
  if (!doc) {
    doc = getDocument({ url, ...FILES }).promise;
    doc.catch(() => open.delete(url));
    open.set(url, doc);
  }
  return doc;
}

/** What a pane shows: a page, the point in its centre, and pixels per PDF point. */
export interface View { page: number; x: number; y: number; scale: number }

export interface PageSize { width: number; height: number }

/** The size of every page in PDF points. */
export async function pageSizes(url: string): Promise<PageSize[]> {
  const doc = await openPdf(url);
  return Promise.all(Array.from({ length: doc.numPages }, async (_, i) => {
    const { width, height } = (await doc.getPage(i + 1)).getViewport({ scale: 1 });
    return { width, height };
  }));
}

export const clampScale = (s: number) => Math.min(8, Math.max(0.1, s));

/** Draw the part of a page that the pane shows. */
export async function drawView(
  url: string, view: View, width: number, height: number, signal: AbortSignal,
): Promise<HTMLCanvasElement | null> {
  const page = await (await openPdf(url)).getPage(view.page);
  if (signal.aborted) return null;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const task = page.render({
    canvas,
    viewport: page.getViewport({
      scale: view.scale * dpr,
      offsetX: (width / 2 - view.x * view.scale) * dpr,
      offsetY: (height / 2 - view.y * view.scale) * dpr,
    }),
  });
  signal.addEventListener("abort", () => task.cancel());
  try {
    await task.promise;
    return signal.aborted ? null : canvas;
  } catch (e) {
    if (signal.aborted) return null;
    throw e;
  }
}

const OLD_COLOUR = "#d4380d";
const NEW_COLOUR = "#0a6ed1";

/** Lay both drawings over each other. Lines in both turn dark, changes keep their colour. */
export function overlay(before: HTMLCanvasElement, after: HTMLCanvasElement): HTMLCanvasElement {
  const tint = (c: HTMLCanvasElement, colour: string) => {
    const g = c.getContext("2d")!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = "lighten";
    g.fillStyle = colour;
    g.fillRect(0, 0, c.width, c.height);
  };
  tint(before, OLD_COLOUR);
  tint(after, NEW_COLOUR);
  const g = before.getContext("2d")!;
  g.globalCompositeOperation = "multiply";
  g.drawImage(after, 0, 0);
  return before;
}
