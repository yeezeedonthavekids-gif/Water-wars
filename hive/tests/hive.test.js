// End-to-end test: fake Claude API (SSE) + fake MCP plugin + the real Hive modules.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hive-test-"));
process.env.HIVE_DATA = tmp;
process.env.ANTHROPIC_API_KEY = "test-key";

// Scripted model: turn 1 writes a note + calls the plugin, turn 2 answers.
const requests = [];
const script = [
  [
    { type: "text", text: "Saving that." },
    { type: "tool_use", id: "tu_1", name: "brain_write", input: { path: "Topics/Bees", content: "# Bees\nSee [[Welcome to the Hive]]" } },
    { type: "tool_use", id: "tu_2", name: "mcp_blender__make_cube", input: { size: 2 } },
    { type: "tool_use", id: "tu_3", name: "mini_note", input: { text: "learned about bees", tag: "result" } },
  ],
  [{ type: "text", text: "Done: wrote Topics/Bees." }],
];
function sse(res, blocks) {
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  send("message_start", { message: { id: "msg_1", type: "message", role: "assistant", content: [], model: "claude-opus-5-5", stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
  blocks.forEach((b, index) => {
    if (b.type === "text") {
      send("content_block_start", { index, content_block: { type: "text", text: "" } });
      send("content_block_delta", { index, delta: { type: "text_delta", text: b.text } });
    } else {
      send("content_block_start", { index, content_block: { type: "tool_use", id: b.id, name: b.name, input: {} } });
      send("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(b.input) } });
    }
    send("content_block_stop", { index });
  });
  const tool = blocks.some((b) => b.type === "tool_use");
  send("message_delta", { delta: { stop_reason: tool ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } });
  send("message_stop", {});
  res.end();
}
const fake = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    requests.push({ url: req.url, body: JSON.parse(body) });
    sse(res, script[requests.length - 1] ?? [{ type: "text", text: "extra" }]);
  });
});

let brain, mini, plugins, bosses;
before(async () => {
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${fake.address().port}`;
  brain = await import("../lib/brain.js");
  mini = await import("../lib/mini.js");
  plugins = await import("../lib/plugins.js");
  bosses = await import("../lib/bosses.js");
});
after(() => {
  fake.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("Main Brain seeds, links, searches and blocks path escapes", () => {
  const notes = brain.listNotes().map((n) => n.path);
  assert.ok(notes.includes("Welcome to the Hive.md"));
  assert.ok(brain.graph().edges.length >= 2);
  assert.equal(brain.search("shared")[0] !== undefined, true);
  assert.throws(() => brain.writeNote("../evil", "x"), /escapes/);
  assert.throws(() => brain.readNote("/etc/passwd/../../../../etc/passwd"));
});

test("Mini Brain keeps a capped rolling feed and promotes to Main Brain", () => {
  for (let i = 0; i < mini.MAX_ENTRIES + 5; i++) mini.remember(`thought ${i}`);
  assert.equal(mini.getMini().entries.length, mini.MAX_ENTRIES);
  const e = mini.remember("keep me");
  mini.promote(e.id, "Kept");
  assert.match(brain.readNote("Kept").content, /keep me/);
  mini.clearMini();
});

test("boss runs a full tool loop: brain write, MCP plugin, mini note", async () => {
  await plugins.addPlugin({ name: "blender", type: "mcp", command: process.execPath, args: [path.join(here, "fake-mcp.js")] });
  const p = plugins.listPlugins()[0];
  assert.equal(p.error, "");
  assert.deepEqual(p.tools, ["make_cube"]);

  const reply = await bosses.ask("alpha", "Learn about bees");
  assert.equal(reply, "Done: wrote Topics/Bees.");
  assert.match(brain.readNote("Topics/Bees").content, /# Bees/);
  assert.equal(mini.getMini().entries.at(-1).text, "learned about bees");

  assert.equal(requests.length, 2);
  const first = requests[0].body;
  assert.equal(first.model, "claude-opus-5-5");
  assert.equal(first.fallbacks, "default");
  assert.ok(first.tools.some((t) => t.name === "mcp_blender__make_cube"));
  assert.ok(first.tools.some((t) => t.name === "ask_boss"));
  assert.match(first.messages[0].content[0].text, /<mini_brain>/);
  // Second request carries all three tool results in ONE user message.
  const last = requests[1].body.messages.at(-1);
  assert.equal(last.role, "user");
  assert.equal(last.content.length, 3);
  const cube = last.content.find((c) => c.tool_use_id === "tu_2");
  assert.equal(cube.content[0].text, "cube of size 2 created");
  assert.equal(bosses.getHistory("alpha").length, 4);
  await plugins.removePlugin(p.id);
});
