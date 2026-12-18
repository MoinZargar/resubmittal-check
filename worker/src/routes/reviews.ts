import { Hono } from "hono";
import { tx, withDb } from "../db";
import type { Env } from "../env";
import { KEEP_SECONDS, parseDrawing, pdfKey, textKey, type Kind } from "../files";

const MAX_LETTER = 50_000;
const MAX_FILE = 25 * 1024 * 1024; // the largest value KV can hold
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const OFFICER = ["waiting", "accepted", "rejected"];

const isKind = (s: string): s is Kind => s === "old" || s === "new";

export const reviews = new Hono<{ Bindings: Env }>();

reviews.use("/:id/*", async (c, next) => {
  if (!UUID.test(c.req.param("id"))) return c.json({ error: "This review does not exist." }, 404);
  await next();
});

reviews.post("/", async (c) => {
  const body = await c.req.json().catch(() => null) as { project?: unknown; letter?: unknown } | null;
  const letter = typeof body?.letter === "string" ? body.letter.trim() : "";
  const project = typeof body?.project === "string" ? body.project.trim().slice(0, 200) : "";
  if (!letter) return c.json({ error: "Add your correction list." }, 400);
  if (letter.length > MAX_LETTER) return c.json({ error: "This correction list is too long." }, 400);
  return withDb(c.env, (db) => tx(db, async () => {
    // One at a time, so requests sent together cannot pass the daily limit.
    await db.query("SELECT pg_advisory_xact_lock(hashtext('resubmittal.daily_limit'))");
    const { rows } = await db.query("SELECT count(*)::int AS n FROM resubmittal.reviews WHERE created_at > now() - interval '1 day'");
    if (rows[0].n >= Number(c.env.DAILY_REVIEWS)) return c.json({ error: "The free daily limit is reached. Please try again tomorrow." }, 429);
    const made = await db.query("INSERT INTO resubmittal.reviews (project, letter_text) VALUES ($1, $2) RETURNING id", [project || null, letter]);
    return c.json({ id: made.rows[0].id as string }, 201);
  }));
});

/** Files can only be added before the check starts. */
const acceptsFiles = `EXISTS (SELECT 1 FROM resubmittal.reviews WHERE id = $1 AND status = 'preparing')`;

reviews.put("/:id/files/:kind", async (c) => {
  const { id, kind } = c.req.param();
  if (!isKind(kind)) return c.json({ error: "not_found" }, 404);
  if (Number(c.req.header("content-length") ?? 0) > MAX_FILE) return c.json({ error: "This file is too big. The limit is 25 MB." }, 413);
  const data = await c.req.arrayBuffer();
  if (data.byteLength > MAX_FILE) return c.json({ error: "This file is too big. The limit is 25 MB." }, 413);
  if (!new TextDecoder("latin1").decode(data.slice(0, 1024)).includes("%PDF-")) return c.json({ error: "This is not a PDF." }, 400);
  const sha = c.req.header("x-file-sha256") ?? "";
  return withDb(c.env, async (db) => {
    if (!(await db.query(`SELECT 1 WHERE ${acceptsFiles}`, [id])).rowCount) return c.json({ error: "This review cannot take files." }, 409);
    await c.env.FILES.put(pdfKey(id, kind), data, { expirationTtl: KEEP_SECONDS });
    await db.query(
      `INSERT INTO resubmittal.files (review_id, kind, file_key, sha256) VALUES ($1, $2, $3, $4)
       ON CONFLICT (review_id, kind) DO UPDATE SET sha256 = EXCLUDED.sha256, text_key = NULL`,
      [id, kind, pdfKey(id, kind), /^[0-9a-f]{64}$/.test(sha) ? sha : null],
    );
    return c.json({ ok: true });
  });
});

reviews.put("/:id/text/:kind", async (c) => {
  const { id, kind } = c.req.param();
  if (!isKind(kind)) return c.json({ error: "not_found" }, 404);
  const body = await c.req.text();
  const pages = body.length <= MAX_FILE / 2 ? parseDrawing(body) : null;
  if (!pages) return c.json({ error: "The text of this drawing could not be used." }, 400);
  return withDb(c.env, async (db) => {
    const { rowCount } = await db.query(
      `SELECT 1 FROM resubmittal.files WHERE review_id = $1 AND kind = $2 AND ${acceptsFiles}`, [id, kind]);
    if (!rowCount) return c.json({ error: "Send the PDF first." }, 409);
    await c.env.FILES.put(textKey(id, kind), JSON.stringify(pages), { expirationTtl: KEEP_SECONDS });
    await db.query("UPDATE resubmittal.files SET text_key = $3 WHERE review_id = $1 AND kind = $2", [id, kind, textKey(id, kind)]);
    return c.json({ ok: true });
  });
});

