// AGENTS: every AI in the hive. Three kinds of provider:
//  - "cli":    a coding agent installed on this computer that signs in with your
//              subscription (Claude Code, Codex, Gemini CLI, Qwen Code…). No API key.
//  - "openai": any OpenAI-compatible chat API (OpenRouter free models,
//              Gemini, Groq, Pollinations, Ollama…). Keys live in hive/.env.
//  - "claude": the paid Claude API (optional).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFile } from "node:child_process";
import Anthropic from "@anthropic-ai/sdk";
import { ROOT, DATA_DIR, VAULT_DIR, readJSON, writeJSON, id } from "./store.js";
import { emit } from "./events.js";
import * as usage from "./usage.js";

const FILE = "agents.json";
// The desktop app keeps keys next to its data (HIVE_ENV_FILE); otherwise hive/.env.
const ENV_FILE = process.env.HIVE_ENV_FILE || path.join(ROOT, ".env");

// ---- Presets ---------------------------------------------------------------------
// Model "auto:a,b,c" = ask the provider which models exist right now and use the
// newest one matching the first preference that has a match (free models get renamed
// often). Add "!free" to only consider OpenRouter's free (":free") models.
export const PRESETS = {
  "claude-code": {
    label: "Claude Code (your Claude subscription)",
    provider: "cli",
    command: "claude",
    args: ["-p", "--permission-mode", "acceptEdits"],
    help: "Install Claude Code, then run `claude` once in a terminal and log in with your Claude account.",
    link: "https://docs.claude.com/en/docs/claude-code/setup",
  },
  codex: {
    label: "Codex (your ChatGPT subscription)",
    provider: "cli",
    command: "codex",
    args: ["exec", "--sandbox", "workspace-write", "--skip-git-repo-check", "--output-last-message", "{outFile}", "-"],
    help: "Install Codex (npm i -g @openai/codex), then run `codex login` and sign in with ChatGPT.",
    link: "https://github.com/openai/codex",
  },
  "gemini-cli": {
    label: "Gemini CLI (free with a Google account)",
    provider: "cli",
    command: "gemini",
    args: [],
    // Headless Gemini CLI refuses folders it hasn't been told to trust; Hive's project folders are yours.
    env: { GEMINI_CLI_TRUST_WORKSPACE: "true" },
    help: "Install Gemini CLI (npm i -g @google/gemini-cli), run `gemini` once and log in with Google.",
    link: "https://github.com/google-gemini/gemini-cli",
  },
  opencode: {
    label: "OpenCode (free models, no key)",
    provider: "cli",
    command: "opencode",
    args: ["run", "--model", "{model}"],
    // auto:… picks the first free OpenCode model matching a name; free ones end in "-free".
    model: "auto:deepseek,glm,big-pickle!free",
    help: "Install OpenCode (npm.cmd i -g opencode-ai on Windows, npm i -g opencode-ai elsewhere). Its free models need no account or key. See them with: opencode models",
    link: "https://opencode.ai/docs/",
  },
  "qwen-code": {
    label: "Qwen Code (free with a Qwen account)",
    provider: "cli",
    command: "qwen",
    args: [],
    help: "Install Qwen Code (npm i -g @qwen-code/qwen-code), run `qwen` once and log in.",
    link: "https://github.com/QwenLM/qwen-code",
  },
  openrouter: {
    label: "OpenRouter free models",
    provider: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    apiKeyEnv: "OPENROUTER_API_KEY",
    model: "auto:deepseek!free",
    dailyLimit: 50,
    help: "Make a free account and key at openrouter.ai/keys. Free models (ending in :free) cost nothing but have daily limits.",
    link: "https://openrouter.ai/keys",
  },
  gemini: {
    label: "Gemini API (free tier)",
    provider: "openai",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    apiKeyEnv: "GEMINI_API_KEY",
    model: "gemini-flash-latest",
    help: "Get a free key at Google AI Studio (aistudio.google.com/apikey).",
    link: "https://aistudio.google.com/apikey",
  },
  groq: {
    label: "Groq (free tier, very fast)",
    provider: "openai",
    baseUrl: "https://api.groq.com/openai/v1",
    apiKeyEnv: "GROQ_API_KEY",
    model: "auto:gpt-oss-120b,qwen3,llama-4,llama-3.3-70b",
    help: "Get a free key at console.groq.com/keys.",
    link: "https://console.groq.com/keys",
  },
  cerebras: {
    label: "Cerebras (free tier, very fast)",
    provider: "openai",
    baseUrl: "https://api.cerebras.ai/v1",
    apiKeyEnv: "CEREBRAS_API_KEY",
    model: "auto:gpt-oss-120b,qwen-3,llama",
    help: "Get a free key at cloud.cerebras.ai.",
    link: "https://cloud.cerebras.ai",
  },
  pollinations: {
    label: "Pollinations (free, no key)",
    provider: "openai",
    baseUrl: "https://text.pollinations.ai/openai",
    apiKeyEnv: "",
    model: "openai",
    // Pollinations renames models often; if one is refused, Hive tries the next.
    fallbackModels: ["openai-fast", "mistral", "qwen-coder", "deepseek", "llama"],
    help: "Free and keyless, but slower and less reliable. Good as a backup.",
    link: "https://pollinations.ai",
  },
  ollama: {
    label: "Ollama (runs on your own PC)",
    provider: "openai",
    baseUrl: "http://localhost:11434/v1",
    apiKeyEnv: "",
    model: "llama3.2",
    help: "Install Ollama and run `ollama pull llama3.2`. Free and unlimited, but needs a decent GPU or lots of RAM.",
    link: "https://ollama.com",
  },
  "claude-api": {
    label: "Claude API (paid per use)",
    provider: "claude",
    model: "claude-opus-5-5",
    apiKeyEnv: "ANTHROPIC_API_KEY",
    help: "Billed per use on a Claude Console account, separately from your Claude subscription.",
    link: "https://console.anthropic.com",
  },
  "custom-cli": { label: "Custom command-line AI", provider: "cli", command: "", args: [], help: "Any program that reads a prompt on stdin (or {prompt} in its args) and prints an answer." },
  "custom-api": { label: "Custom OpenAI-compatible API", provider: "openai", baseUrl: "", apiKeyEnv: "", model: "", help: "Any endpoint that speaks the OpenAI chat completions format." },
};

