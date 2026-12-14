// BOSSES: the two lead AIs. Each runs a Claude tool-use loop whose tools are the
// shared Main Brain, the shared Mini Brain, the inbox, the other boss, and plugins.
import Anthropic from "@anthropic-ai/sdk";
import { readJSON, writeJSON } from "./store.js";
import { emit } from "./events.js";
import * as brain from "./brain.js";
import * as mini from "./mini.js";
import * as inbox from "./inbox.js";
import * as plugins from "./plugins.js";

const FILE = "bosses.json";
const DEFAULT_MODEL = "claude-opus-5-5";
const FALLBACK_MODELS = new Set(["claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"]);
const MAX_STEPS = 30;

export const MODES = {
  learn: "LEARN: study what you are given, extract the key ideas, and file them as well-linked notes in the Main Brain. Prefer many small atomic notes joined by [[wikilinks]] over one big dump.",
  build: "BUILD: turn what you are given into something concrete: code, a plan, a 3D scene (via plugins such as Blender), a document. Record what you built and how in the Main Brain.",
  experiment: "EXPERIMENT: form a hypothesis, try variations, compare results, and write up what worked and what didn't in the Main Brain under Experiments/.",
};

const DEFAULTS = [
  {
    id: "alpha",
    name: "Queen",
    color: "#f5b301",
    persona: "The strategist. Plans, organises the Main Brain, and decides what the hive should learn next.",
    model: DEFAULT_MODEL,
    effort: "medium",
    mode: "learn",
    autopilot: false,
    plugins: null,
  },
  {
    id: "beta",
    name: "Drone",
    color: "#4fc3f7",
    persona: "The maker. Builds, prototypes and experiments, then reports results back to the hive.",
    model: DEFAULT_MODEL,
    effort: "medium",
    mode: "build",
    autopilot: false,
    plugins: null,
  },
];

let bosses = readJSON(FILE, DEFAULTS);
const saveBosses = () => writeJSON(FILE, bosses);
const histories = new Map(bosses.map((b) => [b.id, readJSON(`history/${b.id}.json`, [])]));
const status = new Map(bosses.map((b) => [b.id, "idle"]));
const queues = new Map(bosses.map((b) => [b.id, Promise.resolve()]));

let client;
function getClient() {
  // Resolves ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN or an `ant auth login` profile.
  client ??= new Anthropic();
  return client;
}

export const listBosses = () => bosses.map((b) => ({ ...b, status: status.get(b.id), turns: histories.get(b.id).length }));
export const getBoss = (bossId) => bosses.find((b) => b.id === bossId);
export const getHistory = (bossId) => histories.get(bossId) ?? [];

export function updateBoss(bossId, patch) {
  const b = getBoss(bossId);
  if (!b) throw new Error("no such boss");
  for (const k of ["name", "color", "persona", "model", "effort", "mode", "autopilot", "plugins"]) {
    if (k in patch) b[k] = patch[k];
  }
  saveBosses();
  emit("boss.update", { boss: b.id });
  return b;
}

export function resetThread(bossId) {
  histories.set(bossId, []);
  writeJSON(`history/${bossId}.json`, []);
  emit("boss.reset", { boss: bossId });
}

function systemPrompt(b) {
  const other = bosses.find((x) => x.id !== b.id);
  return `You are ${b.name}, one of the two bosses of the Hive, a small society of AIs.
Your role: ${b.persona}
The other boss is ${other?.name ?? "absent"} (${other?.persona ?? ""}).

Shared memory, used by every AI in the hive:
- MAIN BRAIN: a permanent Obsidian vault of markdown notes. Use brain_search before writing so you extend notes instead of duplicating them. Link related notes with [[Note Name]]. Give notes clear titles and folders (e.g. Topics/, Projects/, Experiments/, People/).
- MINI BRAIN: shared short-term working memory (a focus line plus a rolling feed of recent thoughts). Post brief progress notes with mini_note so the other boss knows what you're doing. Its current contents are shown at the top of each user turn.

Inbox items are things the user fed the hive (text, links, images, PDFs, 3D models, data). Open them with inbox_open and mark them done with inbox_done and a short summary.
Plugins give you extra tools (e.g. Blender for 3D work, other AIs for second opinions). Use them when they help.

Work modes:
- ${MODES.learn}
- ${MODES.build}
- ${MODES.experiment}

Finish each task with a short plain-language reply to the user saying what you did and which notes you touched.`;
}

