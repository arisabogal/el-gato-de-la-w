import { database } from "./db.mjs";
import { application, isDemo, operators } from "./http.mjs";
import { createChannel, seedHistory } from "./studio.mjs";
import { startWorker } from "./worker.mjs";
if (!process.env.APP_ORIGIN && process.env.RENDER_EXTERNAL_URL)
  process.env.APP_ORIGIN = new URL(process.env.RENDER_EXTERNAL_URL).origin;
const local = isDemo();
if (
  !local &&
  (!process.env.APP_ORIGIN ||
    !operators().some(
      (operator) =>
        Object.keys(operator.channels).length &&
        (/^[a-fA-F0-9]{64}$/.test(operator.keyHash ?? "") ||
          (process.env.WORKOS_CLIENT_ID?.trim() &&
            (operator.workosEmail || operator.workosUserId))),
    ))
)
  throw Error("Configure APP_ORIGIN and at least one operator sign-in method.");
if (
  process.env.NODE_ENV === "production" &&
  (!process.env.DATABASE_URL || !process.env.APP_ORIGIN?.startsWith("https://"))
)
  throw Error("Production requires PostgreSQL and an HTTPS APP_ORIGIN.");
const db = await database();
const tenants = local
  ? ["canal-demo", "studio"]
  : [...new Set(operators().flatMap((o) => Object.keys(o.channels)))];
for (const id of tenants) {
  if (!/^[a-z0-9_-]{1,64}$/.test(id)) throw Error("Invalid workspace ID");
  await createChannel(
    db,
    id,
    id === "canal-demo"
      ? "Canal de prueba"
      : id === "studio"
        ? "Studio Norte"
        : id,
    { seedRules: local && process.env.SEED_HISTORY === "true" },
  );
}
if (local && process.env.SEED_HISTORY === "true")
  await seedHistory(db, "canal-demo");
const worker =
  process.env.WORKER_MODE === "external"
    ? null
    : startWorker(db, {
        generate: local && process.env.SIM_GENERATOR === "true",
      });
const port = Number(process.env.PORT || 4317),
  host = local ? "127.0.0.1" : process.env.HOST || "127.0.0.1";
const server = application(db).listen(port, host, () =>
  console.log("El Gato de la W ready on " + host + ":" + port),
);
async function stop() {
  server.close();
  await worker?.stop();
  await db.close();
  process.exit(0);
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