const SEED = [
  { boss: 1, name: "Claude Code", role: "Chief Architect", preset: "claude-code", color: "#f5b301" },
  { boss: 2, name: "Codex", role: "Lead Builder", preset: "codex", color: "#5bd1a8" },
  { name: "DeepSeek", role: "Builder", preset: "opencode", model: "auto:deepseek-v4.1-flash,deepseek!free", lead: 2, color: "#5b8cff" },
  { name: "GLM Coder", role: "Tester", preset: "opencode", model: "auto:glm,qwen!free", lead: 2, color: "#b388ff" },
  { name: "Gemini Flash", role: "Researcher", preset: "gemini", lead: 1, color: "#4fc3f7" },
  { name: "Groq", role: "Critic", preset: "groq", lead: 1, color: "#ff5fa2" },
  { name: "Gemini CLI", role: "Side helper", preset: "gemini-cli", lead: 2, color: "#7ee081" },
  { name: "Pollinations", role: "Backup", preset: "pollinations", backup: true, lead: 1, color: "#c0a676" },
  { name: "OpenCode", role: "Backup", preset: "opencode", model: "auto:big-pickle,nemotron,mimo,glm!free", backup: true, lead: 2, color: "#9aa4b2" },
];

function fromPreset(presetKey, extra = {}) {
  const p = PRESETS[presetKey] ?? PRESETS["custom-api"];
  return {
    id: id("ai"),
    num: 0,
    name: p.label,
    role: "Helper",
    preset: presetKey,
    provider: p.provider,
    command: p.command ?? "",
    args: [...(p.args ?? [])],
    baseUrl: p.baseUrl ?? "",
    apiKeyEnv: p.apiKeyEnv ?? "",
    model: p.model ?? "",
    effort: "medium",
    dailyLimit: p.dailyLimit ?? 0,
    boss: 0,
    lead: 1,
    backup: false,
    enabled: true,
    autopilot: false,
    color: "#c9b48a",
    ...extra,
  };
}

