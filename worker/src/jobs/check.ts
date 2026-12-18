import type { Client } from "pg";
import { checkMistake } from "../core/check";
import { findExtraChanges, TOO_MANY_CHANGES } from "../core/extraChanges";
import type { Form, Proof, Result } from "../core/types";
import { tx, withDb } from "../db";
import type { CheckMsg, Env } from "../env";
import { FileNotReady, loadDrawing } from "../files";
import { PROMPT_VERSION, readMistake } from "../services/llm";
import { failReview } from "./prepare";

interface Correction { id: string; review_id: string; text: string; status: string }

const findCorrection = async (db: Client, id: string) =>
  (await db.query("SELECT id, review_id, text, status FROM resubmittal.corrections WHERE id = $1", [id])).rows[0] as Correction | undefined;

async function hash(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The same sentence is paid for once. A new prompt or model makes a new key. */
async function formFor(db: Client, env: Env, sentence: string): Promise<Form> {
  const key = await hash(JSON.stringify([PROMPT_VERSION, env.GEMINI_MODEL, sentence]));
  const { rows } = await db.query("SELECT answer FROM resubmittal.llm_cache WHERE input_hash = $1", [key]);
  if (rows[0]) return rows[0].answer as Form;
  const { form } = await readMistake(env.GEMINI_API_KEY, env.GEMINI_MODEL, sentence);
  await db.query("INSERT INTO resubmittal.llm_cache (input_hash, answer) VALUES ($1, $2) ON CONFLICT DO NOTHING", [key, JSON.stringify(form)]);
  return form;
}

const proofColumns = (p: Proof | null) => [p?.value ?? null, p?.page ?? null, p?.box ?? null];

/** Check one mistake and save one result. Safe to run twice. */
export async function check({ correctionId }: CheckMsg, env: Env): Promise<void> {
  await withDb(env, async (db) => {
    const item = await findCorrection(db, correctionId);
    if (!item) return;
    if (item.status === "queued") {
      const form = await formFor(db, env, item.text);
      const [oldDoc, newDoc] = await Promise.all([loadDrawing(env, item.review_id, "old"), loadDrawing(env, item.review_id, "new")]);
      const result = checkMistake(form, item.text, oldDoc, newDoc);
      await tx(db, async () => {
        await db.query(
          `INSERT INTO resubmittal.results
             (correction_id, answer, reason, old_value, old_page, old_box, new_value, new_page, new_box)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (correction_id) DO UPDATE SET
             answer = EXCLUDED.answer, reason = EXCLUDED.reason,
             old_value = EXCLUDED.old_value, old_page = EXCLUDED.old_page, old_box = EXCLUDED.old_box,
             new_value = EXCLUDED.new_value, new_page = EXCLUDED.new_page, new_box = EXCLUDED.new_box,
             updated_at = now()`,
          [item.id, result.answer, result.reason, ...proofColumns(result.old), ...proofColumns(result.new)],
        );
        await db.query(
          "UPDATE resubmittal.corrections SET status = 'done', check_type = $2, target = $3, rule = $4 WHERE id = $1",
          [item.id, form.check_type, form.target, JSON.stringify(form.rule)],
        );
      });
    }
    await finishReview(db, env, item.review_id);
  });
}

/** The last try failed. The officer sees "Couldn't check" and can press Retry. */
export async function checkFailed({ correctionId }: CheckMsg, env: Env): Promise<void> {
  await withDb(env, async (db) => {
    await db.query("UPDATE resubmittal.corrections SET status = 'failed' WHERE id = $1 AND status = 'queued'", [correctionId]);
    const item = await findCorrection(db, correctionId);
    if (!item) return;
    try {
      await finishReview(db, env, item.review_id);
    } catch (e) {
      // Every earlier try already waited for this file, so it is really gone.
      if (!(e instanceof FileNotReady)) throw e;
      await failReview(env, item.review_id, "The drawings could not be opened. Please start again.");
    }
  });
}

/** When no mistake is waiting any more, save the changes nobody asked for and mark the review done. */
async function finishReview(db: Client, env: Env, reviewId: string): Promise<void> {
  const isReady = async () =>
    (await db.query(
      `SELECT 1 FROM resubmittal.reviews r WHERE id = $1 AND status = 'checking'
       AND NOT EXISTS (SELECT 1 FROM resubmittal.corrections WHERE review_id = r.id AND status = 'queued')`, [reviewId])).rowCount === 1;
  if (!(await isReady())) return;
  const [oldDoc, newDoc] = await Promise.all([loadDrawing(env, reviewId, "old"), loadDrawing(env, reviewId, "new")]);
  await tx(db, async () => {
    // The last two checks can end together. Only one of them may finish the review.
    await db.query("SELECT 1 FROM resubmittal.reviews WHERE id = $1 FOR UPDATE", [reviewId]);
    if (!(await isReady())) return;
    const { rows } = await db.query(
      `SELECT r.* FROM resubmittal.results r JOIN resubmittal.corrections c ON c.id = r.correction_id WHERE c.review_id = $1`, [reviewId]);
    const results = rows.map((r): Result => ({
      answer: r.answer, reason: r.reason,
      old: r.old_box && { value: r.old_value, page: r.old_page, box: r.old_box },
      new: r.new_box && { value: r.new_value, page: r.new_page, box: r.new_box },
    }));
    const found = findExtraChanges(oldDoc, newDoc, results);
    const tooMany = found.length > TOO_MANY_CHANGES;
    const extras = tooMany ? [] : found;
    const saved = await db.query("SELECT id, title, detail FROM resubmittal.extra_changes WHERE review_id = $1", [reviewId]);
    if (saved.rowCount) {
      // After a Retry, a change may now belong to a mistake. Remove it here and keep the officer's other decisions.
      const still = new Set(extras.map((e) => JSON.stringify([e.title, e.detail])));
      const gone = saved.rows.filter((r) => !still.has(JSON.stringify([r.title, r.detail]))).map((r) => r.id);
      await db.query("DELETE FROM resubmittal.extra_changes WHERE id = ANY($1::bigint[])", [gone]);
    } else {
      for (const [i, e] of extras.entries()) {
        await db.query(
          `INSERT INTO resubmittal.extra_changes
             (review_id, item_no, title, detail, old_value, old_page, old_box, new_value, new_page, new_box)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [reviewId, i + 1, e.title, e.detail, ...proofColumns(e.old), ...proofColumns(e.new)],
        );
      }
    }
    await db.query("UPDATE resubmittal.reviews SET status = 'done', too_many_changes = $2 WHERE id = $1", [reviewId, tooMany]);
  });
}
