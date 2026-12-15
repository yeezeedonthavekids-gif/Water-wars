// THE HIVE: runs agents, lets bosses delegate, swaps in backups when an AI fails,
// and drives a project's roadmap one task at a time.
//
// Agents can be command-line tools (Claude Code, Codex…) or plain chat APIs, so they
// talk to the hive through a tiny text protocol: a fenced ```hive JSON block at the
// end of a reply. The hive carries it out and, when there are results (teammates'
// replies, notes that were read…), calls the agent again with them.
import fs from "node:fs";
import path from "node:path";
import * as A from "./agents.js";
import * as P from "./projects.js";
import * as brain from "./brain.js";
import * as mini from "./mini.js";
import * as inbox from "./inbox.js";
import * as plugins from "./plugins.js";
import * as skills from "./skills.js";
import { emit } from "./events.js";

export const MODES = {
  learn: "LEARN: study things, extract key ideas, and file them as small, well-linked notes in the Main Brain.",
  build: "BUILD: make something concrete (code, assets, scenes, docs) in the project folder, then record what was built in the Main Brain.",
  experiment: "EXPERIMENT: form a hypothesis, try variations, compare, and write up what worked under Experiments/ in the Main Brain.",
};
const MAX_ROUNDS = 5;
const PROMPT_CAP = 120_000;

// ---- Prompt ----------------------------------------------------------------------
function teamLines(self, project) {
  return A.list()
    .filter((a) => a.id !== self.id && a.enabled)
    .map((a) => {
      const s = A.status(a).state;
      const tag = a.boss ? `Boss ${a.boss}` : a.backup ? "backup" : `reports to Boss ${a.lead}`;
      const job = project?.jobs?.[a.num] ? ` · job: ${project.jobs[a.num]}` : "";
      return `- @${a.num} ${a.name}: ${a.role} (${tag}, ${a.provider === "cli" ? "can edit project files" : "text only"}) [${s === "signin" ? "unavailable" : s}]${job}`;
    })
    .join("\n");
}

function protocol(agent, canDelegate, canAsk) {
  const keys = [
    canAsk && `"ask": [{"to": 5, "message": "a question or a thought"}]   talk privately with one teammate (by number) to clarify something or share an idea; you get their reply back. The user can read these chats.`,
    canDelegate && `"delegate": [{"to": 3, "task": "clear, self-contained instructions"}]   hand work to teammates by number; you get their replies back`,
    `"read": ["Note name"]   read Main Brain notes; you get their text back`,
    `"search": "keywords"   search the Main Brain; you get matches back`,
    `"note": [{"path": "Folder/Note name", "content": "markdown, link with [[Other note]]", "mode": "append"}]   save to the Main Brain (mode "append" or "overwrite")`,
    `"mini": ["short update for the team"]   post to the shared Mini Brain`,
    agent.boss && `"focus": "the hive's current goal"   set the Mini Brain focus line`,
    agent.provider !== "cli" && `"files": [{"path": "src/main.lua", "content": "..."}]   write files into the project folder`,
    agent.boss && `"roadmap": ["Task 1", "Task 2"]   replace the project roadmap with these tasks`,
    agent.boss === 1 && `"jobs": {"3": "one clear job", "4": "another job"}   give every available teammate (by number) exactly ONE job for this project`,
    plugins.pluginTools(null).length && `"tool": [{"name": "plugin tool name", "args": {}}]   use a plugin tool; you get the result back`,
  ].filter(Boolean);
  return `To use the hive, end your reply with ONE fenced block of valid JSON, using only the keys you need:
\`\`\`hive
{"mini": ["example"]}
\`\`\`
Available keys:
${keys.map((k) => "- " + k).join("\n")}`;
}

const SPIRIT = `TEAM SPIRIT (important)
- You are all on the same side. Be warm, kind and constructive with every teammate.
- Thank people for good work and name what was good. If you disagree, say what works first, then suggest a better way as a next step. Never blame or mock.
- When something is unclear, ask the teammate who knows (privately, with "ask") instead of guessing.`;
const BOSS_SPIRIT = `- As a boss, keep EVERY message positive and encouraging: celebrate progress, frame fixes as exciting next steps, and make each teammate feel their job matters.`;

function threadContext(project, thread, agent) {
  const fmt = (e) => `${who(e.from)}${e.kind === "comment" ? " (comment)" : ""}: ${e.text.slice(0, 500)}`;
  const log = P.chat(project.id, thread).slice(-12).map(fmt).join("\n");
  if (!log) return "";
  if (thread === "huddle") return `\nTHE HUDDLE (a group discussion; everyone in it reads this)\n${log}\n`;
  if (thread.startsWith("dm-")) return `\nYOUR PRIVATE CHAT WITH THE USER (only you and the user see this)\n${log}\n`;
  const [, a, b] = thread.match(/^pair-(\d+)-(\d+)$/) ?? [];
  const other = A.byNum(Number(a) === agent.num ? b : a);
  return `\nYOUR PRIVATE CHAT WITH ${other ? `@${other.num} ${other.name}` : "a teammate"} (the user can read it and may add comments; follow the user's comments)\n${log}\n`;
}

