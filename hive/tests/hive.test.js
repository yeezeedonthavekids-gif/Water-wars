// End-to-end tests with fake CLI agents (Claude Code / Codex stand-ins), a fake
// OpenAI-compatible API, and a fake MCP plugin. No real AI or network is used.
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
process.env.HIVE_ENV_FILE = path.join(tmp, ".env");
process.env.FAKE_KEY = "k";

let busyHits = 0;
const api = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    res.setHeader("Content-Type", "application/json");
    if (req.url.endsWith("/models")) {
      return res.end(JSON.stringify({ data: [{ id: "x/deepseek-old:free", created: 1 }, { id: "x/deepseek-v4.1-flash:free", created: 5 }, { id: "x/deepseek-v4.1-flash", created: 9 }] }));
    }
    const { model, messages } = JSON.parse(body);
    if (model === "bad") return (res.statusCode = 500), res.end("{}");
    if (model === "busy" && !(busyHits = (busyHits || 0) + 1, busyHits > 1)) return (res.statusCode = 503), res.end('[{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}]');
    if (model === "limited") return (res.statusCode = 429), res.end("{}");
    if (model === "big-paid") return (res.statusCode = 403), res.end('{"message":"This model is not available in your subscription tier","type":"tier_not_allowed"}');
    if (model === "noplan") return (res.statusCode = 402), res.end('{"message":"You need a subscription to access this API.","type":"billing_no_api_budget_configured"}');
    if (model === "badkey") return (res.statusCode = 401), res.end('{"message":"Unauthorized"}');
    if (messages.at(-1).content.includes("reusable SKILL")) {
      return res.end(JSON.stringify({ choices: [{ message: { content: '{"name": "Always add checkpoints", "applies_to": "builder", "when": "making obby stages", "rules": ["Put a checkpoint at the start of every stage"]}' } }] }));
    }
    res.end(JSON.stringify({ choices: [{ message: { content: `<think>hidden</think>looks good (${model})` } }], usage: { prompt_tokens: 11, completion_tokens: 7 } }));
  });
});

let A, P, hive, brain, mini, plugins, base;
const cli = (role) => ({ provider: "cli", command: process.execPath, args: [path.join(here, "fake-cli.js"), role] });

