// Postgres. Used when DATABASE_URL is set — a free host wipes its disk, so the
// database has to live somewhere else.
import pg from "pg";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// pg returns bigint and numeric as strings; every money figure here is an integer.
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1700, (v) => Number(v));

const here = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = resolve(here, "..", "..", "migrations");

/** ? placeholders are written once and work on both drivers. */
function toPg(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

export async function openPostgres(url, opts = {}) {
  const pool = opts.pool || new pg.Pool({ connectionString: url, max: 4 });
  await pool.query("SELECT 1");
  return new PgStore(pool);
}

class PgStore {
  constructor(pool) { this.pool = pool; this.client = null; this.driver = "postgres"; }

  async migrate() {
    await this.run(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`);
    const done = new Set((await this.all("SELECT name FROM schema_migrations")).map((r) => r.name));
    for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith(".sql")).sort()) {
      if (done.has(f)) continue;
      await this.run(readFileSync(join(MIGRATIONS, f), "utf8"));
      await this.run("INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)",
        [f, new Date().toISOString()]);
    }
  }

  async run(sql, params = []) {
    const q = toPg(sql);
    return this.client ? this.client.query(q, params) : this.pool.query(q, params);
  }

  async all(sql, params = []) {
    const r = await this.run(sql, params);
    return r.rows;
  }

  async get(sql, params = []) { return (await this.all(sql, params))[0] ?? null; }

  async transaction(fn) {
    const client = await this.pool.connect();
    this.client = client;
    try {
      await client.query("BEGIN");
      const out = await fn();
      await client.query("COMMIT");
      return out;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      this.client = null;
      client.release();
    }
  }

  persist() { /* nothing to write: the database is elsewhere */ }

  async close() { await this.pool.end(); }
}
