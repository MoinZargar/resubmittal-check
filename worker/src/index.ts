import { Hono } from "hono";
import type { CheckMsg, Env, PrepareMsg } from "./env";
import { FileNotReady } from "./files";
import { check, checkFailed } from "./jobs/check";
import { failReview, prepare } from "./jobs/prepare";
import { reviews } from "./routes/reviews";

const app = new Hono<{ Bindings: Env }>();
app.route("/api/reviews", reviews);
app.all("/api/*", (c) => c.json({ error: "not_found" }, 404));
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

/** Logs must not show the database address, which holds a password. */
const errorText = (e: unknown) => String((e as Error)?.message ?? e).replace(/postgres(ql)?:\/\/\S+/g, "<db-url>").slice(0, 300);

app.onError((e, c) => {
  console.error(JSON.stringify({ event: "http_error", path: c.req.path, error: errorText(e) }));
  return c.json({ error: "Something went wrong. Please try again." }, 500);
});

async function run(queue: string, body: unknown, env: Env): Promise<void> {
  switch (queue) {
    case "resub-prepare-q": return prepare(body as PrepareMsg, env);
    case "resub-checks-q": return check(body as CheckMsg, env);
    case "resub-prepare-dlq": return failReview(env, (body as PrepareMsg).reviewId, "We could not read this correction list. Please start again.");
    case "resub-checks-dlq": return checkFailed(body as CheckMsg, env);
    default: throw new Error(`Unknown queue ${queue}`);
  }
}

export default {
  fetch: app.fetch,
  async queue(batch: MessageBatch<unknown>, env: Env): Promise<void> {
    for (const msg of batch.messages) {
      try {
        await run(batch.queue, msg.body, env);
        msg.ack();
      } catch (e) {
        // Wait 10, 20, 40 seconds. A file that is not there yet needs at least a minute.
        const delaySeconds = e instanceof FileNotReady ? 60 : 10 * 2 ** (msg.attempts - 1);
        console.warn(JSON.stringify({ event: "retry", queue: batch.queue, attempt: msg.attempts, delaySeconds, error: errorText(e) }));
        msg.retry({ delaySeconds });
      }
    }
  },
} satisfies ExportedHandler<Env>;
