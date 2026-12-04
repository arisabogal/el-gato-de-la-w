import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { database, one } from "../server/db.mjs";
import { createChannel } from "../server/studio.mjs";
import { enqueue } from "../server/queue.mjs";
import { processOne, dispatch } from "../server/engine.mjs";
import { synthetic } from "../server/fixtures.mjs";
import { sleep } from "../server/config.mjs";
import { mockProvider } from "../server/inference.mjs";
if (process.env.DATABASE_URL || process.env.ENABLE_LIVE === "true")
  throw Error("Load tests require an isolated local database.");
const seconds = Number(process.env.LOAD_SECONDS || 30),
  rates = [10, 25, 100, 500],
  report = [];
for (const rate of rates) {
  const dir = await mkdtemp(join(tmpdir(), "el-gato-de-la-w-load-"));
  const db = await database("", dir);
  try {
    await createChannel(db, "synthetic", "Synthetic");
    const ch = await one(db, "SELECT * FROM channel");
    let accepted = 0,
      peak = 0,
      rejected = 0,
      done = false,
      counter = 0;
    const start = performance.now(),
      target = rate * seconds;
    const worker = (async () => {
      while (!done) {
        if (!(await processOne(db, { provider: mockProvider }))) await sleep(8);
      }
    })();
    let sampled = 0;
    while (counter < target) {
      const due = Math.min(
        target,
        Math.floor(((performance.now() - start) * rate) / 1000),
      );
      const n = Math.min(200, due - counter);
      if (n < 1) {
        await sleep(12);
        continue;
      }
      const messages = Array.from({ length: n }, (_, i) =>
        synthetic(ch, counter + i),
      );
      counter += n;
      try {
        accepted += await db.tx((tx) => enqueue(tx, ch, messages));
      } catch (e) {
        if (e.code !== "queue_full") throw e;
        rejected += n;
      }
      if (performance.now() - sampled > 120) {
        sampled = performance.now();
        const q = await one(
          db,
          "SELECT count(*) AS n FROM job WHERE state IN ('queued','leased')",
        );
        peak = Math.max(peak, Number(q.n));
      }
    }
    const ingestSeconds = (performance.now() - start) / 1000,
      finish = performance.now() + 6500;
    while (
      performance.now() < finish &&
      Number(
        (
          await one(
            db,
            "SELECT count(*) AS n FROM job WHERE state IN ('queued','leased')",
          )
        ).n,
      ) > 0
    )
      await sleep(25);
    done = true;
    await worker;
    const result = await one(
      db,
      `SELECT count(*) AS decided,COALESCE(percentile_cont(.95) WITHIN GROUP(ORDER BY elapsed),0) AS e2e_p95_ms,
 COALESCE(percentile_cont(.99) WITHIN GROUP(ORDER BY elapsed),0) AS e2e_p99_ms,COALESCE(percentile_cont(.95) WITHIN GROUP(ORDER BY latency),0) AS local_inference_p95_ms FROM decision`,
    );
    const jobs = (
      await db.query("SELECT state,count(*) AS n FROM job GROUP BY state")
    ).rows;
    const mockOutbound = await dispatch(db, () => {
      throw Error("synthetic egress attempted");
    });
    const row = {
      rate,
      seconds,
      accepted,
      rejected,
      achieved_ingest_mps: +(accepted / ingestSeconds).toFixed(1),
      peak_sampled_queue: peak,
      ...result,
      jobs,
      outbound: mockOutbound,
      actual_provider_cost_usd: 0,
    };
    report.push(row);
    console.log(JSON.stringify(row));
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}
if (process.env.LOAD_REPORT)
  await writeFile(
    process.env.LOAD_REPORT,
    JSON.stringify(
      {
        adapter: "PGlite disk + local mock, one worker, single channel",
        results: report,
      },
      null,
      2,
    ),
  );
