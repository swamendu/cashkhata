// SQLite via sql.js (WebAssembly). No native build; one file is the whole database.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = resolve(here, "..", "..", "migrations");

let SQL = null;

export async function openSqlite(path) {
  if (!SQL) {
    const initSqlJs = require("sql.js");
    SQL = await initSqlJs({ locateFile: (f) => join(dirname(require.resolve("sql.js")), f) });
  }
  const db = existsSync(path) ? new SQL.Database(readFileSync(path)) : new SQL.Database();
  db.run("PRAGMA foreign_keys = ON;");
  return new SqliteStore(db, path);
}

class SqliteStore {
  constructor(db, path) { this.db = db; this.path = path; this.driver = "sqlite"; }

  async migrate() {
    this.db.run(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`);
    const done = new Set((await this.all("SELECT name FROM schema_migrations")).map((r) => r.name));
    for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith(".sql")).sort()) {
      if (done.has(f)) continue;
      this.db.run(readFileSync(join(MIGRATIONS, f), "utf8"));
      this.db.run("INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)",
        [f, new Date().toISOString()]);
    }
    this.persist();
  }

  async run(sql, params = []) { this.db.run(sql, params); return this; }

  async all(sql, params = []) {
    const stmt = this.db.prepare(sql);
    stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    stmt.free();
    return rows;
  }

  async get(sql, params = []) { return (await this.all(sql, params))[0] ?? null; }

  async transaction(fn) {
    this.db.run("BEGIN");
    try {
      const out = await fn();
      this.db.run("COMMIT");
      this.persist();
      return out;
    } catch (err) {
      this.db.run("ROLLBACK");
      throw err;
    }
  }

  persist() {
    const dir = dirname(this.path);
    if (dir && dir !== ".") mkdirSync(dir, { recursive: true });
    writeFileSync(this.path, Buffer.from(this.db.export()));
  }
}
