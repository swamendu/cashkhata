// SQLite via sql.js (WebAssembly). No native build, so the same code runs in CI,
// on a laptop, and on a free host. One file is the whole database.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = resolve(here, "..", "migrations");

let SQL = null;

export async function openDatabase(dbPath = process.env.CASHKHATA_DB || "cashkhata.db") {
  if (!SQL) {
    const initSqlJs = require("sql.js");
    SQL = await initSqlJs({ locateFile: (f) => join(dirname(require.resolve("sql.js")), f) });
  }
  const db = existsSync(dbPath) ? new SQL.Database(readFileSync(dbPath)) : new SQL.Database();
  db.run("PRAGMA foreign_keys = ON;");
  return new Store(db, dbPath);
}

class Store {
  constructor(db, path) {
    this.db = db;
    this.path = path;
  }

  migrate() {
    this.db.run(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`);
    const done = new Set(this.all("SELECT name FROM schema_migrations").map((r) => r.name));
    const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort();
    for (const f of files) {
      if (done.has(f)) continue;
      this.db.run(readFileSync(join(MIGRATIONS, f), "utf8"));
      this.db.run("INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)",
        [f, new Date().toISOString()]);
    }
    this.persist();
    return files.length;
  }

  run(sql, params = []) {
    this.db.run(sql, params);
    return this;
  }

  all(sql, params = []) {
    const stmt = this.db.prepare(sql);
    stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    stmt.free();
    return rows;
  }

  get(sql, params = []) {
    return this.all(sql, params)[0] ?? null;
  }

  transaction(fn) {
    this.db.run("BEGIN");
    try {
      const out = fn();
      this.db.run("COMMIT");
      this.persist();
      return out;
    } catch (err) {
      this.db.run("ROLLBACK");
      throw err;
    }
  }

  /** Write the whole database to disk. Called after every committed change. */
  persist() {
    const dir = dirname(this.path);
    if (dir && dir !== ".") mkdirSync(dir, { recursive: true });
    writeFileSync(this.path, Buffer.from(this.db.export()));
  }
}
