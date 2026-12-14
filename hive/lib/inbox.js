// INBOX: anything you feed the hive — text, links, docs, images, 3D models, datasets.
import fs from "node:fs";
import path from "node:path";
import { INBOX_DIR, readJSON, writeJSON, id } from "./store.js";
import { emit } from "./events.js";

const FILE = "inbox.json";
let items = readJSON(FILE, []);
const save = () => writeJSON(FILE, items);

const KIND_BY_EXT = {
  image: ["png", "jpg", "jpeg", "gif", "webp"],
  model3d: ["glb", "gltf", "obj", "fbx", "stl", "blend", "usd", "usdz", "ply", "3ds", "dae"],
  pdf: ["pdf"],
  text: ["txt", "md", "json", "csv", "tsv", "yaml", "yml", "xml", "html", "js", "ts", "py", "rs", "go", "java", "c", "cpp", "h", "css", "sh", "toml", "ini", "log"],
};

export function kindOf(filename) {
  const ext = path.extname(filename).slice(1).toLowerCase();
  for (const [kind, exts] of Object.entries(KIND_BY_EXT)) if (exts.includes(ext)) return kind;
  return "file";
}

export const listInbox = () => items;
export const getItem = (itemId) => items.find((i) => i.id === itemId);

export function addItem({ title, text, url, filename, dataBase64, assignedTo = null, mode = "learn", instructions = "" }) {
  const item = {
    id: id("in"),
    title: title || filename || url || String(text || "").slice(0, 60) || "untitled",
    kind: filename ? kindOf(filename) : url ? "link" : "text",
    text: text || "",
    url: url || "",
    file: null,
    assignedTo,
    mode,
    instructions,
    status: "new",
    result: "",
    at: new Date().toISOString(),
  };
  if (filename && dataBase64) {
    const safe = path.basename(filename).replace(/[^\w.\- ]+/g, "_");
    const dir = path.join(INBOX_DIR, item.id);
    fs.mkdirSync(dir, { recursive: true });
    const abs = path.join(dir, safe);
    fs.writeFileSync(abs, Buffer.from(dataBase64, "base64"));
    item.file = { name: safe, path: abs, size: fs.statSync(abs).size };
  }
  items.push(item);
  save();
  emit("inbox.add", { item });
  return item;
}

export function updateItem(itemId, patch) {
  const item = getItem(itemId);
  if (!item) throw new Error("no such inbox item");
  Object.assign(item, patch);
  save();
  emit("inbox.update", { item });
  return item;
}

export function removeItem(itemId) {
  const item = getItem(itemId);
  if (item?.file) fs.rmSync(path.dirname(item.file.path), { recursive: true, force: true });
  items = items.filter((i) => i.id !== itemId);
  save();
  emit("inbox.remove", { id: itemId });
}

const MEDIA = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

/** Content blocks a boss receives when it opens an inbox item. */
export function itemContent(item) {
  const head = `Inbox item ${item.id} "${item.title}" (kind: ${item.kind}, mode: ${item.mode})` +
    (item.instructions ? `\nInstructions from the user: ${item.instructions}` : "") +
    (item.url ? `\nURL: ${item.url}` : "") +
    (item.file ? `\nFile on disk (usable by plugins such as Blender): ${item.file.path} (${item.file.size} bytes)` : "");
  const blocks = [{ type: "text", text: head + (item.text ? `\n\n${item.text}` : "") }];
  if (!item.file) return blocks;
  const ext = path.extname(item.file.name).slice(1).toLowerCase();
  const buf = fs.readFileSync(item.file.path);
  if (item.kind === "image" && MEDIA[ext] && buf.length < 5_000_000) {
    blocks.push({ type: "image", source: { type: "base64", media_type: MEDIA[ext], data: buf.toString("base64") } });
  } else if (item.kind === "pdf" && buf.length < 30_000_000) {
    blocks.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: buf.toString("base64") } });
  } else if (item.kind === "text" || (item.kind === "model3d" && ["obj", "gltf"].includes(ext))) {
    const s = buf.toString("utf8");
    const cap = 200_000;
    blocks.push({ type: "text", text: s.length > cap ? s.slice(0, cap) + `\n…[file continues, ${s.length - cap} more chars]` : s });
  } else {
    blocks.push({ type: "text", text: "(binary file: open it with a plugin tool, e.g. Blender, using the path above)" });
  }
  return blocks;
}