function baseTools(b, depth) {
  const tools = [
    { name: "brain_search", description: "Keyword search across the Main Brain. Returns note paths with snippets.", input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } },
    { name: "brain_read", description: "Read a Main Brain note by its vault path, e.g. 'Topics/Bees.md'. Also returns notes that link to it.", input_schema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } },
    { name: "brain_write", description: "Create or update a Main Brain note. mode 'overwrite' replaces the note, 'append' adds to the end. Use markdown and [[wikilinks]].", input_schema: { type: "object", properties: { path: { type: "string" }, content: { type: "string" }, mode: { type: "string", enum: ["overwrite", "append"] } }, required: ["path", "content"] } },
    { name: "brain_list", description: "List Main Brain notes, newest first. Optionally within a folder.", input_schema: { type: "object", properties: { folder: { type: "string" } } } },
    { name: "mini_note", description: "Post a short thought, status or finding to the shared Mini Brain.", input_schema: { type: "object", properties: { text: { type: "string" }, tag: { type: "string", description: "e.g. progress, idea, question, result" } }, required: ["text"] } },
    { name: "mini_focus", description: "Replace the Mini Brain's shared focus line (the hive's current goal).", input_schema: { type: "object", properties: { focus: { type: "string" } }, required: ["focus"] } },
    { name: "inbox_list", description: "List inbox items with their status and who they are assigned to.", input_schema: { type: "object", properties: {} } },
    { name: "inbox_open", description: "Open an inbox item to see its full content (text, image, PDF, or file path).", input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
    { name: "inbox_done", description: "Mark an inbox item processed, with a short summary of what you did.", input_schema: { type: "object", properties: { id: { type: "string" }, summary: { type: "string" } }, required: ["id", "summary"] } },
  ];
  if (depth === 0 && bosses.length > 1) {
    tools.push({ name: "ask_boss", description: "Send a message or request to the other boss and get their reply. They share the same brains.", input_schema: { type: "object", properties: { message: { type: "string" } }, required: ["message"] } });
  }
  const ais = plugins.aiPlugins(b.plugins);
  if (ais.length) {
    tools.push({
      name: "ask_ai",
      description: `Ask another AI plugin for a second opinion or a draft. Available: ${ais.map((a) => `${a.name} (${a.model})`).join(", ")}.`,
      input_schema: { type: "object", properties: { plugin: { type: "string", enum: ais.map((a) => a.name) }, prompt: { type: "string" } }, required: ["plugin", "prompt"] },
    });
  }
  return [...tools, ...plugins.pluginTools(b.plugins)];
}

async function runTool(b, name, input, depth) {
  switch (name) {
    case "brain_search":
      return JSON.stringify(brain.search(input.query));
    case "brain_read": {
      const n = brain.readNote(input.path);
      return `${n.content}\n\n---\nBacklinks: ${brain.backlinks(n.path).join(", ") || "none"}`;
    }
    case "brain_write":
      return JSON.stringify(brain.writeNote(input.path, input.content, { mode: input.mode, author: b.name }));
    case "brain_list":
      return JSON.stringify(brain.listNotes(input.folder || "").slice(0, 200).map((n) => n.path));
    case "mini_note":
      mini.remember(input.text, { author: b.name, tag: input.tag || "note" });
      return "noted";
    case "mini_focus":
      mini.setFocus(input.focus, b.name);
      return "focus updated";
    case "inbox_list":
      return JSON.stringify(inbox.listInbox().map(({ id, title, kind, status, assignedTo, mode }) => ({ id, title, kind, status, assignedTo, mode })));
    case "inbox_open": {
      const item = inbox.getItem(input.id);
      if (!item) throw new Error("no such inbox item");
      if (item.status === "new") inbox.updateItem(item.id, { status: "working", assignedTo: item.assignedTo || b.id });
      return inbox.itemContent(item);
    }
    case "inbox_done":
      inbox.updateItem(input.id, { status: "done", result: input.summary });
      return "marked done";
    case "ask_boss": {
      const other = bosses.find((x) => x.id !== b.id);
      return await ask(other.id, `Message from ${b.name}: ${input.message}`, depth + 1);
    }
    case "ask_ai":
      return await plugins.askAI(input.plugin, input.prompt, `You are helping ${b.name}, an AI in a hive of AIs.`);
    default:
      if (name.startsWith("mcp_")) return await plugins.callPluginTool(name, input);
      throw new Error(`unknown tool ${name}`);
  }
}