let agents = readJSON(FILE, null);
if (!agents) {
  agents = SEED.map((s, i) => fromPreset(s.preset, { ...s, num: i + 1 }));
  writeJSON(FILE, agents);
}
// One-time update of teams saved by older versions: OpenRouter AIs move to OpenCode's free
// models (no key, no shared 50-a-day pool) and Mistral leaves (its API now needs payment).
{
  const done = readJSON("migrations.json", {});
  if (!done.opencode) {
    const before = agents.length;
    agents = agents.filter((a) => a.boss || !(a.preset === "mistral" || /mistral/i.test(a.name)));
    for (const a of agents) {
      if (a.preset !== "openrouter") continue;
      const words = a.model.startsWith("auto:") ? a.model.slice(5).split("!")[0] : "";
      const op = PRESETS.opencode;
      Object.assign(a, { preset: "opencode", provider: "cli", command: op.command, args: [...op.args], baseUrl: "", apiKeyEnv: "", dailyLimit: 0, model: `auto:${words ? words + "," : ""}big-pickle,glm!free` });
      if (/^openrouter$/i.test(a.name)) a.name = "OpenCode";
    }
    writeJSON(FILE, agents);
    writeJSON("migrations.json", { ...done, opencode: new Date().toISOString(), removed: before - agents.length });
  }
}
// AIs saved by older versions get the newer settings' defaults.
// Newer Codex dropped --full-auto; the same thing is now "--sandbox workspace-write".
for (const a of agents) {
  const i = a.provider === "cli" ? (a.args ?? []).indexOf("--full-auto") : -1;
  if (i >= 0 && /codex/i.test(a.command)) a.args.splice(i, 1, "--sandbox", "workspace-write"), writeJSON(FILE, agents);
}
for (const a of agents) a.dailyLimit ??= PRESETS[a.preset]?.dailyLimit ?? 0;
const save = () => writeJSON(FILE, agents);

// ---- Runtime state ---------------------------------------------------------------
const runtime = new Map(); // id -> { busy, signin, lastError, model }
const rt = (agentId) => {
  if (!runtime.has(agentId)) runtime.set(agentId, { busy: 0, signin: "", lastError: "", model: "" });
  return runtime.get(agentId);
};

export const list = () => [...agents].sort((a, b) => a.num - b.num);
export const get = (agentId) => agents.find((a) => a.id === agentId);
export const byNum = (num) => agents.find((a) => a.num === Number(num));
export const boss = (n) => agents.find((a) => a.boss === n);

/** Mark an AI busy (with a short line saying what it's doing) or done. */
export function setBusy(agentId, on, activity = "") {
  const r = rt(agentId);
  r.busy += on ? 1 : -1;
  r.doing ??= [];
  if (on) r.doing.push(activity);
  else r.doing.splice(r.doing.lastIndexOf(activity) >= 0 ? r.doing.lastIndexOf(activity) : 0, 1);
  emit("agent.status", { agent: agentId, activity: r.doing.at(-1) ?? "" });
}

export function publicList() {
  return list().map((a) => {
    const s = status(a);
    return { ...a, status: s.state, statusReason: s.reason, activeModel: rt(a.id).model || "", activity: rt(a.id).doing?.at(-1) ?? "", help: PRESETS[a.preset]?.help ?? "", link: PRESETS[a.preset]?.link ?? "" };
  });
}