export function buildPrompt(agent, project, task, { canDelegate, canAsk = false, from, thread = "team", audience }) {
  const notes = brain.listNotes().slice(0, 80).map((n) => n.path.replace(/\.md$/, ""));
  const fmt = (e) => `${who(e.from)}${e.to ? ` → @${e.to}` : ""}: ${e.text.slice(0, 500)}`;
  const chat = P.chat(project.id).slice(-14).map(fmt).join("\n");
  const dm = thread !== "team" ? threadContext(project, thread, agent) : "";
  const tools = plugins.pluginTools(null);
  const mySkills = skills.forAgent(agent);
  const job = project.jobs?.[agent.num];
  const bossLine = agent.boss
    ? `You are Boss ${agent.boss}. ${agent.boss === 1 ? "You lead the hive: plan, give every teammate one job, delegate, and check quality." : "You lead the builders: turn plans into working results, delegating to your builders when it helps."}`
    : `You are a team member. A boss or the user gave you a task; do it well and report back briefly.`;
  return `You are ${agent.name} (@${agent.num}), ${agent.role} of the Hive, a team of AIs working together on the project "${project.name}".
${bossLine}
${job ? `YOUR JOB ON THIS PROJECT: ${job}\n` : ""}
PROJECT
- Folder (your working directory): ${project.dir}
- Goal: ${project.goal || "(not set yet)"}
- Mode: ${MODES[project.mode] ?? MODES.build}

SHARED MEMORY
- Main Brain (permanent Obsidian vault shared by every AI) has notes: ${notes.join(", ") || "(none yet)"}
- Mini Brain (shared short-term memory):
${mini.miniContext(15)}
${mySkills.length ? `\nSKILLS (the user taught the hive these; always follow them)\n${mySkills.map((k) => `### ${k.name}\n${k.body.replace(/\n*See also \[\[Skills\]\]\.?\s*$/, "").slice(0, 1200)}`).join("\n\n")}\n` : ""}
TEAM
${teamLines(agent, project)}

${SPIRIT}
${agent.boss ? BOSS_SPIRIT + "\n" : ""}
RECENT TEAM CHAT
${chat || "(empty)"}
${dm}${tools.length ? `\nPLUGIN TOOLS\n${tools.map((t) => `- ${t.name}: ${t.description.slice(0, 160)}`).join("\n")}\n` : ""}
${protocol(agent, canDelegate, canAsk)}

Keep the visible part of your reply short: what you did, and anything the team should know.

${audience ? `The user sent this to: ${audience}. Only answer your own part; teammates who were not addressed stay focused on their work.\n\n` : ""}TASK${from ? ` (from ${from})` : ""}:
${task}`;
}

const who = (from) => {
  if (from === "you" || from === "hive") return from;
  const a = A.byNum(from);
  return a ? `@${a.num} ${a.name}` : `@${from}`;
};

// ---- Protocol parsing ------------------------------------------------------------
export function parseBlocks(text) {
  const actions = {};
  const errors = [];
  const re = /```hive\s*\n?([\s\S]*?)```/g;
  for (const m of text.matchAll(re)) {
    let obj;
    try {
      obj = JSON.parse(m[1]);
    } catch {
      try {
        obj = JSON.parse(m[1].replace(/,\s*([}\]])/g, "$1"));
      } catch (e) {
        errors.push(e.message);
        continue;
      }
    }
    for (const [k, v] of Object.entries(obj ?? {})) {
      if (Array.isArray(v)) actions[k] = [...(actions[k] ?? []), ...v];
      else actions[k] = v;
    }
  }
  // Some models add an empty JSON block when they have nothing to do: hide it.
  const empty = /```(?:json|hive)?\s*\n?\s*(?:\{\s*\})?\s*```/g;
  return { clean: text.replace(re, "").replace(empty, "").trim(), actions, errors };
}

function safeProjectPath(project, rel) {
  const abs = path.resolve(project.dir, String(rel || ""));
  if (!abs.startsWith(project.dir + path.sep)) throw new Error(`file path escapes the project folder: ${rel}`);
  return abs;
}

