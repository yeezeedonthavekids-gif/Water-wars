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
  return { id: pid, name: name || "Untitled", goal, mode, dir: folder, jobs: {}, roadmap: { tasks: [], state: "idle", pauseAfter: false } };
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

// ---- Chat threads: "team" is the shared chat; "dm-<agentId>" is a private chat with one AI;
// "huddle" is a group discussion where the AIs talk to each other in turns;
// "pair-<a>-<b>" is a private chat between two AIs (by number), which the user can read and comment on.
const chats = new Map();
const chatFile = (pid, thread) => (thread === "team" ? `chat/${pid}.json` : `chat/${pid}-${thread}.json`);
const safeThread = (t) => (/^(team|huddle|dm-[\w-]+|pair-\d+-\d+)$/.test(t || "team") ? t || "team" : "team");
export const pairThread = (a, b) => `pair-${Math.min(a, b)}-${Math.max(a, b)}`;

/** Every AI-to-AI private chat in a project, newest first. */
export function pairThreads(pid) {
  let files = [];
  try {
    files = fs.readdirSync(path.join(DATA_DIR, "chat"));
  } catch {}
  return files
    .map((f) => f.match(new RegExp(`^${pid}-(pair-(\\d+)-(\\d+))\\.json$`)))
    .filter(Boolean)
    .map((m) => {
      const log = chat(pid, m[1]);
      const last = log.at(-1);
      return { thread: m[1], a: Number(m[2]), b: Number(m[3]), count: log.length, at: last?.at ?? "", last: last?.text?.slice(0, 140) ?? "" };
    })
    .filter((t) => t.count)
    .sort((x, y) => y.at.localeCompare(x.at));
}

export function chat(pid, thread = "team") {
  thread = safeThread(thread);
  const k = `${pid}|${thread}`;
  if (!chats.has(k)) chats.set(k, readJSON(chatFile(pid, thread), []));
  return chats.get(k);
}

/** entry: { from: "you" | "hive" | agentNum, to?, kind: "msg"|"delegate"|"system"|"error"|"skill", text } */
export function post(pid, entry, thread = "team") {
  thread = safeThread(thread);
  const log = chat(pid, thread);
  const e = { id: id("c"), at: new Date().toISOString(), kind: "msg", ...entry };
  log.push(e);
  if (log.length > CHAT_MAX) log.splice(0, log.length - CHAT_MAX);
  writeJSON(chatFile(pid, thread), log);
  emit("chat.add", { project: pid, thread, entry: e });
  return e;
}

export function findEntry(pid, thread, entryId) {
  return chat(pid, thread).find((e) => e.id === entryId);
}

export function clearChat(pid, thread = "team") {
  thread = safeThread(thread);
  chats.set(`${pid}|${thread}`, []);
  writeJSON(chatFile(pid, thread), []);
  emit("chat.clear", { project: pid, thread });
}

// ---- Jobs: the bosses give every AI exactly one job per project.
export function setJobs(pid, jobs) {
  const p = get(pid);
  p.jobs = {};
  for (const [num, job] of Object.entries(jobs || {})) {
    const n = String(num).replace(/^@/, "");
    if (/^\d+$/.test(n) && String(job).trim()) p.jobs[n] = String(job).trim().slice(0, 200);
  }
  save();
  emit("projects.change");
  return p.jobs;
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
