// cashkhata server. One truth for eleven outlets.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, resolve, dirname, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabase } from "./db.js";
import { handle } from "./api.js";
import { loadSeed } from "./seed.js";

export const VERSION = "0.3.0";
export const BUILD = "2026-11-26T15:10Z";

const here = dirname(fileURLToPath(import.meta.url));
const PUBLIC = resolve(here, "..", "public");

const store = await openDatabase();
await store.migrate();

// A free host wipes the filesystem on every restart, so an empty database seeds itself.
const empty = (await store.get("SELECT COUNT(*) AS c FROM outlets")).c === 0;
if (empty) {
  const counts = await loadSeed(store);
  console.log(`seeded an empty database: ${counts.outlets} outlets, ${counts.invoices} invoices`);
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png" };

async function serveStatic(res, pathname) {
  const safe = normalize(pathname).replace(/^(\.\.[/\\])+/, "");
  let file = join(PUBLIC, safe === "/" ? "index.html" : safe);
  if (!extname(file)) file = join(PUBLIC, "index.html"); // SPA routes like /home/owner
  try {
    const data = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" });
    res.end(data);
  } catch {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname.startsWith("/api/")) return handle(store, req, res, url);
  if (url.pathname === "/health") {
    const s = JSON.stringify({ status: "ok", version: VERSION, build: BUILD, time: new Date().toISOString() });
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(s);
  }
  return serveStatic(res, url.pathname);
});

const port = Number(process.env.PORT || 8080);
if (process.env.NODE_ENV !== "test") {
  server.listen(port, () => console.log(`cashkhata ${VERSION} (${BUILD}) listening on :${port}`));
}

export { server, store };
