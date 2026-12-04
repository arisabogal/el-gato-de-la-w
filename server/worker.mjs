import { pathToFileURL } from "node:url";
import { database, rows, one } from "./db.mjs";
import { now, sleep, approved, liveProcessing } from "./config.mjs";
import { enqueue } from "./queue.mjs";
import { processOne, dispatch } from "./engine.mjs";
import {
  checkSubscription,
  validateGrant,
  reconcileLivestream,
  stopKickReceiptTest,
} from "./kick.mjs";
import { receiptEnabled, receiptRetention } from "./receipt.mjs";
import { synthetic } from "./fixtures.mjs";
export async function maintain(db) {
  const t = now();
  await db.tx(async (tx) => {
    await tx.query(
      "UPDATE decision SET status='uncertain',reason=CASE WHEN status='reversing' THEN 'reverse_worker_restart' ELSE 'worker_restart' END WHERE status IN ('sending','reversing') AND dispatched<$1",
      [t - 30000],
    );
    await tx.query("DELETE FROM reservation WHERE until_ms<$1", [t - 60000]);
    await tx.query("DELETE FROM oauth WHERE expiry<$1", [t]);
    await tx.query("DELETE FROM workos_login WHERE expiry<$1", [t]);
    await tx.query("DELETE FROM login_session WHERE expiry<$1", [t]);
    await tx.query(
      `UPDATE job j SET content=NULL,author=NULL,reply=NULL,badges=NULL FROM channel c WHERE c.id=j.channel AND (j.content IS NOT NULL OR j.author IS NOT NULL OR j.reply IS NOT NULL OR j.badges IS NOT NULL) AND j.received<$1-(COALESCE((c.settings->>'retention')::int,30)*60000::bigint)`,
      [t],
    );
    await tx.query("DELETE FROM job WHERE received<$1", [t - 86400000]);
    await tx.query("DELETE FROM usage WHERE ts<$1", [t - 32 * 86400000]);
    await tx.query("DELETE FROM kick_receipt WHERE received<$1", [
      t - receiptRetention,
    ]);
    await tx.query(
      "DELETE FROM policy_history h WHERE NOT EXISTS (SELECT 1 FROM decision d WHERE d.channel=h.channel AND d.version=h.version) AND NOT EXISTS (SELECT 1 FROM channel c WHERE c.id=h.channel AND c.version=h.version)",
    );
  });
}
export function startWorker(db, { generate = true, signal } = {}) {
  let nextSim = 0,
    nextClean = 0,
    nextHealth = 0,
    nextStreamCheck = 0,
    nextReceiptCheck = 0,
    nextBeat = 0,
    sequence = 0,
    stop = false;
  const housekeeping = (async () => {
    while (!stop && !signal?.aborted) {
      try {
        const t = now();
        if (t >= nextBeat) {
          nextBeat = t + 3000;
          await db.query(
            "INSERT INTO heartbeat VALUES('worker',$1) ON CONFLICT(id) DO UPDATE SET ts=excluded.ts",
            [t],
          );
        }
        if (t >= nextClean) {
          nextClean = t + 30000;
          await maintain(db);
        }
        if (t >= nextReceiptCheck) {
          nextReceiptCheck = t + 2000;
          const ended = await rows(
            db,
            "SELECT id FROM channel WHERE receipt_until>0 AND (receipt_until<=$1 OR NOT $2::boolean)",
            [t, receiptEnabled()],
          );
          for (const channel of ended) {
            try {
              await stopKickReceiptTest(db, channel.id);
            } catch {
              console.error("receipt_unsubscribe_retry");
            }
          }
        }
        if (t >= nextHealth) {
          nextHealth = t + 60000;
          for (const ch of await rows(
            db,
            "SELECT id FROM channel WHERE vault IS NOT NULL",
          )) {
            try {
              if (await validateGrant(db, ch.id)) {
                await reconcileLivestream(db, ch.id);
                await checkSubscription(db, ch.id);
              }
            } catch {
              await db.query(
                "UPDATE channel SET health='degraded' WHERE id=$1",
                [ch.id],
              );
            }
          }
        }
        if (t >= nextStreamCheck) {
          nextStreamCheck = t + 2500;
          const connected = await rows(
            db,
            `SELECT id, mode, stopped, stream_started, stream_checked, subscription, stream_subscription
             FROM channel WHERE vault IS NOT NULL AND receipt_until=0
             AND (mode='autonomous' OR subscription IS NOT NULL OR stream_subscription IS NOT NULL)`,
          );
          for (const ch of connected) {
            if (
              Boolean(ch.subscription) !== liveProcessing(ch, t) ||
              (ch.stream_subscription && !approved(ch.id))
            ) {
              try {
                await checkSubscription(db, ch.id);
              } catch {
                await db.query(
                  "UPDATE channel SET health='degraded' WHERE id=$1",
                  [ch.id],
                );
              }
            }
          }
        }
        if (generate && t >= nextSim) {
          nextSim =
            t + Math.max(500, Number(process.env.SIM_INTERVAL_MS || 2100));
          for (const ch of await rows(
            db,
            "SELECT * FROM channel WHERE mode='simulation' AND receipt_until=0",
          )) {
            await db.tx((tx) =>
              enqueue(tx, ch, [
                synthetic(ch, sequence++ + Math.floor(Math.random() * 191)),
              ]),
            );
          }
        }
        await sleep(150);
      } catch {
        console.error("maintenance_cycle_failed");
        await sleep(500);
      }
    }
  })();
  const loop = async (task, pause) => {
    let idle = pause;
    while (!stop && !signal?.aborted) {
      try {
        if (await task(db)) idle = pause;
        else {
          await sleep(idle);
          idle = Math.min(idle * 2, 500);
        }
      } catch {
        console.error("processing_cycle_failed");
        await sleep(250);
      }
    }
  };
  const running = Promise.all([
    housekeeping,
    loop(processOne, 24),
    loop(dispatch, 60),
  ]);
  return {
    stop: async () => {
      stop = true;
      await running;
    },
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (!process.env.DATABASE_URL)
    throw Error("Standalone workers require DATABASE_URL");
  const db = await database();
  const w = startWorker(db, { generate: process.env.SIM_GENERATOR === "true" });
  process.once("SIGTERM", async () => {
    await w.stop();
    await db.close();
  });
}