export function create(presetKey, extra = {}) {
  const num = Math.max(2, ...agents.map((a) => a.num)) + 1;
  const a = fromPreset(presetKey, { ...extra, num, boss: 0 });
  if (!extra.name) a.name = (PRESETS[presetKey]?.label ?? "New AI").split(" (")[0];
  agents.push(a);
  save();
  emit("agents.change");
  return a;
}

const EDITABLE = ["name", "role", "preset", "provider", "command", "args", "baseUrl", "apiKeyEnv", "model", "effort", "lead", "backup", "enabled", "autopilot", "color", "dailyLimit"];
export function update(agentId, patch) {
  const a = get(agentId);
  if (!a) throw new Error("no such AI");
  for (const k of EDITABLE) if (k in patch) a[k] = patch[k];
  if (typeof a.args === "string") a.args = a.args.split("\n").map((s) => s.trim()).filter(Boolean);
  Object.assign(rt(a.id), { signin: "", lastError: "", model: "", tierModel: "" });
  save();
  emit("agents.change");
  return a;
}

export function remove(agentId) {
  const a = get(agentId);
  if (!a) return;
  if (a.boss) throw new Error("Bosses can't be removed, but you can change which AI they are.");
  agents = agents.filter((x) => x.id !== agentId);
  save();
  emit("agents.change");
}

