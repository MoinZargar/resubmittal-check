import { splitNumberedList } from "../core/splitLetter";
import { tx, withDb } from "../db";
import type { Env, PrepareMsg } from "../env";
import { splitLetter } from "../services/llm";

const MAX_MISTAKES = 60;

/** Split the letter into mistakes, save them, and send one check job for each. Safe to run twice. */
export async function prepare({ reviewId }: PrepareMsg, env: Env): Promise<void> {
  await withDb(env, async (db) => {
    const { rows } = await db.query("SELECT letter_text, status FROM resubmittal.reviews WHERE id = $1", [reviewId]);
    const review = rows[0] as { letter_text: string; status: string } | undefined;
    if (!review || review.status === "done" || review.status === "failed") return;

    if (review.status === "preparing") {
      const mistakes = splitNumberedList(review.letter_text)
        ?? (await splitLetter(env.GEMINI_API_KEY, env.GEMINI_MODEL, review.letter_text));
      const problem = !mistakes.length ? "We found no corrections in this list."
        : mistakes.length > MAX_MISTAKES ? `This list has ${mistakes.length} corrections. The most we can check at once is ${MAX_MISTAKES}.`
        : null;
      if (problem) {
        await failReview(env, reviewId, problem);
        return;
      }
      await tx(db, async () => {
        // Lock the review, so two copies of this job cannot both save a list.
        const { rows: now } = await db.query("SELECT status FROM resubmittal.reviews WHERE id = $1 FOR UPDATE", [reviewId]);
        if (now[0]?.status !== "preparing") return;
        await db.query(
          `INSERT INTO resubmittal.corrections (review_id, item_no, text)
           SELECT $1, n, t FROM unnest($2::text[]) WITH ORDINALITY AS x(t, n)
           ON CONFLICT (review_id, item_no) DO NOTHING`,
          [reviewId, mistakes],
        );
        await db.query("UPDATE resubmittal.reviews SET status = 'checking' WHERE id = $1", [reviewId]);
      });
    }

    // A repeated job sends these again. That is safe: a finished check stops at once.
    const { rows: waiting } = await db.query(
      "SELECT id FROM resubmittal.corrections WHERE review_id = $1 AND status = 'queued' ORDER BY item_no", [reviewId]);
    if (waiting.length) await env.CHECKS_Q.sendBatch(waiting.map((r) => ({ body: { correctionId: String(r.id) } })));
  });
}

export async function failReview(env: Env, reviewId: string, error: string): Promise<void> {
  await withDb(env, (db) => db.query(
    "UPDATE resubmittal.reviews SET status = 'failed', error = $2 WHERE id = $1 AND status <> 'done'", [reviewId, error]));
}
