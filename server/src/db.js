// One factory, two drivers. DATABASE_URL chooses Postgres; otherwise a local SQLite file.
import { openSqlite } from "./store/sqlite.js";

export async function openDatabase(dbPath) {
  const url = process.env.DATABASE_URL;
  if (url && url.startsWith("postgres")) {
    // imported lazily: a SQLite-only machine never needs the pg driver
    const { openPostgres } = await import("./store/postgres.js");
    return openPostgres(url);
  }
  return openSqlite(dbPath || process.env.CASHKHATA_DB || "cashkhata.db");
}
