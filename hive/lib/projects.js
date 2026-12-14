// PROJECTS: each has a working folder, a goal, a team chat and a roadmap of tasks.
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, readJSON, writeJSON, id } from "./store.js";
import { emit } from "./events.js";

const FILE = "projects.json";
const CHAT_MAX = 400;

function makeProject({ name, goal = "", dir = "", mode = "build" }) {
  const pid = id("p");
  const slug = String(name || "project").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "project";
  const folder = dir ? path.resolve(dir) : path.join(DATA_DIR, "projects", `${slug}-${pid.slice(-4)}`);
  fs.mkdirSync(folder, { recursive: true });
  return { id: pid, name: name || "Untitled", goal, mode, dir: folder, roadmap: { tasks: [], state: "idle", pauseAfter: false } };
}

let state = readJSON(FILE, null);
if (!state) {
  const first = makeProject({ name: "My first project" });
  state = { current: first.id, list: [first] };
  writeJSON(FILE, state);
}
const save = () => writeJSON(FILE, state);

export const list = () => state.list;
export const get = (pid) => state.list.find((p) => p.id === pid);
export const current = () => get(state.current) ?? state.list[0];
export const currentId = () => current().id;

export function create(fields) {
  const p = makeProject(fields);
  state.list.push(p);
  state.current = p.id;
  save();
  emit("projects.change");
  return p;
}

export function select(pid) {
  if (!get(pid)) throw new Error("no such project");
  state.current = pid;
  save();
  emit("projects.change");
}

export function update(pid, patch) {
  const p = get(pid);
  if (!p) throw new Error("no such project");
  for (const k of ["name", "goal", "mode"]) if (k in patch) p[k] = patch[k];
  if (patch.dir) {
    p.dir = path.resolve(patch.dir);
    fs.mkdirSync(p.dir, { recursive: true });
  }
  save();
  emit("projects.change");
  return p;
}

export function remove(pid) {
  if (state.list.length === 1) throw new Error("keep at least one project");
  state.list = state.list.filter((p) => p.id !== pid);
  if (state.current === pid) state.current = state.list[0].id;
  save();
  emit("projects.change");
}

// ---- Chat
const chats = new Map();
export function chat(pid) {
  if (!chats.has(pid)) chats.set(pid, readJSON(`chat/${pid}.json`, []));
  return chats.get(pid);
}

/** entry: { from: "you" | "hive" | agentNum, to?, kind: "msg"|"delegate"|"system"|"error", text } */
export function post(pid, entry) {
  const log = chat(pid);
  const e = { id: id("c"), at: new Date().toISOString(), kind: "msg", ...entry };
  log.push(e);
  if (log.length > CHAT_MAX) log.splice(0, log.length - CHAT_MAX);
  writeJSON(`chat/${pid}.json`, log);
  emit("chat.add", { project: pid, entry: e });
  return e;
}

export function clearChat(pid) {
  chats.set(pid, []);
  writeJSON(`chat/${pid}.json`, []);
  emit("chat.clear", { project: pid });
}

// ---- Roadmap
export function setRoadmap(pid, titles) {
  const p = get(pid);
  p.roadmap.tasks = titles.map((t) => ({ title: String(t).trim(), status: "next", result: "" })).filter((t) => t.title);
  p.roadmap.state = p.roadmap.tasks.length ? "ready" : "idle";
  saveRoadmap(p);
}

export function saveRoadmap(p) {
  save();
  emit("roadmap.change", { project: p.id });
}