reviews.post("/:id/start", async (c) => {
  const id = c.req.param("id");
  const { rows } = await withDb(c.env, (db) => db.query(
    `SELECT status, (SELECT count(*)::int FROM resubmittal.files WHERE review_id = r.id AND text_key IS NOT NULL) AS files
     FROM resubmittal.reviews r WHERE id = $1`, [id]));
  if (!rows[0]) return c.json({ error: "This review does not exist." }, 404);
  if (rows[0].files < 2) return c.json({ error: "Both drawings are needed." }, 409);
  if (rows[0].status === "preparing") await c.env.PREPARE_Q.send({ reviewId: id });
  return c.json({ ok: true }, 202);
});

type Row = Record<string, any>;
const proof = (r: Row, side: Kind) =>
  r[`${side}_box`] ? { page: r[`${side}_page`], box: r[`${side}_box`], value: r[`${side}_value`] } : null;

reviews.get("/:id", async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "This review does not exist." }, 404);
  return withDb(c.env, async (db) => {
    const review = (await db.query("SELECT project, status, error, created_at, too_many_changes FROM resubmittal.reviews WHERE id = $1", [id])).rows[0] as Row | undefined;
    if (!review) return c.json({ error: "This review does not exist." }, 404);
    const items = await db.query(
      `SELECT c.id, c.item_no, c.text, c.status, r.* FROM resubmittal.corrections c
       LEFT JOIN resubmittal.results r ON r.correction_id = c.id WHERE c.review_id = $1 ORDER BY c.item_no`, [id]);
    const extras = await db.query("SELECT * FROM resubmittal.extra_changes WHERE review_id = $1 ORDER BY item_no", [id]);
    return c.json({
      id, project: review.project, status: review.status, error: review.error, createdAt: review.created_at, tooManyChanges: review.too_many_changes,
      mistakes: items.rows.map((r) => ({
        id: r.id, no: r.item_no, text: r.text, status: r.status,
        answer: r.answer, reason: r.reason, old: proof(r, "old"), new: proof(r, "new"), officer: r.officer ?? "waiting",
      })),
      extras: extras.rows.map((r) => ({
        id: r.id, title: r.title, detail: r.detail, old: proof(r, "old"), new: proof(r, "new"), officer: r.officer,
      })),
    });
  });
});

reviews.get("/:id/files/:kind", async (c) => {
  const { id, kind } = c.req.param();
  const file = isKind(kind) ? await c.env.FILES.get(pdfKey(id, kind), "stream") : null;
  if (!file) return c.json({ error: "This file is gone. Files are kept for 7 days." }, 404);
  return new Response(file, { headers: {
    "content-type": "application/pdf", "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff",
  } });
});

/** Save the officer's decision on a mistake or on an extra change. */
reviews.patch("/:id/:list/:item", async (c) => {
  const { id, list, item } = c.req.param();
  const officer = ((await c.req.json().catch(() => null)) as { officer?: string } | null)?.officer ?? "";
  if (!OFFICER.includes(officer)) return c.json({ error: "Unknown decision." }, 400);
  if (!/^\d{1,18}$/.test(item)) return c.json({ error: "not_found" }, 404);
  const sql = list === "mistakes"
    ? `UPDATE resubmittal.results SET officer = $3, updated_at = now()
       WHERE correction_id = (SELECT id FROM resubmittal.corrections WHERE id = $2 AND review_id = $1)`
    : list === "extras" ? "UPDATE resubmittal.extra_changes SET officer = $3 WHERE id = $2 AND review_id = $1" : null;
  if (!sql) return c.json({ error: "not_found" }, 404);
  const { rowCount } = await withDb(c.env, (db) => db.query(sql, [id, item, officer]));
  return rowCount ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
});

/** Try a failed mistake again. */
reviews.post("/:id/mistakes/:item/retry", async (c) => {
  const { id, item } = c.req.param();
  if (!/^\d{1,18}$/.test(item)) return c.json({ error: "not_found" }, 404);
  const found = await withDb(c.env, (db) => tx(db, async () => {
    const { rowCount } = await db.query(
      "UPDATE resubmittal.corrections SET status = 'queued' WHERE id = $2 AND review_id = $1 AND status = 'failed'", [id, item]);
    if (rowCount) await db.query("UPDATE resubmittal.reviews SET status = 'checking' WHERE id = $1", [id]);
    return rowCount;
  }));
  if (!found) return c.json({ error: "This correction is not waiting for a retry." }, 409);
  await c.env.CHECKS_Q.send({ correctionId: item });
  return c.json({ ok: true }, 202);
});
