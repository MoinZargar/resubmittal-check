import { getDocumentProxy } from "unpdf";
import { readPages, type PageText } from "./pageText";

export type { PageText, TextItem } from "./pageText";

/** Open and read a PDF in Node. The browser uses pdf.js with readPages instead. */
export async function readPdf(data: Uint8Array, pages?: number[]): Promise<{ pageCount: number; pages: PageText[] }> {
  const doc = await getDocumentProxy(data);
  try {
    return { pageCount: doc.numPages, pages: await readPages(doc, pages) };
  } finally {
    await doc.loadingTask.destroy();
  }
}
