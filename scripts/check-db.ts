/** Try the tables on the local database. Everything is rolled back at the end. */
import assert from "node:assert/strict";
import pg from "pg";

const db = new pg.Client({ connectionString: "postgresql://app:app@localhost:5434/resubmittal_check" });
await db.connect();
const one = async (sql: string, v: unknown[] = []) => (await db.query(sql, v)).rows[0];
const refuses = async (name: string, sql: string, v: unknown[]) => {
  await db.query("SAVEPOINT s");
  await assert.rejects(db.query(sql, v), name);
  await db.query("ROLLBACK TO s");
  console.log("ok  refuses", name);
};
try {
  await db.query("BEGIN");
  const { id: review } = await one("INSERT INTO resubmittal.reviews (project) VALUES ('Test') RETURNING id");
  const add = "INSERT INTO resubmittal.corrections (review_id, item_no, text, check_type) VALUES ($1, 1, 'Window B is too small, min 5 sq ft', 'number') ON CONFLICT DO NOTHING RETURNING id";
  const { id: correction } = await one(add, [review]);
  assert.equal(await one(add, [review]), undefined);
  console.log("ok  the same mistake is saved once");

  const save = `INSERT INTO resubmittal.results (correction_id, answer, reason, new_value, new_page, new_box)
    VALUES ($1, $2, 'test', '18 sq ft', 2, '{364,1394,440,1408}')
    ON CONFLICT (correction_id) DO UPDATE SET answer = EXCLUDED.answer, updated_at = now()`;
  await db.query(save, [correction, "not_sure"]);
  await db.query("UPDATE resubmittal.results SET officer = 'accepted' WHERE correction_id = $1", [correction]);
  await db.query(save, [correction, "fixed"]);
  const rows = (await db.query("SELECT answer, officer, new_box FROM resubmittal.results WHERE correction_id = $1", [correction])).rows;
  assert.deepEqual(rows, [{ answer: "fixed", officer: "accepted", new_box: [364, 1394, 440, 1408] }]);
  console.log("ok  a repeated job leaves one result and keeps the officer's decision");

  await refuses("an unknown answer", save, [correction, "maybe"]);
  await refuses("a box without 4 numbers", "UPDATE resubmittal.results SET new_box = '{1,2}' WHERE correction_id = $1", [correction]);

  await db.query("DELETE FROM resubmittal.reviews WHERE id = $1", [review]);
  assert.equal((await one("SELECT count(*)::int AS n FROM resubmittal.results WHERE correction_id = $1", [correction])).n, 0);
  console.log("ok  deleting a review deletes its mistakes and results");
} finally {
  await db.query("ROLLBACK");
  await db.end();
}
