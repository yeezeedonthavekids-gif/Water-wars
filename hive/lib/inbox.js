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

/** A text description of an inbox item that any AI can use (CLI agents can open the file path). */
export function itemText(item) {
  let out = `Inbox item "${item.title}" (kind: ${item.kind})` +
    (item.instructions ? `\nInstructions from the user: ${item.instructions}` : "") +
    (item.url ? `\nLink: ${item.url}` : "") +
    (item.text ? `\n\n${item.text}` : "");
  if (!item.file) return out;
  out += `\nFile: ${item.file.path} (${item.file.size} bytes). Open it from that path if you can (images, PDFs, 3D models).`;
  const ext = path.extname(item.file.name).slice(1).toLowerCase();
  if (item.kind === "text" || (item.kind === "model3d" && ["obj", "gltf"].includes(ext))) {
    const s = fs.readFileSync(item.file.path, "utf8");
    const cap = 50_000;
    out += `\n\nFile contents:\n${s.length > cap ? s.slice(0, cap) + `\n…[${s.length - cap} more chars, read the file for the rest]` : s}`;
  }
  return out;
}