/** Save an API key into hive/.env (never sent back to the browser). */
export function saveKey(envName, value) {
  if (!/^[A-Z][A-Z0-9_]*$/.test(envName)) throw new Error("invalid key name");
  // Forgive common paste mistakes: spaces, line breaks, quotes, "Bearer ", or "NAME=" in front.
  const v = String(value)
    .replace(/[\r\n\s]/g, "")
    .replace(new RegExp(`^${envName}=`), "")
    .replace(/^bearer/i, "")
    .replace(/^["'`]+|["'`]+$/g, "");
  let lines = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, "utf8").split(/\r?\n/) : [];
  lines = lines.filter((l) => !l.startsWith(envName + "="));
  lines.push(`${envName}=${v}`);
  fs.writeFileSync(ENV_FILE, lines.filter(Boolean).join("\n") + "\n", { mode: 0o600 });
  process.env[envName] = v;
  for (const a of agents) if (a.apiKeyEnv === envName) Object.assign(rt(a.id), { signin: "", lastError: "", model: "" });
  emit("agents.change");
}

// ---- Status ----------------------------------------------------------------------
const cmdCache = new Map();
/**
 * File names a command can have. On Windows only runnable endings count: npm installs
 * "codex" (a shell script Windows can't start) next to "codex.cmd" (the one to use).
 */
export function commandNames(cmd, isWin = process.platform === "win32", pathext = process.env.PATHEXT) {
  if (!isWin) return [cmd];
  const exts = (pathext || ".COM;.EXE;.BAT;.CMD").toLowerCase().split(";").filter(Boolean);
  const has = exts.some((e) => cmd.toLowerCase().endsWith(e));
  return has ? [cmd] : exts.map((e) => cmd + e);
}

export function resolveCommand(cmd) {
  if (!cmd) return null;
  const hit = cmdCache.get(cmd);
  if (hit && Date.now() - hit.at < 30_000) return hit.path;
  const names = commandNames(cmd);
  const explicit = path.isAbsolute(cmd) || /[\\/]/.test(cmd);
  const dirs = explicit ? [""] : (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  if (!explicit) dirs.push(path.join(os.homedir(), ".local", "bin"), path.join(os.homedir(), ".claude", "local"));
  let found = null;
  outer: for (const d of dirs) {
    for (const n of names) {
      const f = explicit ? n : path.join(d, n);
      try {
        if (fs.statSync(f).isFile()) {
          found = f;
          break outer;
        }
      } catch {}
    }
  }
  cmdCache.set(cmd, { path: found, at: Date.now() });
  return found;
}

export function status(a) {
  const r = rt(a.id);
  if (r.busy > 0) return { state: "working" };
  if (!a.enabled) return { state: "off", reason: "Turned off" };
  if (r.signin) return { state: "signin", reason: r.signin };
  if (a.provider === "cli" && !resolveCommand(a.command)) {
    return { state: "signin", reason: `"${a.command}" isn't installed. ${PRESETS[a.preset]?.help ?? ""}` };
  }
  if (a.provider === "openai" && a.apiKeyEnv && !process.env[a.apiKeyEnv]) {
    return { state: "signin", reason: `Needs a free key in ${a.apiKeyEnv}. ${PRESETS[a.preset]?.help ?? ""}` };
  }
  if (a.provider === "claude" && !process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
    return { state: "signin", reason: "Needs ANTHROPIC_API_KEY (paid). Use the Claude Code preset to use your subscription instead." };
  }
  const used = usage.forDay(a.id).calls;
  if (a.dailyLimit > 0 && used >= a.dailyLimit) return { state: "limited", reason: `Used all ${a.dailyLimit} of today's requests. Resets tomorrow; backups cover for it.` };
  if (usage.recentlyLimited(a.id)) return { state: "limited", reason: "Hit its rate limit in the last hour; resting so backups cover for it." };
  return { state: "ready", reason: r.lastError ? `Last error: ${r.lastError}` : "" };
}

export const isUsable = (a) => ["ready", "working"].includes(status(a).state);

// ---- Calling an agent ------------------------------------------------------------
export class SignInError extends Error {}
export class RateLimitError extends Error {}

/** Send one prompt to an agent and get its text reply. */
export async function call(a, { system, prompt, cwd, signal }) {
  const r = rt(a.id);
  const started = Date.now();
  r.lastUsage = null;
  const track = (ok, text, limited = false) => {
    const real = r.lastUsage;
    usage.record(a.id, {
      ok,
      limited,
      tokensIn: real?.in ?? usage.estimateTokens((system ?? "") + prompt),
      tokensOut: real?.out ?? (ok ? usage.estimateTokens(text) : 0),
      estimated: !real,
      ms: Date.now() - started,
    });
  };
  try {
    let text;
    if (a.provider === "cli") text = await callCli(a, system ? `${system}\n\n${prompt}` : prompt, cwd, signal);
    else if (a.provider === "claude") text = await callClaude(a, system, prompt, signal);
    else text = await callChat(a, system, prompt, signal);
    r.lastError = "";
    track(true, text);
    return text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  } catch (err) {
    if (signal?.aborted) throw new Error("cancelled");
    if (!(err instanceof SignInError)) track(false, "", err instanceof RateLimitError);
    if (err instanceof RateLimitError && /openrouter\.ai/.test(a.baseUrl ?? ""))
      for (const b of agents) if (b.id !== a.id && b.apiKeyEnv === a.apiKeyEnv && /openrouter\.ai/.test(b.baseUrl ?? "")) usage.markLimited(b.id);
    if (err instanceof SignInError) r.signin = err.message;
    r.lastError = String(err.message || err).slice(0, 300);
    emit("agent.status", { agent: a.id });
    throw err;
  }
}

const AUTH_HINT = /not logged in|log ?in|sign ?in|unauthori[sz]ed|authenticat|api key|credential|expired/i;

/** For CLI AIs that take --model (OpenCode): resolve "auto:a,b!free" from the CLI's own model list. */
const cliModelCache = new Map();
async function cliModel(a, exe) {
  if (!a.model?.startsWith("auto:")) return a.model || "";
  const hit = cliModelCache.get(a.model + exe);
  if (hit && Date.now() - hit.at < 6 * 3600_000) return hit.model;
  const isWin = process.platform === "win32";
  const listing = await new Promise((resolve) =>
    execFile(exe, ["models"], { timeout: 60_000, windowsHide: true, shell: isWin && /\.(cmd|bat)$/i.test(exe), maxBuffer: 8 << 20 }, (err, stdout) => resolve(err ? "" : String(stdout))),
  );
  const [prefPart, flag] = a.model.slice(5).split("!");
  const chosen = pickModel(listing.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^[\w.-]+\/[\w.:/-]+$/.test(l)), prefPart, flag);
  if (!chosen) return ""; // let the CLI use its own default
  cliModelCache.set(a.model + exe, { model: chosen, at: Date.now() });
  return chosen;
}
/** First model matching the preferences in order; "free" keeps only free ones (…-free, …:free, big-pickle). */
export function pickModel(ids, prefPart = "", flag = "") {
  let list = ids;
  if (flag === "free") list = list.filter((m) => /[-:]free$/i.test(m) || /big-pickle/i.test(m));
  for (const p of prefPart.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)) {
    const m = list.find((id) => id.toLowerCase().includes(p));
    if (m) return m;
  }
  return list[0] ?? null;
}
const ANSI = /\x1b\[[0-9;?]*[ -\/]*[@-~]/g;

async function callCli(a, prompt, cwd, signal) {
  const exe = resolveCommand(a.command);
  if (!exe) throw new SignInError(`"${a.command}" isn't installed. ${PRESETS[a.preset]?.help ?? ""}`);
  const usesModel = a.args.some((x) => x.includes("{model}"));
  const model = usesModel ? await cliModel(a, exe) : "";
  if (usesModel) rt(a.id).model = model || "default";
  const outFile = path.join(os.tmpdir(), `hive-${a.id}-${Date.now()}.txt`);
  const promptInArgs = a.args.some((x) => x.includes("{prompt}"));
  const isWin = process.platform === "win32";
  const flatPrompt = isWin ? prompt.replace(/\s*\n\s*/g, " ").replace(/"/g, "'") : prompt;
  let argList = [...a.args];
  if (usesModel && !model) {
    // No model resolved: drop "--model {model}" and let the CLI choose its default.
    const i = argList.findIndex((x) => x.includes("{model}"));
    argList.splice(i > 0 && /^-/.test(argList[i - 1]) ? i - 1 : i, i > 0 && /^-/.test(argList[i - 1]) ? 2 : 1);
  }
  const args = argList.map((x) =>
    x.replaceAll("{model}", model).replaceAll("{outFile}", outFile).replaceAll("{vault}", VAULT_DIR).replaceAll("{project}", cwd).replaceAll("{prompt}", flatPrompt),
  );
  const needsShell = isWin && /\.(cmd|bat)$/i.test(exe);
  return new Promise((resolve, reject) => {
    const opts = { cwd, env: { ...process.env, ...(PRESETS[a.preset]?.env ?? {}) }, windowsHide: true };
    const child = needsShell
      ? spawn(`"${exe}" ${args.map((x) => (/[\s"&|<>^]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x)).join(" ")}`, { ...opts, shell: true })
      : spawn(exe, args, opts);
    let out = "";
    let err = "";
    const cap = (s, d) => (s + d).slice(-400_000);
    child.stdout.on("data", (d) => (out = cap(out, d)));
    child.stderr.on("data", (d) => (err = cap(err, d)));
    child.stdin.on("error", () => {});
    child.stdin.end(promptInArgs ? "" : prompt);
    const kill = () => {
      if (isWin) execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], () => {});
      else child.kill("SIGTERM");
    };
    const timer = setTimeout(() => {
      kill();
      reject(new Error(`${a.name} took longer than 20 minutes and was stopped`));
    }, 20 * 60_000);
    signal?.addEventListener("abort", kill, { once: true });
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      let text = out;
      try {
        if (fs.existsSync(outFile)) {
          text = fs.readFileSync(outFile, "utf8") || out;
          fs.rmSync(outFile, { force: true });
        }
      } catch {}
      text = text.replace(ANSI, "");
      if (code === 0 && text.trim()) return resolve(text);
      const detail = (err.trim() || out.trim()).split("\n").slice(-6).join("\n").slice(-600);
      if (AUTH_HINT.test(detail)) return reject(new SignInError(`${a.name} needs you to sign in: ${PRESETS[a.preset]?.help ?? detail}`));
      reject(new Error(`${a.name} exited with code ${code}: ${detail || "no output"}`));
    });
  });
}

