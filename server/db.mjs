import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";

pg.types.setTypeParser(20, Number);
export async function database(
  url = process.env.DATABASE_URL,
  directory = process.env.DATA_DIR || ".data",
) {
  if (url) {
    const pool = new pg.Pool({ connectionString: url, max: 12 });
    const db = {
      query: (sql, args) => pool.query(sql, args),
      tx: async (fn) => {
        const c = await pool.connect();
        try {
          await c.query("BEGIN");
          const result = await fn(c);
          await c.query("COMMIT");
          return result;
        } catch (e) {
          await c.query("ROLLBACK");
          throw e;
        } finally {
          c.release();
        }
      },
      close: () => pool.end(),
    };
    await db.tx(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(528023417)");
      await client.query(await schema());
    });
    return db;
  }
  if (directory !== "memory://")
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const local = new PGlite(directory);
  await local.exec(await schema());
  return {
    query: local.query.bind(local),
    tx: local.transaction.bind(local),
    close: local.close.bind(local),
  };
}
const schema = () =>
  fs.readFile(fileURLToPath(new URL("./schema.sql", import.meta.url)), "utf8");
export const rows = async (db, sql, args = []) =>
  (await db.query(sql, args)).rows;
export const one = async (db, sql, args = []) => (await rows(db, sql, args))[0];