before(async () => {
  await new Promise((r) => api.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${api.address().port}/v1`;
  A = await import("../lib/agents.js");
  P = await import("../lib/projects.js");
  hive = await import("../lib/hive.js");
  brain = await import("../lib/brain.js");
  mini = await import("../lib/mini.js");
  plugins = await import("../lib/plugins.js");
  // Replace the seeded team with test doubles.
  for (const a of A.list()) if (!a.boss) A.remove(a.id);
  A.update(A.boss(1).id, cli("boss1"));
  A.update(A.boss(2).id, cli("boss2"));
  const openai = (model, extra = {}) => ({ provider: "openai", baseUrl: base, apiKeyEnv: "FAKE_KEY", model, ...extra });
  A.create("custom-api", { name: "Reviewer", role: "Reviewer", ...openai("good") }); // @3
  A.create("custom-api", { name: "Flaky", role: "Tester", ...openai("bad") }); // @4
  A.create("custom-cli", { name: "Spare", role: "Backup", backup: true, ...cli("backup") }); // @5
  A.create("custom-api", { name: "Auto", ...openai("auto:deepseek-v4.1-flash,deepseek!free") }); // @6
});
after(() => {
  api.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("seeded team: Claude Code is Boss 1, Codex is Boss 2", () => {
  assert.equal(A.boss(1).name, "Claude Code");
  assert.equal(A.boss(2).name, "Codex");
  assert.deepEqual(A.list().map((a) => a.num), [1, 2, 3, 4, 5, 6]);
});

test("an empty JSON block some models add is hidden", () => {
  assert.equal(hive.parseBlocks("yes\n```json\n{}\n```").clean, "yes");
});

test("hive blocks parse, including trailing commas", () => {
  const { clean, actions, errors } = hive.parseBlocks('Hi\n```hive\n{"mini": ["a",], "focus": "x",}\n```');
  assert.equal(clean, "Hi");
  assert.deepEqual(actions, { mini: ["a"], focus: "x" });
  assert.equal(errors.length, 0);
});

test("auto model picks the newest matching FREE model and strips <think>", async () => {
  const auto = A.byNum(6);
  const text = await A.call(auto, { prompt: "hi", cwd: tmp });
  assert.equal(text, "looks good (x/deepseek-v4.1-flash:free)");
});

test("status shows sign-in needed for missing keys and missing programs", () => {
  const a = A.create("groq", { name: "NoKey" });
  delete process.env.GROQ_API_KEY;
  assert.equal(A.status(a).state, "signin");
  const b = A.create("custom-cli", { name: "Missing", command: "definitely-not-installed-xyz" });
  assert.equal(A.status(b).state, "signin");
  A.remove(a.id);
  A.remove(b.id);
});

test("chat: plain message goes to Boss 1, which can post to the Mini Brain", async () => {
  const pid = P.currentId();
  await hive.chat(pid, "hi hive");
  const last = P.chat(pid).at(-1);
  assert.equal(last.from, 1);
  assert.equal(last.text, "hello from boss1");
  assert.equal(mini.getMini().entries.at(-1).text, "boss1 says hi");
  await hive.chat(pid, "@3 what do you think?");
  assert.match(P.chat(pid).at(-1).text, /looks good/);
  assert.equal(P.chat(pid).at(-1).from, 3);
});

test("Discuss + build: plan, critique, roadmap, delegation, backup takeover", async () => {
  const pid = P.currentId();
  await hive.discussAndBuild(pid, "Make an obby");
  const p = P.get(pid);
  assert.deepEqual(p.roadmap.tasks.map((t) => [t.title, t.status]), [["Make the map", "done"], ["Add a finish line", "done"]]);
  assert.equal(p.roadmap.state, "done");
  assert.equal(p.roadmap.tasks[0].result, "Task finished with 3 replies.");
  const log = P.chat(pid);
  assert.ok(log.some((e) => e.from === 2 && e.text === "Add checkpoints."));
  assert.ok(log.some((e) => e.kind === "delegate" && e.from === 1 && e.to === 2));
  assert.ok(log.some((e) => e.kind === "system" && /@5 Spare is taking over/.test(e.text)));
  assert.ok(log.some((e) => e.from === 5 && e.text === "backup did it"));
  assert.ok(fs.existsSync(path.join(p.dir, "built.txt")), "Codex stand-in edited the project folder");
  assert.match(brain.readNote("Projects/Obby").content, /progress/);
  // Boss 1 gave every teammate one job, and each AI sees its own job.
  assert.deepEqual(p.jobs, { 2: "Build every stage", 3: "Keep the vault notes up to date", 4: "Playtest each stage" });
  assert.match(hive.buildPrompt(A.byNum(4), p, "x", {}), /YOUR JOB ON THIS PROJECT: Playtest each stage/);
  // Finished tasks were logged in the vault automatically, and the archivist (@3) distilled them.
  assert.match(brain.readNote(`Projects/${p.name} log`).content, /Task 1: Make the map/);
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(P.chat(pid).some((e) => e.from === 3 && e.text.startsWith("🧠")));
});

test("private chat with one AI stays out of the team chat", async () => {
  const pid = P.currentId();
  const b2 = A.boss(2);
  const before = P.chat(pid).length;
  await hive.dm(pid, b2.id, "how is it going?");
  const thread = P.chat(pid, `dm-${b2.id}`);
  assert.deepEqual(thread.map((e) => [e.from, e.text]), [["you", "how is it going?"], [2, "built it"]]);
  assert.equal(P.chat(pid).length, before);
  assert.match(hive.buildPrompt(b2, P.get(pid), "x", { thread: `dm-${b2.id}` }), /YOUR PRIVATE CHAT WITH THE USER[\s\S]*how is it going\?/);
});

test("team chat 'to' picks who answers; 'all' reaches everyone who is on", () => {
  assert.deepEqual(hive.recipients("hi", undefined).map((a) => a.num), [1]);
  assert.deepEqual(hive.recipients("hi", [3, 2]).map((a) => a.num).sort(), [2, 3]);
  assert.deepEqual(hive.recipients("hi @4", [3]).map((a) => a.num).sort(), [3, 4]);
  assert.ok(hive.recipients("hi", "all").length >= 5);
  assert.match(hive.buildPrompt(A.byNum(3), P.current(), "x", { audience: "@3 Reviewer" }), /The user sent this to: @3 Reviewer/);
});

test("each AI shows a short line saying what it's working on", () => {
  assert.equal(hive.describeActivity("Playtest stage 2\nmore details"), "Playtest stage 2");
  assert.equal(hive.describeActivity("x", { activity: "giving every AI a job" }), "giving every AI a job");
  assert.match(hive.describeActivity("Is the map fun?", { thread: "pair-1-3", agent: A.boss(1) }), /^private chat with Reviewer: Is the map fun\?/);
  const id = A.byNum(3).id;
  A.setBusy(id, true, "critiquing the game");
  assert.equal(A.publicList().find((a) => a.id === id).activity, "critiquing the game");
  assert.equal(A.publicList().find((a) => a.id === id).status, "working");
  A.setBusy(id, false, "critiquing the game");
  assert.equal(A.publicList().find((a) => a.id === id).activity, "");
});

test("bosses are told to stay positive, and everyone to be kind", () => {
  assert.match(hive.buildPrompt(A.boss(1), P.current(), "x", {}), /keep EVERY message positive/);
  assert.match(hive.buildPrompt(A.byNum(3), P.current(), "x", {}), /TEAM SPIRIT/);
  assert.doesNotMatch(hive.buildPrompt(A.byNum(3), P.current(), "x", {}), /keep EVERY message positive/);
});

test("AIs chat privately with each other; the user can read and comment", async () => {
  const pid = P.currentId();
  await hive.chat(pid, "ASK TEST: is the map fun?");
  assert.equal(P.chat(pid).at(-1).text, "Thanks @3, great point!");
  const pair = P.chat(pid, "pair-1-3");
  assert.deepEqual(pair.map((e) => [e.from, e.text]), [[1, "Is the map fun?"], [3, "looks good (good)"]]);
  assert.deepEqual(P.pairThreads(pid).map((t) => [t.thread, t.a, t.b, t.count]), [["pair-1-3", 1, 3, 2]]);
  await hive.comment(pid, "pair-1-3", "Also ask about difficulty");
  const after = P.chat(pid, "pair-1-3");
  assert.deepEqual(after.at(-2), { ...after.at(-2), from: "you", kind: "comment" });
  assert.equal(after.at(-1).from, 1);
  assert.match(hive.buildPrompt(A.boss(1), P.get(pid), "x", { thread: "pair-1-3" }), /PRIVATE CHAT WITH @3 Reviewer[\s\S]*you \(comment\): Also ask about difficulty/);
});

test("huddle: the picked AIs talk to each other in turns, then Boss 1 sums it up", async () => {
  const pid = P.currentId();
  assert.throws(() => hive.huddle(pid, { topic: "x", with: [99] }), /at least two/);
  await hive.huddle(pid, { topic: "How hard should stage 3 be?", with: [3], rounds: 2 });
  const log = P.chat(pid, "huddle");
  assert.deepEqual(log.map((e) => e.from), ["you", 1, 3, 1, 3, 1]);
  assert.equal(log[2].text, "looks good (good)");
  assert.match(P.chat(pid).at(-1).text, /^🗣 Huddle recap \(How hard should stage 3 be\?\)/);
  assert.match(hive.buildPrompt(A.byNum(3), P.get(pid), "x", { thread: "huddle" }), /THE HUDDLE[\s\S]*How hard should stage 3 be/);
});

test("pasted keys are cleaned up (quotes, Bearer, NAME=, spaces)", () => {
  for (const raw of [' "abc123" ', "Bearer abc123", "TEST_PASTE_KEY=abc123", "abc\n123"]) {
    A.saveKey("TEST_PASTE_KEY", raw);
    assert.equal(process.env.TEST_PASTE_KEY, "abc123", raw);
  }
  assert.match(fs.readFileSync(process.env.HIVE_ENV_FILE, "utf8"), /^TEST_PASTE_KEY=abc123$/m);
});

test("a model that isn't on the free plan steps down to one that is", async () => {
  const { PRESETS } = A;
  PRESETS.tiertest = { label: "Tier test", provider: "openai", fallbackModels: ["small-free"] };
  const t = A.create("tiertest", { name: "Tiered", baseUrl: base, apiKeyEnv: "FAKE_KEY", model: "big-paid" });
  assert.equal(await A.call(t, { prompt: "hi" }), "looks good (small-free)");
  assert.equal(A.publicList().find((x) => x.id === t.id).activeModel, "small-free");
  assert.equal(await A.call(t, { prompt: "again" }), "looks good (small-free)", "remembers the model that works");
  A.update(t.id, { model: "noplan" });
  await assert.rejects(A.call(t, { prompt: "hi" }), /needs a plan switched on/);
  assert.equal(A.status(A.get(t.id)).state, "signin", "shown as needing setup, so backups cover");
  A.update(t.id, { model: "badkey" });
  await assert.rejects(A.call(t, { prompt: "hi" }), /key in FAKE_KEY was rejected \(HTTP 401/);
  A.remove(t.id);
  delete PRESETS.tiertest;
});

test("Windows: npm's codex.cmd is used, never the bare 'codex' shell script", () => {
  assert.deepEqual(A.commandNames("codex", true, ".COM;.EXE;.BAT;.CMD"), ["codex.com", "codex.exe", "codex.bat", "codex.cmd"]);
  assert.deepEqual(A.commandNames("claude.exe", true, ".COM;.EXE;.BAT;.CMD"), ["claude.exe"]);
  assert.deepEqual(A.commandNames("codex", false), ["codex"]);
});

test("OpenCode: picks a free model from `opencode models` and passes it with --model", async () => {
  const bin = path.join(tmp, "opencode");
  fs.writeFileSync(bin, `#!/bin/sh
if [ "$1" = "models" ]; then printf 'opencode/big-pickle\\nopencode/glm-5.3-flash-free\\nopencode/deepseek-v4.1-flash-free\\nanthropic/claude-paid\\n'; exit 0; fi
line=$(cat | tail -n 1)
printf '\\033[1mmodel=%s said: %s\\033[0m\\n' "$3" "$line"
`);
  fs.chmodSync(bin, 0o755);
  assert.equal(A.pickModel(["a/x", "opencode/glm-free", "opencode/deepseek-free"], "deepseek,glm", "free"), "opencode/deepseek-free");
  assert.equal(A.pickModel(["a/deepseek-paid", "opencode/big-pickle"], "deepseek", "free"), "opencode/big-pickle");
  const oc = A.create("opencode", { name: "OC", command: bin, model: "auto:deepseek,glm!free" });
  assert.deepEqual(oc.args, ["run", "--model", "{model}"]);
  const out = await A.call(oc, { prompt: "hello there" });
  assert.equal(out.trim(), "model=opencode/deepseek-v4.1-flash-free said: hello there");
  A.remove(oc.id);
});

test("old teams move from OpenRouter to OpenCode and Mistral leaves (once)", async () => {
  const { execFileSync } = await import("node:child_process");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hive-mig-"));
  const old = [
    { id: "b1", num: 1, boss: 1, name: "Claude Code", preset: "claude-code", provider: "cli", command: "claude", args: [] },
    { id: "d", num: 3, name: "DeepSeek", preset: "openrouter", provider: "openai", baseUrl: "https://openrouter.ai/api/v1", apiKeyEnv: "OPENROUTER_API_KEY", model: "auto:deepseek!free", dailyLimit: 50 },
    { id: "m", num: 5, name: "Mistral", preset: "openrouter", provider: "openai", model: "auto:mistral!free" },
    { id: "m2", num: 6, name: "Old Mistral", preset: "mistral", provider: "openai", model: "mistral-medium-latest" },
    { id: "c", num: 2, boss: 2, name: "Codex", preset: "codex", provider: "cli", command: "codex", args: ["exec", "--full-auto", "--skip-git-repo-check", "-"] },
    { id: "o", num: 10, name: "OpenRouter", preset: "openrouter", provider: "openai", model: "auto:gpt-oss!free", backup: true },
  ];
  fs.writeFileSync(path.join(dir, "agents.json"), JSON.stringify(old));
  const run = () => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", `const A = await import(${JSON.stringify(path.join(here, "../lib/agents.js"))}); console.log(JSON.stringify(A.list()))`], { env: { ...process.env, HIVE_DATA: dir, HIVE_ENV_FILE: path.join(dir, ".env") } }).toString().trim().split("\n").at(-1));
  const after = run();
  assert.deepEqual(after.map((a) => a.name), ["Claude Code", "Codex", "DeepSeek", "OpenCode"]);
  assert.deepEqual(after.find((a) => a.name === "Codex").args, ["exec", "--sandbox", "workspace-write", "--skip-git-repo-check", "-"]);
  const ds = after.find((a) => a.name === "DeepSeek");
  assert.equal(ds.preset, "opencode");
  assert.equal(ds.provider, "cli");
  assert.equal(ds.model, "auto:deepseek,big-pickle,glm!free");
  assert.equal(ds.dailyLimit, 0);
  // A Mistral added again later is left alone.
  const list = JSON.parse(fs.readFileSync(path.join(dir, "agents.json"), "utf8"));
  list.push({ id: "m3", num: 7, name: "Mistral again", preset: "custom-api", provider: "openai", model: "x" });
  fs.writeFileSync(path.join(dir, "agents.json"), JSON.stringify(list));
  assert.equal(run().length, 5);
});

test("busy servers are retried, and errors are short and readable", async () => {
  A.RETRY_DELAYS.splice(0, 2, 5, 5);
  const t = A.create("custom-api", { name: "Busy", provider: "openai", baseUrl: base, apiKeyEnv: "FAKE_KEY", model: "busy" });
  assert.equal(await A.call(t, { prompt: "hi" }), "looks good (busy)");
  A.remove(t.id);
  assert.equal(A.shortError('[{"error":{"code":503,"message":"High demand.","status":"UNAVAILABLE"}}]'), "High demand.");
  assert.equal(A.shortError('{"object":"error","message":"You need a subscription to access this API."}'), "You need a subscription to access this API.");
  assert.equal(A.shortError("plain text"), "plain text");
});

test("usage meter: counts requests and tokens, and rests AIs that hit limits", async () => {
  const usage = await import("../lib/usage.js");
  const r = A.byNum(3);
  const before = usage.forDay(r.id);
  await A.call(r, { prompt: "hi" });
  const after = usage.forDay(r.id);
  assert.equal(after.calls, before.calls + 1);
  assert.equal(after.tokensIn - before.tokensIn, 11, "real token counts from the API");
  assert.equal(after.tokensOut - before.tokensOut, 7);
  const b1 = A.boss(1);
  assert.ok(usage.forDay(b1.id).calls > 0 && usage.forDay(b1.id).estimated, "CLI usage is estimated");
  // A daily limit rests the AI for the day, so backups take over.
  A.update(r.id, { dailyLimit: after.calls });
  assert.equal(A.status(A.byNum(3)).state, "limited");
  assert.equal(A.isUsable(A.byNum(3)), false);
  A.update(r.id, { dailyLimit: 0 });
  assert.equal(A.status(A.byNum(3)).state, "ready");
  // Hitting a rate limit (HTTP 429) rests it for an hour.
  const lim = A.create("custom-api", { name: "Limited", provider: "openai", baseUrl: base, apiKeyEnv: "FAKE_KEY", model: "limited" });
  await assert.rejects(A.call(lim, { prompt: "hi" }), /rate limit/);
  assert.equal(A.status(lim).state, "limited");
  assert.equal(usage.forDay(lim.id).limited, 1);
  const sum = usage.summary(A.list());
  assert.ok(sum.totals.calls > 5);
  assert.equal(sum.rows.find((x) => x.id === lim.id).limitedRecently, true);
  A.remove(lim.id);
});

test("a critique becomes a skill that the matching AIs follow", async () => {
  const pid = P.currentId();
  const skills = await import("../lib/skills.js");
  const target = P.chat(pid).find((e) => e.from === 2);
  const saved = await hive.critique(pid, { entryId: target.id, text: "you forgot checkpoints" });
  assert.equal(saved.name, "Always add checkpoints");
  assert.equal(saved.appliesTo, "builder");
  assert.equal(skills.list().length, 1);
  assert.match(brain.readNote(saved.path).content, /Put a checkpoint at the start of every stage/);
  const builder = A.boss(2); // "Lead Builder"
  assert.match(hive.buildPrompt(builder, P.get(pid), "x", {}), /SKILLS[\s\S]*Always add checkpoints/);
  assert.doesNotMatch(hive.buildPrompt(A.byNum(3), P.get(pid), "x", {}), /SKILLS \(the user taught/);
  assert.ok(P.chat(pid).some((e) => e.kind === "skill"));
});

test("inbox items are captured into the vault", () => {
  const inbox = { id: "x", title: "Obby ideas", kind: "text", text: "lava stage", url: "", file: null, at: new Date().toISOString() };
  hive.captureInbox(inbox);
  assert.match(brain.readNote("Sources/Obby ideas").content, /lava stage/);
});

test("pause after this task stops after one task; resume finishes", async () => {
  const pid = P.currentId();
  P.setRoadmap(pid, ["One", "Two"]);
  hive.setPauseAfter(pid, true);
  await hive.runRoadmap(pid);
  const rm = P.get(pid).roadmap;
  assert.equal(rm.state, "paused");
  assert.deepEqual(rm.tasks.map((t) => t.status), ["done", "next"]);
  await hive.runRoadmap(pid);
  assert.equal(P.get(pid).roadmap.state, "done");
});

test("MCP plugin connects and lists tools", async () => {
  const pl = await plugins.addPlugin({ name: "blender", command: process.execPath, args: [path.join(here, "fake-mcp.js")] });
  const info = plugins.listPlugins().find((x) => x.id === pl.id);
  assert.equal(info.error, "");
  const res = await plugins.callPluginTool("mcp_blender__make_cube", { size: 2 });
  assert.equal(res.content[0].text, "cube of size 2 created");
  await plugins.removePlugin(pl.id);
});