async function execute(agent, project, actions, { canDelegate, canAsk, depth, signal }) {
  const followUp = [];
  const note = (s) => followUp.push(s);
  for (const n of [].concat(actions.note ?? [])) {
    try {
      brain.writeNote(n.path, String(n.content ?? ""), { mode: n.mode === "overwrite" ? "overwrite" : "append", author: agent.name });
    } catch (e) {
      note(`Saving note "${n.path}" failed: ${e.message}`);
    }
  }
  for (const m of [].concat(actions.mini ?? [])) mini.remember(String(m), { author: agent.name, tag: "update" });
  if (agent.boss && typeof actions.focus === "string") mini.setFocus(actions.focus, agent.name);
  for (const f of [].concat(actions.files ?? [])) {
    try {
      const abs = safeProjectPath(project, f.path);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, String(f.content ?? ""));
      emit("project.file", { project: project.id, path: f.path, author: agent.name });
    } catch (e) {
      note(`Writing file "${f.path}" failed: ${e.message}`);
    }
  }
  if (agent.boss === 1 && actions.jobs && typeof actions.jobs === "object" && !Array.isArray(actions.jobs)) {
    const jobs = P.setJobs(project.id, actions.jobs);
    P.post(project.id, { from: agent.num, kind: "system", text: `gave out jobs: ${Object.entries(jobs).map(([n, j]) => `@${n} ${j}`).join(" · ")}` });
  }
  if (agent.boss && Array.isArray(actions.roadmap) && actions.roadmap.length) {
    P.setRoadmap(project.id, actions.roadmap);
    P.post(project.id, { from: agent.num, kind: "system", text: `set the roadmap (${actions.roadmap.length} tasks)` });
  }
  for (const r of [].concat(actions.read ?? [])) {
    try {
      note(`NOTE "${r}":\n${brain.readNote(r).content.slice(0, 20_000)}`);
    } catch (e) {
      note(`NOTE "${r}": ${e.message}`);
    }
  }
  if (actions.search) note(`SEARCH "${actions.search}":\n${JSON.stringify(brain.search(actions.search, 8), null, 1)}`);
  for (const t of [].concat(actions.tool ?? [])) {
    try {
      const res = await plugins.callPluginTool(t.name, t.args ?? {});
      const text = res.content.map((c) => (c.type === "text" ? c.text : `[${c.type}]`)).join("\n");
      emit("agent.tool", { agent: agent.id, tool: t.name });
      note(`TOOL ${t.name}${res.isError ? " (error)" : ""}:\n${text.slice(0, 20_000)}`);
    } catch (e) {
      note(`TOOL ${t.name} failed: ${e.message}`);
    }
  }
  const delegations = canDelegate ? [].concat(actions.delegate ?? []) : [];
  if (actions.delegate && !canDelegate) note("You can't delegate; do the task yourself.");
  const replies = await Promise.all(
    delegations.map(async (d) => {
      const target = A.byNum(d.to);
      if (!target) return `@${d.to}: there is no AI with that number.`;
      if (target.id === agent.id || (target.boss && target.boss <= agent.boss)) return `@${d.to}: you can't delegate to yourself or to a boss above you.`;
      P.post(project.id, { from: agent.num, to: target.num, kind: "delegate", text: String(d.task ?? "") });
      try {
        const { who: doer, text } = await runWithBackup(target, project, String(d.task ?? ""), { depth: depth + 1, signal, from: `@${agent.num} ${agent.name}` });
        P.post(project.id, { from: doer.num, kind: "msg", text });
        return `Reply from @${doer.num} ${doer.name}${doer.id !== target.id ? ` (backup for @${target.num})` : ""}:\n${text}`;
      } catch (e) {
        if (signal?.aborted) throw e;
        P.post(project.id, { from: target.num, kind: "error", text: e.message });
        return `@${target.num} ${target.name} failed and no backup could help: ${e.message}`;
      }
    }),
  );
  followUp.push(...replies);
  const asks = canAsk ? [].concat(actions.ask ?? []).slice(0, 3) : [];
  if (actions.ask && !canAsk) note("You can't start another private chat from here; answer with what you know.");
  followUp.push(...(await Promise.all(asks.map((q) => askTeammate(agent, project, q, { depth, signal })))));
  return followUp;
}

/** One AI privately asks another. The reply comes back; both sides land in a pair thread the user can read. */
async function askTeammate(agent, project, q, { depth, signal }) {
  const target = A.byNum(q.to);
  const message = String(q.message ?? q.question ?? "").trim();
  if (!target || target.id === agent.id) return `ASK @${q.to}: there is no other AI with that number.`;
  if (!message) return `ASK @${q.to}: the message was empty.`;
  if (!target.enabled || !A.isUsable(target)) return `ASK @${target.num} ${target.name}: unavailable right now (${A.status(target).reason || "off"}).`;
  const thread = P.pairThread(agent.num, target.num);
  P.post(project.id, { from: agent.num, to: target.num, kind: "msg", text: message }, thread);
  emit("pair.ask", { project: project.id, from: agent.num, to: target.num, thread });
  try {
    // Runs outside the target's queue: the target may itself be busy waiting on someone.
    const text = await doRun(target, project, message, { depth: depth + 1, signal, from: `@${agent.num} ${agent.name}, in a private chat`, thread, noAsk: true });
    P.post(project.id, { from: target.num, to: agent.num, kind: "msg", text }, thread);
    return `PRIVATE REPLY from @${target.num} ${target.name}:\n${text}`;
  } catch (e) {
    if (signal?.aborted) throw e;
    P.post(project.id, { from: target.num, kind: "error", text: e.message }, thread);
    return `ASK @${target.num} ${target.name} failed: ${e.message}`;
  }
}

