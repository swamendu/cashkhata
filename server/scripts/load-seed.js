// Load the seed day into a fresh database. Idempotent: wipes the file first.
import { rmSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabase } from "../src/db.js";
import { loadSeed } from "../src/seed.js";

const here = dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.CASHKHATA_DB || resolve(here, "..", "cashkhata.db");

if (!process.env.DATABASE_URL && existsSync(dbPath)) rmSync(dbPath);

const store = await openDatabase(dbPath);
await store.migrate();
console.log(JSON.stringify({ db: process.env.DATABASE_URL ? "postgres" : dbPath, ...(await loadSeed(store)) }, null, 2));
if (store.close) await store.close();
