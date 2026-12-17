import { readPdf } from "../../worker/src/core/readPdf";

interface Job { run: string; key: string; pages?: number[] }
interface Env { FILES: KVNamespace; JOBS: Queue<Job>; TEST_SECRET: string }

export default {
  // POST a list of jobs. Needs the secret, so strangers cannot start work.
  async fetch(req, env) {
    if (!env.TEST_SECRET || req.headers.get("x-test-secret") !== env.TEST_SECRET) {
      return new Response("Not found", { status: 404 });
    }
    const jobs = (await req.json()) as Job[];
    for (const body of jobs) await env.JOBS.send(body);
    return Response.json({ sent: jobs.length });
  },
  async queue(batch, env) {
    for (const msg of batch.messages) {
      const { run, key, pages } = msg.body;
      const file = await env.FILES.get(key, "arrayBuffer");
      if (!file) throw new Error(`${run}: file not found`);
      const result = await readPdf(new Uint8Array(file), pages);
      const all = result.pages.flatMap((p) => p.items);
      console.log(JSON.stringify({
        run,
        pages: result.pages.length,
        items: all.length,
        windowB: all.some((i) => i.text.trim() === `4'-6" x 4'-0"`),
      }));
    }
  },
} satisfies ExportedHandler<Env, Job>;