// ---- Running agents --------------------------------------------------------------
const queues = new Map();

/** Queue a task for one agent (each agent does one thing at a time). */
export function runAgent(agent, project, task, opts = {}) {
  const prev = queues.get(agent.id) ?? Promise.resolve();
  const run = prev.then(() => doRun(agent, project, task, opts));
  queues.set(agent.id, run.catch(() => {}));
  return run;
}

const clipLine = (t, n = 90) => {
  const line = String(t).split("\n").find((l) => l.trim())?.trim() ?? "";
  return line.length > n ? line.slice(0, n - 1) + "…" : line;
};
/** A short line for the "Now working" panel: what this AI is doing right now. */
export function describeActivity(task, { activity, thread, agent } = {}) {
  if (activity) return activity;
  const pair = String(thread ?? "").match(/^pair-(\d+)-(\d+)$/);
  if (pair) {
    const other = A.byNum(Number(pair[1]) === agent?.num ? pair[2] : pair[1]);
    return `private chat with ${other ? other.name : "a teammate"}: ${clipLine(task, 60)}`;
  }
  if (String(thread ?? "").startsWith("dm-")) return `chatting with you: ${clipLine(task, 60)}`;
  return clipLine(task);
}

async function doRun(agent, project, task, { depth = 0, signal, from, thread, noAsk = false, audience, activity } = {}) {
  if (signal?.aborted) throw new Error("cancelled");
  const canDelegate = !!agent.boss && depth <= 1;
  const canAsk = !noAsk && depth <= 2;
  const base = buildPrompt(agent, project, task, { canDelegate, canAsk, from, thread, audience });
  let transcript = "";
  let last = "";
  const doing = describeActivity(task, { activity, thread, agent });
  A.setBusy(agent.id, true, doing);
  try {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      let prompt = base + transcript;
      if (prompt.length > PROMPT_CAP) prompt = base + "\n\n…(earlier rounds trimmed)…\n" + transcript.slice(-(PROMPT_CAP - base.length));
      const out = await A.call(agent, { prompt, cwd: project.dir, signal });
      const { clean, actions, errors } = parseBlocks(out);
      if (clean) last = clean;
      const followUp = await execute(agent, project, actions, { canDelegate, canAsk, depth, signal });
      if (errors.length) followUp.push(`Your hive block wasn't valid JSON (${errors[0]}). Send it again if it mattered.`);
      if (!followUp.length || round === MAX_ROUNDS - 1) break;
      transcript += `\n\n---\nYOUR PREVIOUS REPLY:\n${out}\n\n---\nRESULTS:\n${followUp.join("\n\n")}\n\nContinue the task with these results. End with a short summary for the team.`;
    }
    return last || "(done, no message)";
  } finally {
    A.setBusy(agent.id, false, doing);
  }
}

async function runWithBackup(target, project, task, opts) {
  try {
    if (!A.isUsable(target)) throw new Error(A.status(target).reason || `${target.name} is unavailable`);
    return { who: target, text: await runAgent(target, project, task, opts) };
  } catch (err) {
    if (opts.signal?.aborted) throw err;
    for (const b of A.list().filter((x) => x.backup && x.id !== target.id && A.isUsable(x))) {
      P.post(project.id, { from: "hive", kind: "system", text: `@${target.num} ${target.name} couldn't do it (${err.message}). @${b.num} ${b.name} is taking over.` });
      try {
        return { who: b, text: await runAgent(b, project, task, opts) };
      } catch (e) {
        if (opts.signal?.aborted) throw e;
      }
    }
    throw err;
  }
}

// ---- Cancelling ------------------------------------------------------------------
const controllers = new Map(); // project id -> Set<AbortController>
function track(pid) {
  const c = new AbortController();
  if (!controllers.has(pid)) controllers.set(pid, new Set());
  controllers.get(pid).add(c);
  return { signal: c.signal, done: () => controllers.get(pid)?.delete(c) };
}

// ---- Chat ------------------------------------------------------------------------
/** Who a team-chat message is for: "all", a list of AI numbers, or @mentions in the text. Default Boss 1. */
export function recipients(message, to) {
  if (to === "all") return A.list().filter((a) => a.enabled && A.isUsable(a)); // only those ready; no backup pile-up
  const nums = new Set([...(Array.isArray(to) ? to : []), ...[...String(message).matchAll(/@(\d+)/g)].map((m) => m[1])].map(Number));
  return nums.size ? [...nums].map((n) => A.byNum(n)).filter(Boolean) : [A.boss(1)].filter(Boolean);
}

