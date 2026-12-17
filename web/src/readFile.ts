import { readPages, type PageText } from "../../worker/src/core/pageText";
import { loadPdf } from "./pdf";

export const MAX_MB = 25;

export interface ReadFile { name: string; file: File; sha256: string; pages: PageText[] }

/** A problem the officer can fix. The message is shown as it is. */
export class FileProblem extends Error {}

/** Open a PDF here in the browser and read its text. Nothing is sent anywhere. */
export async function readFile(file: File, onPage: (done: number, total: number) => void): Promise<ReadFile> {
  if (file.size > MAX_MB * 1024 * 1024) {
    throw new FileProblem(`This file is ${Math.ceil(file.size / 1024 / 1024)} MB. The limit is ${MAX_MB} MB.`);
  }
  const data = new Uint8Array(await file.arrayBuffer());
  // The PDF mark may come after a few other bytes.
  if (!new TextDecoder("latin1").decode(data.subarray(0, 1024)).includes("%PDF-")) {
    throw new FileProblem("This is not a PDF. Choose a PDF file.");
  }
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  const sha256 = [...hash].map((b) => b.toString(16).padStart(2, "0")).join("");
  const task = loadPdf(data);
  try {
    let doc;
    try {
      doc = await task.promise;
    } catch (e) {
      throw new FileProblem((e as Error).name === "PasswordException"
        ? "This PDF has a password. Save a copy without one and choose that."
        : "This PDF is damaged and cannot be opened.");
    }
    const pages = await readPages(doc, undefined, onPage);
    if (!pages.some((p) => p.items.length)) {
      throw new FileProblem("This PDF has no readable text. It may be a scan, and scans do not work yet.");
    }
    return { name: file.name, file, sha256, pages };
  } finally {
    await task.destroy();
  }
}