const modelCache = new Map();
async function resolveModel(a, headers, signal) {
  if (!a.model.startsWith("auto:")) return a.model;
  const key = `${a.baseUrl}|${a.model}`;
  const hit = modelCache.get(key);
  if (hit && Date.now() - hit.at < 6 * 3600_000) return hit.model;
  const [prefPart, flag] = a.model.slice(5).split("!");
  const prefs = prefPart.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const res = await fetch(a.baseUrl.replace(/\/+$/, "") + "/models", { headers, signal });
  if (res.status === 401 || res.status === 403) throw new SignInError(`${a.name}: the key in ${a.apiKeyEnv} was rejected.`);
  if (!res.ok) throw new Error(`${a.name}: couldn't list models (HTTP ${res.status})`);
  let models = ((await res.json()).data ?? []).filter((m) => m?.id);
  if (flag === "free") models = models.filter((m) => m.id.endsWith(":free"));
  models.sort((x, y) => (y.created ?? 0) - (x.created ?? 0));
  let chosen = null;
  for (const p of prefs) {
    chosen = models.find((m) => m.id.toLowerCase().includes(p));
    if (chosen) break;
  }
  chosen ??= models[0];
  if (!chosen) throw new Error(`${a.name}: no ${flag === "free" ? "free " : ""}models available right now`);
  modelCache.set(key, { model: chosen.id, at: Date.now() });
  return chosen.id;
}