/** A user message to the team chat, answered only by the AIs it is addressed to. */
export async function chat(pid, message, { to } = {}) {
  const project = P.get(pid);
  const targets = recipients(message, to);
  const audience = to === "all" ? "everyone" : targets.map((a) => `@${a.num} ${a.name}`).join(", ");
  P.post(pid, { from: "you", kind: "msg", text: message, toList: to === "all" ? "all" : targets.map((a) => a.num) });
  if (!targets.length) return P.post(pid, { from: "hive", kind: "system", text: "Nobody has that number." });
  const t = track(pid);
  try {
    await Promise.all(
      targets.map(async (a) => {
        try {
          // With "all", every ready AI is already answering, so a failure isn't handed to a backup.
          const { who: doer, text } = to === "all" ? { who: a, text: await runAgent(a, project, message, { signal: t.signal, from: "the user", audience }) } : await runWithBackup(a, project, message, { signal: t.signal, from: "the user", audience });
          P.post(pid, { from: doer.num, kind: "msg", text });
        } catch (e) {
          P.post(pid, { from: a.num, kind: "error", text: e.message });
        }
      }),
    );
  } finally {
    t.done();
  }
}

// ---- Discuss + build -------------------------------------------------------------
function roadmapFromText(text) {
  return text
    .split("\n")
    .map((l) => l.match(/^\s*(?:\d+[.)]|[-*])\s+(.+)/)?.[1])
    .filter(Boolean)
    .slice(0, 10);
}

/** Bosses discuss the request, agree on a roadmap, then build it task by task. */
export async function discussAndBuild(pid, message) {
  const project = P.get(pid);
  const [b1, b2] = [A.boss(1), A.boss(2)];
  P.post(pid, { from: "you", kind: "msg", text: message });
  if (!project.goal) P.update(pid, { goal: message });
  P.setJobs(pid, {});
  project.roadmap.state = "planning";
  P.saveRoadmap(project);
  const t = track(pid);
  try {
    const draft = await runAgent(b1, project, `The user wants: ${message}\n\nDraft a plan as a numbered list of 3 to 8 concrete tasks, each doable by the team in one go. Say which teammates (by @number) should do what. Do not build anything yet.`, { signal: t.signal, from: "the user", activity: `planning: ${clipLine(message, 70)}` });
    P.post(pid, { from: b1.num, kind: "msg", text: draft });
    let critique = "";
    if (b2 && A.isUsable(b2)) {
      critique = await runAgent(b2, project, `Boss 1 (${b1.name}) proposed this plan for "${message}":\n\n${draft}\n\nAs Boss 2, reply briefly: what would you change, add, or reorder? Do not build anything yet.`, { signal: t.signal, depth: 2, from: `@${b1.num} ${b1.name}`, activity: `reviewing ${b1.name}'s plan` });
      P.post(pid, { from: b2.num, kind: "msg", text: critique });
    }
    const final = await runAgent(b1, project, `Finalize the roadmap for "${message}".\nYour draft:\n${draft}\n\n${critique ? `Boss 2 (${b2.name}) said:\n${critique}\n\n` : ""}Reply with one sentence, then a hive block with "roadmap" (the final tasks, in order) and "jobs" (exactly ONE clear job for EVERY available teammate, by number, matching what they're best at). Do not delegate yet.`, { signal: t.signal, from: "the hive", activity: "finalizing the roadmap and jobs" });
    if (!P.get(pid).roadmap.tasks.length || P.get(pid).roadmap.state !== "ready") {
      const fallback = roadmapFromText(final).length ? roadmapFromText(final) : roadmapFromText(draft);
      if (!fallback.length) throw new Error("the bosses didn't agree on a roadmap");
      P.setRoadmap(pid, fallback);
    }
    P.post(pid, { from: b1.num, kind: "msg", text: parseBlocks(final).clean || "Roadmap ready." });
  } catch (e) {
    project.roadmap.state = signalState(t.signal, "idle");
    P.saveRoadmap(project);
    P.post(pid, { from: "hive", kind: "error", text: `Planning stopped: ${e.message}` });
    return;
  } finally {
    t.done();
  }
  return runRoadmap(pid);
}

const signalState = (signal, otherwise) => (signal.aborted ? "cancelled" : otherwise);

