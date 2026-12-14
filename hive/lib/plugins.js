// PLUGINS: give the hive new abilities.
// Any MCP server (Blender, filesystem, fetch, GitHub, browsers…) over stdio or HTTP.
// Every AI in the hive can call plugin tools through its hive block.
// (Other AIs are not plugins any more: add them to the hive as members.)
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { readJSON, writeJSON, id } from "./store.js";
import { emit } from "./events.js";

const FILE = "plugins.json";
let plugins = readJSON(FILE, []);
const save = () => writeJSON(FILE, plugins);
const live = new Map(); // plugin id -> { client, tools, error }

export const PRESETS = [
  {
    name: "blender",
    type: "mcp",
    transport: "stdio",
    command: "uvx",
    args: ["blender-mcp"],
    notes: "Install the BlenderMCP add-on in Blender, click 'Connect to Claude' in its sidebar, and have uv installed.",
  },
  {
    name: "files",
    type: "mcp",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
    notes: "Lets bosses read/write files in a folder you choose (change the last arg).",
  },
  {
    name: "fetch",
    type: "mcp",
    transport: "stdio",
    command: "uvx",
    args: ["mcp-server-fetch"],
    notes: "Lets bosses fetch web pages to learn from links in the inbox.",
  },
];

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 20) || "plugin";

export function listPlugins() {
  return plugins.map((p) => {
    const l = live.get(p.id);
    return { ...p, connected: !!l?.client, toolCount: l?.tools?.length ?? 0, tools: l?.tools?.map((t) => t.name) ?? [], error: l?.error ?? "" };
  });
}

export async function addPlugin(cfg) {
  const p = {
    id: id("pl"),
    name: slug(cfg.name),
    type: "mcp",
    enabled: cfg.enabled !== false,
    transport: cfg.transport === "http" ? "http" : "stdio",
    command: cfg.command || "",
    args: Array.isArray(cfg.args) ? cfg.args.map(String) : String(cfg.args || "").split(" ").filter(Boolean),
    url: cfg.url || "",
    env: cfg.env && typeof cfg.env === "object" ? cfg.env : {},
    baseUrl: cfg.baseUrl || "",
    model: cfg.model || "",
    apiKeyEnv: cfg.apiKeyEnv || "",
    notes: cfg.notes || "",
  };
  if (plugins.some((x) => x.name === p.name)) p.name = `${p.name}_${plugins.length}`;
  plugins.push(p);
  save();
  if (p.enabled) await connect(p);
  emit("plugins.change");
  return p;
}

export async function removePlugin(pluginId) {
  await disconnect(pluginId);
  plugins = plugins.filter((p) => p.id !== pluginId);
  save();
  emit("plugins.change");
}

export async function setEnabled(pluginId, enabled) {
  const p = plugins.find((x) => x.id === pluginId);
  if (!p) throw new Error("no such plugin");
  p.enabled = !!enabled;
  save();
  if (enabled) await connect(p);
  else await disconnect(pluginId);
  emit("plugins.change");
}

async function disconnect(pluginId) {
  const l = live.get(pluginId);
  live.delete(pluginId);
  try {
    await l?.client?.close();
  } catch {}
}

export async function connect(p) {
  await disconnect(p.id);
  if (p.type !== "mcp") {
    live.set(p.id, { client: null, tools: [], error: "" });
    return;
  }
  try {
    const transport =
      p.transport === "http"
        ? new StreamableHTTPClientTransport(new URL(p.url))
        : new StdioClientTransport({ command: p.command, args: p.args, env: { ...process.env, ...p.env }, stderr: "ignore" });
    const client = new Client({ name: "hive", version: "1.0.0" });
    await withTimeout(client.connect(transport), 30_000, "connect timed out");
    const { tools } = await withTimeout(client.listTools(), 15_000, "listing tools timed out");
    live.set(p.id, { client, tools, error: "" });
    emit("plugin.connected", { name: p.name, tools: tools.length });
  } catch (err) {
    live.set(p.id, { client: null, tools: [], error: String(err.message || err) });
    emit("plugin.error", { name: p.name, error: String(err.message || err) });
  }
}

export async function connectAll() {
  await Promise.all(plugins.filter((p) => p.enabled).map(connect));
  emit("plugins.change");
}

function withTimeout(promise, ms, msg) {
  return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
}

// ---- Tools exposed to the bosses -------------------------------------------------

const toolName = (plugin, tool) => `mcp_${plugin}__${tool}`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);

/** Claude tool definitions for every connected MCP tool the boss is allowed to use. */
export function pluginTools(allowed) {
  const out = [];
  for (const p of plugins) {
    if (!p.enabled || p.type !== "mcp" || (allowed && !allowed.includes(p.name))) continue;
    for (const t of live.get(p.id)?.tools ?? []) {
      out.push({
        name: toolName(p.name, t.name),
        description: `[plugin ${p.name}] ${t.description || t.name}`.slice(0, 1024),
        input_schema: t.inputSchema?.type === "object" ? t.inputSchema : { type: "object", properties: {} },
      });
    }
  }
  return out;
}

export async function callPluginTool(name, input) {
  for (const p of plugins) {
    const l = live.get(p.id);
    const t = l?.tools?.find((x) => toolName(p.name, x.name) === name);
    if (!t) continue;
    const res = await l.client.callTool({ name: t.name, arguments: input || {} });
    const content = (res.content || []).map((c) => {
      if (c.type === "text") return { type: "text", text: c.text };
      if (c.type === "image") return { type: "image", source: { type: "base64", media_type: c.mimeType, data: c.data } };
      return { type: "text", text: JSON.stringify(c).slice(0, 20_000) };
    });
    return { content: content.length ? content : [{ type: "text", text: "(no output)" }], isError: !!res.isError };
  }
  throw new Error(`unknown plugin tool ${name}`);
}