const TIER_HINT = /tier|subscription|plan|not available|not allowed|no access|does not have access|not found|no endpoints|invalid model|unknown model/i;
const BAD_KEY_HINT = /api[ _-]?key|unauthori[sz]ed|invalid.*(key|token)|authenticat/i;

/** The readable part of a provider's error body (its "message"), not the whole JSON. */
export function shortError(body) {
  const t = String(body ?? "").trim();
  try {
    const j = JSON.parse(t);
    const first = Array.isArray(j) ? j[0] : j;
    const m = first?.error?.message ?? first?.message ?? first?.error ?? first?.detail;
    if (typeof m === "string" && m) return m.slice(0, 200);
  } catch {}
  return t.replace(/\s+/g, " ").slice(0, 200);
}
const sleep = (ms, signal) =>
  new Promise((res, rej) => {
    const t = setTimeout(res, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), rej(new Error("cancelled"))), { once: true });
  });
export const RETRY_DELAYS = [3000, 8000]; // busy servers (502/503/529) get two more tries

async function callChat(a, system, prompt, signal) {
  const headers = { "Content-Type": "application/json" };
  if (a.apiKeyEnv) {
    const k = process.env[a.apiKeyEnv];
    if (!k) throw new SignInError(`Needs a free key in ${a.apiKeyEnv}. ${PRESETS[a.preset]?.help ?? ""}`);
    headers.Authorization = `Bearer ${k}`;
  }
  const s = AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(5 * 60_000)]);
  const r = rt(a.id);
  const first = await resolveModel(a, headers, s);
  // Models this account's plan doesn't include are skipped, stepping down the fallback list.
  const candidates = [...new Set([r.tierModel || first, first, ...(PRESETS[a.preset]?.fallbackModels ?? [])])];
  const messages = [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: prompt }];
  let res, model, notOnPlan = [];
  for (model of candidates) {
    r.model = model;
    for (let attempt = 0; ; attempt++) {
      res = await fetch(a.baseUrl.replace(/\/+$/, "") + "/chat/completions", {
        method: "POST",
        headers,
        body: JSON.stringify({ model, messages }),
        signal: s,
      });
      if (![502, 503, 529].includes(res.status) || attempt >= RETRY_DELAYS.length) break;
      await res.body?.cancel().catch(() => {});
      await sleep(RETRY_DELAYS[attempt], s);
    }
    if (![400, 403, 404].includes(res.status)) break;
    const why = shortError(await res.text().catch(() => ""));
    if (TIER_HINT.test(why) && !BAD_KEY_HINT.test(why)) {
      notOnPlan.push(model);
      continue;
    }
    if (res.status === 403) throw new SignInError(`${a.name}: the key in ${a.apiKeyEnv || "(none)"} was rejected (HTTP 403${why ? `: ${why}` : ""}). New keys can take a few minutes to start working; otherwise paste a fresh key in Settings.`);
    throw new Error(`${a.name} answered HTTP ${res.status}: ${why}`);
  }
  if (notOnPlan.length === candidates.length) throw new Error(`${a.name}: none of these models are on your plan: ${notOnPlan.join(", ")}. Pick another model in its Settings.`);
  if (res.ok && model !== first) r.tierModel = model;
  if (res.status === 401) {
    const why = shortError(await res.text().catch(() => ""));
    throw new SignInError(`${a.name}: the key in ${a.apiKeyEnv || "(none)"} was rejected (HTTP 401${why ? `: ${why}` : ""}). New keys can take a few minutes to start working; otherwise paste a fresh key in Settings.`);
  }
  if (res.status === 402) {
    const why = shortError(await res.text().catch(() => ""));
    throw new SignInError(`${a.name}: your account needs a plan switched on before the key works (HTTP 402${why ? `: ${why}` : ""}). ${PRESETS[a.preset]?.planHelp ?? "Turn on the provider's free plan in its console."}`);
  }
  if (res.status === 429) throw new RateLimitError(`${a.name} hit its free-tier rate limit${/openrouter\.ai/.test(a.baseUrl) ? " (OpenRouter's free requests are one daily pool shared by every AI using your OpenRouter key)" : ""}`);
  if ([502, 503, 529].includes(res.status)) throw new Error(`${a.name} is overloaded right now (${shortError(await res.text().catch(() => ""))}). It'll be tried again next time.`);
  if (!res.ok) throw new Error(`${a.name} answered HTTP ${res.status}: ${shortError(await res.text().catch(() => ""))}`);
  const j = await res.json();
  if (j.usage) rt(a.id).lastUsage = { in: j.usage.prompt_tokens ?? 0, out: j.usage.completion_tokens ?? 0 };
  const text = j.choices?.[0]?.message?.content;
  if (!text) throw new Error(`${a.name} returned an empty reply`);
  return text;
}