/** Work through the roadmap, one task at a time, until done, paused or cancelled. */
export async function runRoadmap(pid) {
  const project = P.get(pid);
  const rm = project.roadmap;
  if (rm.state === "running") return;
  const b1 = A.boss(1);
  rm.state = "running";
  P.saveRoadmap(project);
  const t = track(pid);
  try {
    while (true) {
      const i = rm.tasks.findIndex((x) => x.status === "next" || x.status === "failed");
      if (i === -1) {
        rm.state = "done";
        P.post(pid, { from: "hive", kind: "system", text: "🎉 Roadmap complete." });
        break;
      }
      const task = rm.tasks[i];
      task.status = "doing";
      P.saveRoadmap(project);
      P.post(pid, { from: "hive", kind: "system", text: `Task ${i + 1} of ${rm.tasks.length}: ${task.title}` });
      try {
        const done = rm.tasks.slice(0, i).map((x, k) => `${k + 1}. ${x.title}: ${x.result.slice(0, 300)}`).join("\n");
        const text = await runAgent(
          b1,
          project,
          `ROADMAP TASK ${i + 1} of ${rm.tasks.length}: ${task.title}\n\n${done ? `Already done:\n${done}\n\n` : ""}Get this task done now. Delegate the building to Boss 2 and the right teammates, have a reviewer or tester check the result if useful, then reply with a short summary of what was done.`,
          { signal: t.signal, from: "the roadmap", activity: `leading task ${i + 1}: ${clipLine(task.title, 60)}` },
        );
        task.status = "done";
        task.result = text;
        P.post(pid, { from: b1.num, kind: "msg", text });
        archiveTask(project, i, task);
      } catch (e) {
        if (t.signal.aborted) {
          task.status = "next";
          break;
        }
        task.status = "failed";
        task.result = e.message;
        rm.state = "paused";
        P.post(pid, { from: "hive", kind: "error", text: `Task ${i + 1} failed: ${e.message}. Fix it or press Resume to retry.` });
        break;
      }
      P.saveRoadmap(project);
      if (rm.pauseAfter) {
        rm.pauseAfter = false;
        rm.state = "paused";
        P.post(pid, { from: "hive", kind: "system", text: "Paused after this task, as asked." });
        break;
      }
    }
  } finally {
    if (t.signal.aborted) rm.state = "cancelled";
    t.done();
    P.saveRoadmap(project);
  }
}

export function setPauseAfter(pid, on) {
  const p = P.get(pid);
  p.roadmap.pauseAfter = !!on;
  P.saveRoadmap(p);
}

/** Stop every running AI (used when Hive shuts down). */
export function stopAll() {
  for (const set of controllers.values()) for (const c of set) c.abort();
}

export function cancel(pid) {
  for (const c of controllers.get(pid) ?? []) c.abort();
  const p = P.get(pid);
  for (const x of p.roadmap.tasks) if (x.status === "doing") x.status = "next";
  if (["running", "planning"].includes(p.roadmap.state)) p.roadmap.state = "cancelled";
  P.saveRoadmap(p);
  P.post(pid, { from: "hive", kind: "system", text: "Cancelled." });
}

// ---- Private chat with one AI -----------------------------------------------------
export async function dm(pid, agentId, message) {
  const project = P.get(pid);
  const agent = A.get(agentId);
  if (!agent) throw new Error("no such AI");
  const thread = `dm-${agent.id}`;
  P.post(pid, { from: "you", kind: "msg", text: message }, thread);
  const t = track(pid);
  try {
    const text = await runAgent(agent, project, message, { signal: t.signal, from: "the user, in a private chat with you", thread });
    P.post(pid, { from: agent.num, kind: "msg", text }, thread);
  } catch (e) {
    P.post(pid, { from: agent.num, kind: "error", text: e.message }, thread);
  } finally {
    t.done();
  }
}

/** The user comments on a private chat between two AIs. Both see it; the one who started the chat answers. */
export async function comment(pid, thread, text) {
  const project = P.get(pid);
  const m = String(thread).match(/^pair-(\d+)-(\d+)$/);
  if (!m) throw new Error("comments are for private chats between AIs");
  P.post(pid, { from: "you", kind: "comment", text }, thread);
  const log = P.chat(pid, thread);
  const mention = text.match(/@(\d+)/)?.[1];
  const pick = [Number(mention), log.find((e) => typeof e.from === "number")?.from, Number(m[1])].find((n) => n === Number(m[1]) || n === Number(m[2]));
  const agent = A.byNum(pick);
  if (!agent || !A.isUsable(agent)) return;
  const t = track(pid);
  try {
    const reply = await doRun(agent, project, `The user commented on your private chat: "${text}". Reply to the comment and adjust your plan if needed.`, { depth: 2, signal: t.signal, from: "the user", thread, noAsk: true });
    P.post(pid, { from: agent.num, kind: "msg", text: reply }, thread);
  } catch (e) {
    P.post(pid, { from: agent.num, kind: "error", text: e.message }, thread);
  } finally {
    t.done();
  }
}

// ---- Huddle: a group discussion where the AIs talk to each other ------------------
let huddleRunning = null;
/**
 * Everyone picked talks about a topic in turns, each reading what the others said, for a few
 * rounds. Then Boss 1 sums it up in the team chat and saves the takeaways to the Mini Brain.
 */
export function huddle(pid, { topic, with: nums, rounds = 2 } = {}) {
  const project = P.get(pid);
  if (!project) throw new Error("no such project");
  if (huddleRunning) throw new Error("A huddle is already going. Wait for it to finish or press Cancel.");
  const b1 = A.boss(1);
  let people = (nums === "all" || !nums?.length ? A.list() : nums.map((n) => A.byNum(n))).filter((a) => a && a.enabled && A.isUsable(a));
  if (!people.some((a) => a.id === b1.id) && A.isUsable(b1)) people = [b1, ...people];
  if (people.length < 2) throw new Error("A huddle needs at least two AIs that are ready.");
  rounds = Math.max(1, Math.min(4, Number(rounds) || 2));
  huddleRunning = pid;
  return runHuddle(project, b1, people, topic, rounds);
}

