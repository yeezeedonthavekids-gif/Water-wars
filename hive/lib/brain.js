// MAIN BRAIN: a plain Obsidian-compatible vault of markdown notes.
// Every AI in the hive reads and writes it; [[wikilinks]] connect notes.
import fs from "node:fs";
import path from "node:path";
import { VAULT_DIR } from "./store.js";
import { emit } from "./events.js";

const SKIP = new Set([".obsidian", ".git", ".trash", "node_modules"]);

/** Resolve a vault-relative path, refusing anything that escapes the vault. */
export function resolveNote(rel) {
  let clean = String(rel || "").replace(/\\/g, "/").replace(/^\/+/, "").trim();
  if (!clean) throw new Error("note path is required");
  if (!/\.[a-z0-9]+$/i.test(clean)) clean += ".md";
  const abs = path.resolve(VAULT_DIR, clean);
  if (abs !== VAULT_DIR && !abs.startsWith(VAULT_DIR + path.sep)) {
    throw new Error("path escapes the Main Brain");
  }
  return { abs, rel: path.relative(VAULT_DIR, abs).split(path.sep).join("/") };
}

export function listNotes(folder = "") {
  const base = folder ? path.dirname(resolveNote(folder.replace(/\/+$/, "") + "/_.md").abs) : VAULT_DIR;
  const out = [];
  const walk = (dir) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (SKIP.has(e.name)) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) walk(abs);
      else if (e.name.endsWith(".md")) {
        const st = fs.statSync(abs);
        out.push({
          path: path.relative(VAULT_DIR, abs).split(path.sep).join("/"),
          size: st.size,
          modified: st.mtime.toISOString(),
        });
      }
    }
  };
  walk(base);
  return out.sort((a, b) => b.modified.localeCompare(a.modified));
}

export function readNote(rel) {
  const { abs, rel: r } = resolveNote(rel);
  if (!fs.existsSync(abs)) throw new Error(`no note at ${r}`);
  return { path: r, content: fs.readFileSync(abs, "utf8") };
}

export function writeNote(rel, content, { mode = "overwrite", author = "you" } = {}) {
  const { abs, rel: r } = resolveNote(rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  if (mode === "append" && fs.existsSync(abs)) {
    fs.appendFileSync(abs, (content.startsWith("\n") ? "" : "\n\n") + content);
  } else {
    fs.writeFileSync(abs, content);
  }
  emit("brain.write", { path: r, author, mode });
  return { path: r };
}

export function deleteNote(rel) {
  const { abs, rel: r } = resolveNote(rel);
  fs.rmSync(abs, { force: true });
  emit("brain.delete", { path: r });
  return { path: r };
}

const LINK = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;

export function linksIn(content) {
  return [...content.matchAll(LINK)].map((m) => m[1].trim());
}

/** Simple ranked keyword search across titles and bodies. */
export function search(query, limit = 10) {
  const terms = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const results = [];
  for (const n of listNotes()) {
    const content = fs.readFileSync(path.join(VAULT_DIR, n.path), "utf8");
    const lower = content.toLowerCase();
    const title = n.path.toLowerCase();
    let score = 0;
    for (const t of terms) {
      if (title.includes(t)) score += 5;
      let i = -1;
      let hits = 0;
      while ((i = lower.indexOf(t, i + 1)) !== -1 && hits < 20) hits++;
      score += hits;
    }
    if (!score) continue;
    const at = Math.max(0, lower.indexOf(terms[0]) - 80);
    results.push({ path: n.path, score, snippet: content.slice(at, at + 240).replace(/\s+/g, " ") });
  }
  return results.sort((a, b) => b.score - a.score).slice(0, limit);
}

/** Nodes + edges for the graph view (like Obsidian's graph). */
export function graph() {
  const notes = listNotes();
  const byName = new Map(notes.map((n) => [n.path.replace(/\.md$/, "").split("/").pop().toLowerCase(), n.path]));
  const edges = [];
  for (const n of notes) {
    const content = fs.readFileSync(path.join(VAULT_DIR, n.path), "utf8");
    for (const link of linksIn(content)) {
      const target = byName.get(link.split("/").pop().toLowerCase());
      if (target && target !== n.path) edges.push({ from: n.path, to: target });
    }
  }
  return { nodes: notes.map((n) => ({ id: n.path })), edges };
}

export function backlinks(rel) {
  const name = resolveNote(rel).rel.replace(/\.md$/, "").split("/").pop().toLowerCase();
  return listNotes()
    .filter((n) => {
      const c = fs.readFileSync(path.join(VAULT_DIR, n.path), "utf8");
      return linksIn(c).some((l) => l.split("/").pop().toLowerCase() === name);
    })
    .map((n) => n.path);
}

// Seed a fresh vault with a welcome note so the graph isn't empty.
if (listNotes().length === 0) {
  writeNote(
    "Welcome to the Hive",
    `# Welcome to the Hive 🐝

This folder is the **Main Brain**: one Obsidian vault shared by every AI in the hive.
Open it in Obsidian to browse it as a graph.

- [[Bosses]] write what they learn here.
- [[Mini Brain]] is the shared short-term memory; important things get promoted here.
`,
    { author: "hive" },
  );
  writeNote("Bosses", "# Bosses\n\nThe two lead AIs of the hive. See [[Welcome to the Hive]].\n", { author: "hive" });
  writeNote(
    "Mini Brain",
    "# Mini Brain\n\nShared working memory: recent events, current goals, scratch notes. It fades; the Main Brain doesn't. See [[Welcome to the Hive]].\n",
    { author: "hive" },
  );
}
