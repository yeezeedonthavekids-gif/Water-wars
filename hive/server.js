// Hive server: serves the UI and a small JSON API. Binds to localhost only,
// because plugins can run programs on this machine.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { ROOT, VAULT_DIR, DATA_DIR } from "./lib/store.js";
import { subscribe } from "./lib/events.js";
import * as brain from "./lib/brain.js";
import * as mini from "./lib/mini.js";
import * as inbox from "./lib/inbox.js";
import * as plugins from "./lib/plugins.js";
import * as bosses from "./lib/bosses.js";

const PORT = Number(process.env.PORT || 4321);
const HOST = process.env.HIVE_HOST || "127.0.0.1";
const PUBLIC = path.join(ROOT, "public");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };

const routes = [];
const route = (method, pattern, handler) => {
  const keys = [];
  const re = new RegExp("^" + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), "([^/]+)")) + "$");
  routes.push({ method, re, keys, handler });
};

// ---- Bosses
route("GET", "/api/bosses", () => bosses.listBosses());
route("PATCH", "/api/bosses/:id", ({ params, body }) => bosses.updateBoss(params.id, body));
route("GET", "/api/bosses/:id/history", ({ params }) => bosses.getHistory(params.id));
route("POST", "/api/bosses/:id/reset", ({ params }) => (bosses.resetThread(params.id), { ok: true }));
route("POST", "/api/bosses/:id/ask", ({ params, body }) => {
  // Fire and forget: progress streams over /api/events.
  bosses.ask(params.id, String(body.message || "")).catch(() => {});
  return { queued: true };
});

// ---- Main Brain
route("GET", "/api/brain", () => ({ vault: VAULT_DIR, notes: brain.listNotes() }));
route("GET", "/api/brain/graph", () => brain.graph());
route("GET", "/api/brain/search", ({ query }) => brain.search(query.get("q") || "", 30));
route("GET", "/api/brain/note", ({ query }) => {
  const n = brain.readNote(query.get("path"));
  return { ...n, backlinks: brain.backlinks(n.path) };
});
route("PUT", "/api/brain/note", ({ body }) => brain.writeNote(body.path, String(body.content ?? ""), { author: "you" }));
route("DELETE", "/api/brain/note", ({ query }) => brain.deleteNote(query.get("path")));

// ---- Mini Brain
route("GET", "/api/mini", () => mini.getMini());
route("PUT", "/api/mini/focus", ({ body }) => mini.setFocus(body.focus));
route("POST", "/api/mini", ({ body }) => mini.remember(body.text, { author: "you", tag: body.tag || "note" }));
route("DELETE", "/api/mini/:id", ({ params }) => (mini.forget(params.id), { ok: true }));
route("POST", "/api/mini/:id/promote", ({ params, body }) => mini.promote(params.id, body.note || "Mini Brain"));
route("POST", "/api/mini/clear", () => (mini.clearMini(), { ok: true }));

// ---- Inbox
route("GET", "/api/inbox", () => inbox.listInbox());
route("POST", "/api/inbox", ({ body }) => {
  const item = inbox.addItem(body);
  if (body.processNow) bosses.processItem(item.id, body.assignedTo).catch(() => {});
  return item;
});
route("POST", "/api/inbox/:id/process", ({ params, body }) => {
  bosses.processItem(params.id, body.boss).catch(() => {});
  return { queued: true };
});
route("DELETE", "/api/inbox/:id", ({ params }) => (inbox.removeItem(params.id), { ok: true }));

// ---- Plugins
route("GET", "/api/plugins", () => ({ plugins: plugins.listPlugins(), presets: plugins.PRESETS }));
route("POST", "/api/plugins", async ({ body }) => plugins.addPlugin(body));
route("POST", "/api/plugins/:id/enabled", async ({ params, body }) => (await plugins.setEnabled(params.id, body.enabled), { ok: true }));
route("DELETE", "/api/plugins/:id", async ({ params }) => (await plugins.removePlugin(params.id), { ok: true }));

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === "/api/events") return subscribe(res);

  if (url.pathname.startsWith("/api/")) {
    const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
    if (!r) return send(res, 404, { error: "not found" });
    try {
      const m = url.pathname.match(r.re);
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      const body = ["POST", "PUT", "PATCH"].includes(req.method) ? await readBody(req) : {};
      return send(res, 200, (await r.handler({ params, body, query: url.searchParams })) ?? { ok: true });
    } catch (err) {
      return send(res, 400, { error: String(err.message || err) });
    }
  }

  // Static UI
  const file = path.join(PUBLIC, url.pathname === "/" ? "index.html" : path.normalize(url.pathname));
  if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    return res.end("not found");
  }
  res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});

function send(res, code, value) {
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(JSON.stringify(value));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > 60 * 1024 * 1024) reject(new Error("upload too large (60 MB max)"));
      else chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {});
      } catch {
        reject(new Error("invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

server.listen(PORT, HOST, () => {
  console.log(`🐝 Hive is buzzing at http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}`);
  console.log(`   Main Brain vault: ${VAULT_DIR}`);
  console.log(`   Data folder:      ${DATA_DIR}`);
  plugins.connectAll();
});
