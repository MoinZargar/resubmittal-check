/** Run db/migrations/*.sql in name order. Uses the local database unless DATABASE_URL is set in the shell. */
import { readdirSync, readFileSync } from "node:fs";
import pg from "pg";

const LOCAL_DB = "postgresql://app:app@localhost:5434/resubmittal_check";

const client = new pg.Client({ connectionString: process.env.DATABASE_URL ?? LOCAL_DB });
try {
  await client.connect();
  for (const file of readdirSync("db/migrations").filter((f) => f.endsWith(".sql")).sort()) {
    await client.query(`BEGIN; ${readFileSync(`db/migrations/${file}`, "utf8")}; COMMIT;`);
    console.log(`applied ${file}`);
  }
} catch (e) {
  console.error("migrate failed:", String((e as Error).message).replace(/postgres(ql)?:\/\/\S+/g, "<db-url>"));
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