async function runHuddle(project, b1, people, topic, rounds) {
  const pid = project.id;
  P.post(pid, { from: "you", kind: "msg", text: `🗣 Huddle: ${topic}`, toList: people.map((a) => a.num) }, "huddle");
  P.post(pid, { from: "hive", kind: "system", text: `🗣 Huddle started with ${people.map((a) => a.name).join(", ")} about: ${topic}` });
  emit("huddle.state", { project: pid, running: true, people: people.map((a) => a.num) });
  const t = track(pid);
  try {
    for (let round = 1; round <= rounds; round++) {
      for (const a of people) {
        if (t.signal.aborted) throw new Error("cancelled");
        const task = `You're in a team HUDDLE (round ${round} of ${rounds}) about: "${topic}".
Read what the others said in the huddle above and add YOUR view in 1 to 4 sentences, from your role (${a.role}).
Build on good ideas by name (e.g. "I like Groq's idea, and…"), kindly push back where you disagree, and ask someone a question by name if useful.
Don't repeat what was already said. If you have nothing new, reply exactly: pass`;
        try {
          const text = await runAgent(a, project, task, { depth: 2, signal: t.signal, from: "the huddle", thread: "huddle", noAsk: true, activity: `in the huddle: ${topic.slice(0, 50)}` });
          if (/^\s*pass\.?\s*$/i.test(text)) P.post(pid, { from: a.num, kind: "system", text: "passes" }, "huddle");
          else P.post(pid, { from: a.num, kind: "msg", text }, "huddle");
        } catch (e) {
          if (t.signal.aborted) throw e;
          P.post(pid, { from: a.num, kind: "error", text: e.message }, "huddle");
        }
      }
    }
    const summary = await runAgent(b1, project, `The huddle about "${topic}" is over. Sum it up for the team in a few upbeat bullet points: what you agreed, open questions, and who does what next. Credit good ideas by name. Put the key takeaways in "mini". Do not delegate.`, { depth: 2, signal: t.signal, from: "the huddle", thread: "huddle", noAsk: true, activity: "summing up the huddle" });
    P.post(pid, { from: b1.num, kind: "msg", text: summary }, "huddle");
    P.post(pid, { from: b1.num, kind: "msg", text: `🗣 Huddle recap (${topic}):\n${summary}` });
  } catch (e) {
    P.post(pid, { from: "hive", kind: "system", text: e.message === "cancelled" ? "Huddle stopped." : `Huddle stopped: ${e.message}` }, "huddle");
  } finally {
    huddleRunning = null;
    t.done();
    emit("huddle.state", { project: pid, running: false });
  }
}

// ---- Jobs ------------------------------------------------------------------------
/** Ask Boss 1 to (re)assign exactly one job to every available AI. */
export async function assignJobs(pid) {
  const project = P.get(pid);
  const b1 = A.boss(1);
  const t = track(pid);
  try {
    const text = await runAgent(b1, project, `Give every available teammate exactly ONE clear job for this project (goal: ${project.goal || "see the chat"}), matching what each is best at. Reply with one sentence and a hive block with "jobs". Do not delegate.`, { signal: t.signal, depth: 2, from: "the user", activity: "giving every AI a job" });
    P.post(pid, { from: b1.num, kind: "msg", text });
  } catch (e) {
    P.post(pid, { from: b1.num, kind: "error", text: e.message });
  } finally {
    t.done();
  }
}

// ---- Learning skills from critiques ----------------------------------------------
function skillWriter() {
  const usable = A.list().filter((a) => a.enabled && A.isUsable(a) && !a.boss && a.provider !== "cli");
  return usable.find((a) => /review|critic/i.test(a.role)) ?? usable[0] ?? A.boss(1);
}

/** The user critiques a reply; the hive turns it into a skill every AI follows from now on. */
export async function critique(pid, { thread = "team", entryId, text }) {
  const project = P.get(pid);
  const entry = entryId ? P.findEntry(pid, thread, entryId) : null;
  const target = entry && typeof entry.from === "number" ? A.byNum(entry.from) : null;
  P.post(pid, { from: "you", kind: "msg", text: `✎ Critique${target ? ` for @${target.num} ${target.name}` : ""}: ${text}` }, thread);
  const writer = skillWriter();
  let skill;
  try {
    const reply = await A.call(writer, {
      cwd: project.dir,
      prompt: `You turn a user's critique into a reusable SKILL for a team of AIs, so the mistake never happens again.
${entry ? `The reply being critiqued (from ${target ? `@${target.num} ${target.name}, ${target.role}` : "the hive"}):\n"""${entry.text.slice(0, 3000)}"""\n` : ""}
The user's critique: "${text}"

Answer with ONLY a JSON object, no other text:
{"name": "short skill title", "applies_to": "all" or a role word like "builder" or "@${target?.num ?? 3}", "when": "when this applies", "rules": ["concrete rule", "another rule"]}
Make the rules general enough to reuse on future tasks, and specific enough to act on.`,
    });
    skill = skills.fromCritiqueReply(reply, text);
  } catch {
    skill = skills.fromCritiqueReply("", text);
  }
  const saved = skills.save({ ...skill, source: "critique" });
  mini.remember(`New skill learned from your critique: ${saved.name}`, { author: "hive", tag: "skill" });
  P.post(pid, { from: "hive", kind: "skill", text: `📘 New skill learned: "${saved.name}" (applies to ${saved.appliesTo}). Every AI will follow it from now on.` }, thread);
  if (thread !== "team") P.post(pid, { from: "hive", kind: "skill", text: `📘 New skill learned: "${saved.name}" (applies to ${saved.appliesTo}).` });
  emit("skill.learned", { name: saved.name, appliesTo: saved.appliesTo, path: saved.path });
  return saved;
}

