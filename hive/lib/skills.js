// SKILLS: reusable know-how every AI in the hive follows. They live in the Main Brain
// under Skills/ as plain markdown with a small header, so you can read and edit them in
// Obsidian too. New skills are written automatically from your critiques.
import { listNotes, readNote, writeNote, deleteNote } from "./brain.js";
import { emit } from "./events.js";

export const FOLDER = "Skills";

function parse(path, content) {
  const m = content.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  const meta = {};
  if (m) for (const line of m[1].split("\n")) {
    const kv = line.match(/^(\w+):\s*(.*)$/);
    if (kv) meta[kv[1]] = kv[2].trim();
  }
  const body = (m ? m[2] : content).trim();
  return {
    path,
    name: meta.name || path.replace(/^Skills\//, "").replace(/\.md$/, ""),
    appliesTo: meta.applies_to || "all",
    source: meta.source || "manual",
    created: meta.created || "",
    enabled: meta.enabled !== "false",
    body,
  };
}

export function list() {
  return listNotes(FOLDER).map((n) => parse(n.path, readNote(n.path).content));
}

/** Does this skill apply to the agent? applies_to: all | a role word | @number | boss */
export function appliesTo(skill, agent) {
  const t = skill.appliesTo.toLowerCase();
  if (!skill.enabled) return false;
  if (t === "all" || t === "everyone") return true;
  return t.split(/[,\s]+/).some((w) => w && (w === `@${agent.num}` || (w === "boss" && agent.boss) || agent.role.toLowerCase().includes(w.replace(/s$/, ""))));
}

export function forAgent(agent, cap = 12) {
  return list().filter((s) => appliesTo(s, agent)).slice(0, cap);
}

const slug = (s) => String(s).replace(/[\\/:*?"<>|#^[\]]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "Skill";

export function save({ name, appliesTo = "all", source = "manual", body, path }) {
  const p = path || `${FOLDER}/${slug(name)}`;
  const content = `---\nname: ${String(name).replace(/\n/g, " ")}\napplies_to: ${appliesTo}\nsource: ${source}\ncreated: ${new Date().toISOString().slice(0, 10)}\nenabled: true\n---\n${String(body).trim()}\n\nSee also [[Skills]].\n`;
  const res = writeNote(p, content, { author: source === "critique" ? "skill-learner" : "you" });
  emit("skills.change", { path: res.path, name, source });
  return parse(res.path, content);
}

export function setEnabled(path, enabled) {
  const s = list().find((x) => x.path === path);
  if (!s) throw new Error("no such skill");
  const raw = readNote(path).content.replace(/^enabled: .*$/m, `enabled: ${enabled ? "true" : "false"}`);
  writeNote(path, raw, { author: "you" });
  emit("skills.change", { path });
}

export function remove(path) {
  deleteNote(path);
  emit("skills.change", { path });
}

/** Turn a model's JSON answer (or plain text) into a skill. */
export function fromCritiqueReply(reply, critique) {
  const m = reply.match(/\{[\s\S]*\}/);
  try {
    const j = JSON.parse(m[0]);
    const rules = [].concat(j.rules ?? []).filter(Boolean);
    if (!j.name || !rules.length) throw new Error("incomplete");
    return {
      name: j.name,
      appliesTo: j.applies_to || "all",
      body: `${j.when ? `**When:** ${j.when}\n\n` : ""}${rules.map((r) => `- ${r}`).join("\n")}\n\n> Learned from this critique: "${critique}"`,
    };
  } catch {
    return {
      name: critique.split(/\s+/).slice(0, 6).join(" "),
      appliesTo: "all",
      body: `- ${critique}\n\n> Learned from this critique: "${critique}"`,
    };
  }
}