/** One full boss turn: add a user message, then loop over tool calls until done. */
async function turn(bossId, userText, depth = 0, extraBlocks = []) {
  const b = getBoss(bossId);
  const history = histories.get(bossId);
  const persist = () => writeJSON(`history/${bossId}.json`, history);
  history.push({
    role: "user",
    content: [{ type: "text", text: `<mini_brain>\n${mini.miniContext()}\n</mini_brain>\n\nCurrent mode: ${b.mode}. ${MODES[b.mode] ?? ""}\n\n${userText}` }, ...extraBlocks],
  });
  persist();
  status.set(bossId, "thinking");
  emit("boss.status", { boss: bossId, status: "thinking" });

  let finalText = "";
  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      const tools = baseTools(b, depth);
      const params = {
        model: b.model || DEFAULT_MODEL,
        max_tokens: 64000,
        system: [{ type: "text", text: systemPrompt(b), cache_control: { type: "ephemeral" } }],
        output_config: { effort: b.effort || "medium" },
        tools,
        messages: history,
      };
      let stream;
      if (FALLBACK_MODELS.has(params.model)) {
        stream = getClient().beta.messages.stream({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" });
      } else {
        stream = getClient().messages.stream(params);
      }
      stream.on("text", (delta) => emit("boss.delta", { boss: bossId, delta }));
      const msg = await stream.finalMessage();
      history.push({ role: "assistant", content: msg.content });
      persist();

      const text = msg.content.filter((c) => c.type === "text").map((c) => c.text).join("\n").trim();
      if (text) {
        finalText = text;
        emit("boss.say", { boss: bossId, text });
      }
      if (msg.stop_reason === "refusal") {
        finalText = `(declined: ${msg.stop_details?.explanation || "safety policy"})`;
        emit("boss.say", { boss: bossId, text: finalText });
        break;
      }
      if (msg.stop_reason === "max_tokens") {
        emit("boss.say", { boss: bossId, text: "(hit the output limit; ask me to continue)" });
        break;
      }
      const calls = msg.content.filter((c) => c.type === "tool_use");
      if (msg.stop_reason !== "tool_use" || !calls.length) break;

      status.set(bossId, "working");
      emit("boss.status", { boss: bossId, status: "working" });
      const results = await Promise.all(
        calls.map(async (call) => {
          emit("boss.tool", { boss: bossId, tool: call.name, input: summarize(call.input) });
          try {
            const out = await runTool(b, call.name, call.input ?? {}, depth);
            if (out && typeof out === "object" && "isError" in out) {
              return { type: "tool_result", tool_use_id: call.id, content: out.content, is_error: out.isError };
            }
            return { type: "tool_result", tool_use_id: call.id, content: typeof out === "string" ? out : out };
          } catch (err) {
            emit("boss.toolError", { boss: bossId, tool: call.name, error: String(err.message || err) });
            return { type: "tool_result", tool_use_id: call.id, content: `Error: ${err.message || err}`, is_error: true };
          }
        }),
      );
      history.push({ role: "user", content: results });
      persist();
    }
  } catch (err) {
    finalText = friendlyError(err);
    emit("boss.error", { boss: bossId, error: finalText });
    // Keep the history valid (and visible in the UI): close the open user turn.
    if (history.at(-1)?.role === "user") history.push({ role: "assistant", content: [{ type: "text", text: `⚠ ${finalText}` }] });
    persist();
  } finally {
    status.set(bossId, "idle");
    emit("boss.status", { boss: bossId, status: "idle" });
  }
  return finalText || "(done)";
}

function friendlyError(err) {
  if (err instanceof Anthropic.AuthenticationError) return "No valid Claude credentials. Run `ant auth login` or set ANTHROPIC_API_KEY, then restart Hive.";
  if (err instanceof Anthropic.RateLimitError) return "Rate limited by the Claude API. Try again in a moment.";
  if (err instanceof Anthropic.BadRequestError) return `Claude rejected the request: ${err.message}`;
  if (err instanceof Anthropic.APIError) return `Claude API error ${err.status ?? ""}: ${err.message}`;
  if (/credentials|api key|apiKey|authToken/i.test(String(err.message))) return "No Claude credentials found. Run `ant auth login` or set ANTHROPIC_API_KEY, then restart Hive.";
  return String(err.message || err);
}

const summarize = (input) => {
  const s = JSON.stringify(input ?? {});
  return s.length > 300 ? s.slice(0, 300) + "…" : s;
};

/** Queue a message for a boss (each boss handles one turn at a time). */
export function ask(bossId, text, depth = 0, extraBlocks = []) {
  if (!getBoss(bossId)) throw new Error("no such boss");
  if (depth > 0 && status.get(bossId) !== "idle") {
    return Promise.resolve(`${getBoss(bossId).name} is busy right now; leave them a mini_note instead.`);
  }
  const run = queues.get(bossId).then(() => turn(bossId, text, depth, extraBlocks));
  queues.set(bossId, run.catch(() => {}));
  return run;
}

/** Hand an inbox item to a boss. */
export function processItem(itemId, bossId) {
  const item = inbox.getItem(itemId);
  if (!item) throw new Error("no such inbox item");
  const b = getBoss(bossId || item.assignedTo || "alpha");
  inbox.updateItem(item.id, { status: "working", assignedTo: b.id });
  const modeNote = item.mode && item.mode !== b.mode ? `Use ${item.mode.toUpperCase()} mode for this item: ${MODES[item.mode] ?? ""}\n` : "";
  return ask(b.id, `${modeNote}Process this inbox item, then call inbox_done with a summary.`, 0, inbox.itemContent(item));
}

// AUTOPILOT: idle bosses with autopilot on pick up new inbox items by themselves.
setInterval(() => {
  for (const b of bosses) {
    if (!b.autopilot || status.get(b.id) !== "idle") continue;
    const next = inbox.listInbox().find((i) => i.status === "new" && (i.assignedTo === b.id || !i.assignedTo));
    if (next) processItem(next.id, b.id).catch(() => {});
  }
}, 15_000).unref();
