// Hive server: serves the UI and a small JSON API. Binds to localhost only,
// because plugins can run programs on this machine.
import http from "node:http";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import { ROOT, VAULT_DIR, DATA_DIR } from "./lib/store.js";
import { subscribe } from "./lib/events.js";
import * as brain from "./lib/brain.js";
import * as mini from "./lib/mini.js";
import * as inbox from "./lib/inbox.js";
import * as plugins from "./lib/plugins.js";
import * as A from "./lib/agents.js";
import * as P from "./lib/projects.js";
import * as hive from "./lib/hive.js";
import * as skills from "./lib/skills.js";
import * as usage from "./lib/usage.js";

const PORT = Number(process.env.PORT || 4321);
const HOST = process.env.HIVE_HOST || "127.0.0.1";
const PUBLIC = path.join(ROOT, "public");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };

const routes = [];
const route = (method, pattern, handler) => {
  const keys = [];
  const re = new RegExp("^" + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), "([^/]+)")) + "$");
  routes.push({ method, re, keys, handler });
};

// ---- Agents (the AIs in the hive)
route("GET", "/api/agents", () => ({ agents: A.publicList(), presets: A.PRESETS }));
route("POST", "/api/agents", ({ body }) => A.create(body.preset || "custom-api", body.fields || {}));
route("PATCH", "/api/agents/:id", ({ params, body }) => A.update(params.id, body));
route("DELETE", "/api/agents/:id", ({ params }) => (A.remove(params.id), { ok: true }));
route("POST", "/api/keys", ({ body }) => (A.saveKey(body.name, body.value), { ok: true }));

// ---- Projects, chat and roadmap
route("GET", "/api/projects", () => ({ current: P.currentId(), projects: P.list() }));
route("POST", "/api/projects", ({ body }) => P.create(body));
route("PATCH", "/api/projects/:id", ({ params, body }) => P.update(params.id, body));
route("DELETE", "/api/projects/:id", ({ params }) => (P.remove(params.id), { ok: true }));
route("POST", "/api/projects/:id/select", ({ params }) => (P.select(params.id), { ok: true }));
route("GET", "/api/projects/:id/chat", ({ params, query }) => P.chat(params.id, query.get("thread") || "team"));
route("POST", "/api/projects/:id/chat/clear", ({ params, body }) => (P.clearChat(params.id, body.thread || "team"), { ok: true }));
route("POST", "/api/projects/:id/dm/:agent", ({ params, body }) => (hive.dm(params.id, params.agent, String(body.message || "")), { queued: true }));
route("POST", "/api/projects/:id/critique", ({ params, body }) => (hive.critique(params.id, { thread: body.thread, entryId: body.entryId, text: String(body.text || "") }).catch(() => {}), { queued: true }));
route("POST", "/api/projects/:id/assign-jobs", ({ params }) => (hive.assignJobs(params.id), { queued: true }));
route("PUT", "/api/projects/:id/jobs", ({ params, body }) => P.setJobs(params.id, body.jobs || {}));

// ---- Skills (shared know-how, learned from critiques)
route("GET", "/api/skills", () => skills.list());
route("POST", "/api/skills", ({ body }) => skills.save({ name: body.name, appliesTo: body.appliesTo || "all", body: body.body || "", path: body.path }));
route("POST", "/api/skills/enabled", ({ body }) => (skills.setEnabled(body.path, !!body.enabled), { ok: true }));
route("DELETE", "/api/skills", ({ query }) => (skills.remove(query.get("path")), { ok: true }));
// Fire and forget: progress streams over /api/events.
route("POST", "/api/projects/:id/chat", ({ params, body }) => (hive.chat(params.id, String(body.message || ""), { to: body.to }), { queued: true }));
route("POST", "/api/projects/:id/huddle", ({ params, body }) => {
  const topic = String(body.topic || "").trim();
  if (!topic) throw new Error("Give the huddle a topic.");
  hive.huddle(params.id, { topic, with: body.with, rounds: body.rounds }).catch(() => {});
  return { queued: true };
});
route("GET", "/api/usage", () => usage.summary(A.list()));
route("POST", "/api/usage/reset", () => (usage.reset(), { ok: true }));
route("GET", "/api/projects/:id/threads", ({ params }) => P.pairThreads(params.id));
route("POST", "/api/projects/:id/comment", ({ params, body }) => {
  if (!/^pair-\d+-\d+$/.test(String(body.thread))) throw new Error("comments are for private chats between AIs");
  hive.comment(params.id, body.thread, String(body.text || "")).catch(() => {});
  return { queued: true };
});
route("POST", "/api/projects/:id/build", ({ params, body }) => (hive.discussAndBuild(params.id, String(body.message || "")), { queued: true }));
route("POST", "/api/projects/:id/resume", ({ params }) => (hive.runRoadmap(params.id), { queued: true }));
route("POST", "/api/projects/:id/pause-after", ({ params, body }) => (hive.setPauseAfter(params.id, body.on), { ok: true }));
route("POST", "/api/projects/:id/cancel", ({ params }) => (hive.cancel(params.id), { ok: true }));
route("PUT", "/api/projects/:id/roadmap", ({ params, body }) => (P.setRoadmap(params.id, body.tasks || []), { ok: true }));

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
  hive.captureInbox(item);
  if (body.processNow) hive.processItem(item.id, body.assignedTo);
  return item;
});
route("POST", "/api/inbox/:id/process", ({ params, body }) => {
  hive.processItem(params.id, body.agent);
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

/** Start the server. The desktop app calls this with port 0 (any free port). */
export function startServer({ port = PORT, host = HOST } = {}) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      plugins.connectAll();
      resolve({ port: server.address().port, host });
    });
  });
}

export function stopAll() {
  hive.stopAll();
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.on(sig, () => {
      hive.stopAll(); // don't leave Claude Code / Codex running after Hive closes
      setTimeout(() => process.exit(0), 300);
    });
  }
  startServer().then(({ port, host }) => {
    console.log(`🐝 Hive is buzzing at http://${host === "0.0.0.0" ? "localhost" : host}:${port}`);
    console.log(`   Main Brain vault: ${VAULT_DIR}`);
    console.log(`   Data folder:      ${DATA_DIR}`);
  });
}
