// Each test file gets its own database, so files running in parallel cannot
// see each other's bills. On Postgres that means a fresh schema.
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rmSync } from "node:fs";

export async function setupTestDb() {
  process.env.NODE_ENV = "test";

  if (process.env.DATABASE_URL && process.env.DATABASE_URL.startsWith("postgres")) {
    const { default: pg } = await import("pg");
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await client.end();
  } else if (!process.env.DATABASE_URL) {
    const path = join(tmpdir(), `ck-${process.pid}-${Math.random().toString(36).slice(2)}.db`);
    try { rmSync(path); } catch { /* not there */ }
    process.env.CASHKHATA_DB = path;
  }

  // imported after the environment is set; the server seeds itself when empty
  return import("../src/server.js");
}