const FALLBACK_MODELS = new Set(["claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"]);
let anthropic;
async function callClaude(a, system, prompt, signal) {
  anthropic ??= new Anthropic();
  const params = {
    model: a.model || "claude-opus-5-5",
    max_tokens: 64000,
    output_config: { effort: a.effort || "medium" },
    ...(system ? { system } : {}),
    messages: [{ role: "user", content: prompt }],
  };
  try {
    const stream = FALLBACK_MODELS.has(params.model)
      ? anthropic.beta.messages.stream({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }, { signal })
      : anthropic.messages.stream(params, { signal });
    const msg = await stream.finalMessage();
    rt(a.id).lastUsage = { in: (msg.usage?.input_tokens ?? 0) + (msg.usage?.cache_read_input_tokens ?? 0) + (msg.usage?.cache_creation_input_tokens ?? 0), out: msg.usage?.output_tokens ?? 0 };
    if (msg.stop_reason === "refusal") throw new Error(`${a.name} declined: ${msg.stop_details?.explanation ?? "safety policy"}`);
    return msg.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new SignInError("The Claude API key was rejected.");
    if (err instanceof Anthropic.RateLimitError) throw new RateLimitError("Claude API rate limit hit");
    throw err;
  }
}

export const DATA = DATA_DIR;
