// MINI BRAIN: one shared short-term working memory for the whole hive.
// A pinned "focus" (current goals) plus a rolling feed of recent thoughts.
// Old entries fade out; anything worth keeping gets promoted to the Main Brain.
import { readJSON, writeJSON, id } from "./store.js";
import { emit } from "./events.js";
import { writeNote } from "./brain.js";

const FILE = "mini-brain.json";
export const MAX_ENTRIES = 60;

let state = readJSON(FILE, { focus: "", entries: [] });
const save = () => writeJSON(FILE, state);

export const getMini = () => state;

export function setFocus(text, author = "you") {
  state.focus = String(text || "");
  save();
  emit("mini.focus", { focus: state.focus, author });
  return state;
}

export function remember(text, { author = "you", tag = "note" } = {}) {
  const entry = { id: id("m"), text: String(text), author, tag, at: new Date().toISOString() };
  state.entries.push(entry);
  if (state.entries.length > MAX_ENTRIES) state.entries.splice(0, state.entries.length - MAX_ENTRIES);
  save();
  emit("mini.add", { entry });
  return entry;
}

export function forget(entryId) {
  state.entries = state.entries.filter((e) => e.id !== entryId);
  save();
  emit("mini.remove", { id: entryId });
}

export function clearMini() {
  state.entries = [];
  save();
  emit("mini.clear");
}

/** Move a Mini Brain entry into the Main Brain as an appended log line. */
export function promote(entryId, notePath = "Mini Brain") {
  const entry = state.entries.find((e) => e.id === entryId);
  if (!entry) throw new Error("no such Mini Brain entry");
  writeNote(notePath, `- ${entry.at.slice(0, 10)} (${entry.author}): ${entry.text}`, {
    mode: "append",
    author: "promote",
  });
  forget(entryId);
  return { promotedTo: notePath };
}

/** Compact text block handed to a boss at the start of each turn. */
export function miniContext(limit = 25) {
  const lines = state.entries.slice(-limit).map((e) => `- [${e.at.slice(11, 16)}] ${e.author}/${e.tag}: ${e.text}`);
  return `FOCUS: ${state.focus || "(none set)"}\nRECENT:\n${lines.join("\n") || "(empty)"}`;
}