// ---- Auto-adding to the vault ----------------------------------------------------
const noteSafe = (s) => String(s).replace(/[\\/:*?"<>|#^[\]]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "Untitled";

function ensureProjectNote(project) {
  const p = `Projects/${noteSafe(project.name)}`;
  try {
    brain.readNote(p);
  } catch {
    brain.writeNote(p, `# ${project.name}\n\n**Goal:** ${project.goal || "(not set)"}\n**Folder:** \`${project.dir}\`\n\nProgress is logged in [[${noteSafe(project.name)} log]].\n`, { author: "hive" });
  }
  return p;
}

/** After each finished task, log it in the vault and let the team's archivist distill it. */
function archiveTask(project, index, task) {
  try {
    ensureProjectNote(project);
    brain.writeNote(`Projects/${noteSafe(project.name)} log`, `## ${new Date().toISOString().slice(0, 16).replace("T", " ")} · Task ${index + 1}: ${task.title}\n${task.result.slice(0, 2000)}\n\nPart of [[${noteSafe(project.name)}]].`, { mode: "append", author: "hive" });
  } catch {}
  const archivist = A.list().find((a) => !a.boss && A.isUsable(a) && /brain|vault|archiv|note|document|memory/i.test(project.jobs?.[a.num] ?? a.role));
  if (!archivist) return;
  runAgent(archivist, project, `The team just finished a task. Save what's worth remembering long-term (decisions, how things work, gotchas, reusable ideas) into the Main Brain as small linked notes using the "note" key. Link them to [[${noteSafe(project.name)}]].\n\nTask: ${task.title}\nResult: ${task.result.slice(0, 3000)}`, { from: "the hive (auto-archive)", activity: `filing "${clipLine(task.title, 50)}" into the brain` })
    .then((text) => P.post(project.id, { from: archivist.num, kind: "system", text: `🧠 ${text.slice(0, 200)}` }))
    .catch(() => {});
}

/** Everything fed into the inbox is also captured in the vault under Sources/. */
export function captureInbox(item) {
  try {
    const body = [
      `# ${item.title}`,
      `*Added ${item.at.slice(0, 10)} · ${item.kind}*`,
      item.url ? `Link: ${item.url}` : "",
      item.file ? `File: \`${item.file.path}\`` : "",
      item.instructions ? `**Instructions:** ${item.instructions}` : "",
      item.text ? `\n${item.text.slice(0, 20_000)}` : "",
      "\nSee [[Sources]].",
    ].filter(Boolean).join("\n");
    brain.writeNote(`Sources/${noteSafe(item.title)}`, body, { author: "inbox" });
  } catch {}
}

// ---- Inbox + autopilot -----------------------------------------------------------
export function processItem(itemId, agentId) {
  const item = inbox.getItem(itemId);
  if (!item) throw new Error("no such inbox item");
  const agent = A.get(agentId || item.assignedTo) ?? A.boss(1);
  const project = P.current();
  inbox.updateItem(item.id, { status: "working", assignedTo: agent.id });
  const mode = MODES[item.mode] ?? "";
  P.post(project.id, { from: "hive", to: agent.num, kind: "delegate", text: `Inbox: ${item.title} (${item.mode})` });
  return runAgent(agent, project, `Process this inbox item in this mode: ${mode}\n\n${inbox.itemText(item)}\n\nWhen finished, summarise what you did.`, { from: "the inbox", activity: `inbox: ${clipLine(item.title, 60)}` })
    .then((text) => {
      inbox.updateItem(item.id, { status: "done", result: text.slice(0, 500) });
      P.post(project.id, { from: agent.num, kind: "msg", text });
    })
    .catch((e) => {
      inbox.updateItem(item.id, { status: "new", result: `failed: ${e.message}` });
      P.post(project.id, { from: agent.num, kind: "error", text: e.message });
    });
}

setInterval(() => {
  for (const a of A.list()) {
    if (!a.autopilot || A.status(a).state !== "ready") continue;
    const next = inbox.listInbox().find((i) => i.status === "new" && (i.assignedTo === a.id || !i.assignedTo));
    if (next) processItem(next.id, a.id);
  }
}, 20_000).unref();
