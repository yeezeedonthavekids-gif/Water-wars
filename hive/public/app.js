// Hive UI: plain JS, no build step.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const SVGNS = "http://www.w3.org/2000/svg";

async function api(path, opts = {}) {
  const r = await fetch(path, {
    method: opts.method || "GET",
    headers: opts.body ? { "Content-Type": "application/json" } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
const toast = (msg) => alert(msg);

// ---------- Tabs
document.querySelectorAll("nav button").forEach((b) =>
  b.addEventListener("click", () => {
    document.querySelectorAll("nav button").forEach((x) => x.classList.toggle("active", x === b));
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.id === "tab-" + b.dataset.tab));
    ({ brain: loadBrain, inbox: loadInbox, mini: loadMini, plugins: loadPlugins })[b.dataset.tab]?.();
  }),
);

// ---------- State
let agents = [];
let presets = {};
let projects = [];
let currentPid = null;
const project = () => projects.find((p) => p.id === currentPid);
const byNum = (n) => agents.find((a) => a.num === Number(n));
const agentLabel = (agentId) => {
  const a = agents.find((x) => x.id === agentId);
  return a ? `@${a.num} ${a.name}` : "Boss 1";
};
const agentOptions = (selected) => agents.map((a) => `<option value="${a.id}" ${a.id === selected ? "selected" : ""}>@${a.num} ${esc(a.name)}</option>`).join("");

async function loadAgents() {
  const r = await api("/api/agents");
  agents = r.agents;
  presets = r.presets;
  renderHex();
  renderStatusLine();
  $("#inBoss").innerHTML = agentOptions(agents.find((a) => a.boss === 1)?.id);
}

async function loadProjects() {
  const r = await api("/api/projects");
  projects = r.projects;
  const changed = currentPid !== r.current;
  currentPid = r.current;
  $("#projectSel").innerHTML = projects.map((p) => `<option value="${p.id}" ${p.id === currentPid ? "selected" : ""}>${esc(p.name)}</option>`).join("");
  renderRoadmap();
  renderStatusLine();
  if (changed) loadChat();
}

// ---------- Hex map
function hexPoints(cx, cy, r) {
  return Array.from({ length: 6 }, (_, k) => {
    const a = (Math.PI / 180) * (60 * k - 90);
    return `${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`;
  }).join(" ");
}
const el = (tag, attrs = {}, text) => {
  const n = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text != null) n.textContent = text;
  return n;
};
const clip = (s, n) => (String(s).length > n ? String(s).slice(0, n - 1) + "…" : String(s));

function renderHex() {
  const svg = $("#hex");
  svg.innerHTML = "";
  const C = { x: 500, y: 380 };
  const pos = new Map();
  const bossPos = { 1: { x: 456, y: 312 }, 2: { x: 544, y: 464 } };
  const bosses = agents.filter((a) => a.boss);
  const workers = agents.filter((a) => !a.boss);
  const slots = workers.length + 1;
  const R = slots > 14 ? 48 : 60;
  bosses.forEach((b) => pos.set(b.id, { ...bossPos[b.boss], r: 88 }));
  workers.forEach((w, i) => {
    const ang = ((-150 + (360 / slots) * i) * Math.PI) / 180;
    pos.set(w.id, { x: C.x + 385 * Math.cos(ang), y: C.y + 295 * Math.sin(ang), r: R });
  });
  const addAng = ((-150 + (360 / slots) * workers.length) * Math.PI) / 180;
  const addPos = { x: C.x + 385 * Math.cos(addAng), y: C.y + 295 * Math.sin(addAng), r: R };

  // Edges first, so hexes sit on top.
  const g = el("g", { class: "edges" });
  const b1 = agents.find((a) => a.boss === 1), b2 = agents.find((a) => a.boss === 2);
  if (b1 && b2) g.append(el("line", { x1: pos.get(b1.id).x, y1: pos.get(b1.id).y, x2: pos.get(b2.id).x, y2: pos.get(b2.id).y, class: "edge boss-edge" }));
  for (const w of workers) {
    const lead = agents.find((a) => a.boss === Number(w.lead)) ?? b1;
    if (!lead) continue;
    const p = pos.get(w.id), q = pos.get(lead.id);
    g.append(el("line", { x1: p.x, y1: p.y, x2: q.x, y2: q.y, class: "edge" }));
  }
  if (b2) g.append(el("line", { x1: addPos.x, y1: addPos.y, x2: pos.get(b2.id).x, y2: pos.get(b2.id).y, class: "edge faint" }));
  svg.append(g);

  for (const a of agents) {
    const p = pos.get(a.id);
    const node = el("g", { class: `hexnode ${a.boss ? "boss" : ""} ${a.backup ? "backup" : ""} st-${a.status}`, tabindex: 0, role: "button" });
    node.append(el("title", {}, `@${a.num} ${a.name} · ${a.role}${a.statusReason ? "\n" + a.statusReason : ""}`));
    node.append(el("polygon", { points: hexPoints(p.x, p.y, p.r), class: "hexshape" }));
    const big = a.boss ? 1.25 : 1;
    node.append(el("text", { x: p.x, y: p.y - 22 * big, class: "hnum", fill: a.color, "font-size": 30 * big }, a.num));
    node.append(el("text", { x: p.x, y: p.y + 2 * big, class: "hname", "font-size": 14 * big }, clip(a.name, a.boss ? 16 : 13)));
    node.append(el("text", { x: p.x, y: p.y + 19 * big, class: "hrole", "font-size": 11 * big }, clip(a.role, 18)));
    const model = a.activeModel || (a.provider === "cli" ? a.command : a.model);
    const shortModel = model.replace(/^auto:/, "").split(/[,!]/)[0].split("/").pop();
    node.append(el("text", { x: p.x, y: p.y + 33 * big, class: "hmodel", "font-size": 9.5 * big }, clip(shortModel, a.boss ? 22 : 15)));
    node.append(el("circle", { cx: p.x + p.r * 0.5, cy: p.y - p.r * 0.58, r: a.boss ? 8 : 6.5, class: `sdot ${a.status}` }));
    if (a.boss) {
      const tx = p.x, ty = p.y - p.r - 4;
      node.append(el("rect", { x: tx - 32, y: ty - 13, width: 64, height: 22, rx: 6, class: "bosstag" }));
      node.append(el("text", { x: tx, y: ty + 3, class: "bosstag-t" }, `Boss ${a.boss}`));
    }
    node.addEventListener("click", () => openAgent(a));
    node.addEventListener("keydown", (e) => e.key === "Enter" && openAgent(a));
    svg.append(node);
  }
  const add = el("g", { class: "hexnode add", tabindex: 0, role: "button" });
  add.append(el("title", {}, "Add an AI to the hive"));
  add.append(el("polygon", { points: hexPoints(addPos.x, addPos.y, addPos.r), class: "hexshape" }));
  add.append(el("text", { x: addPos.x, y: addPos.y - 2, class: "hnum", "font-size": 30 }, "+"));
  add.append(el("text", { x: addPos.x, y: addPos.y + 20, class: "hname", "font-size": 13 }, "Add"));
  add.addEventListener("click", () => openAgent(null));
  svg.append(add);
}

function renderStatusLine() {
  const on = agents.filter((a) => ["ready", "working"].includes(a.status)).length;
  const working = agents.filter((a) => a.status === "working").map((a) => a.name);
  const p = project();
  $("#hiveStatus").textContent = `${working.length ? "Working: " + working.join(", ") : "Ready"} · ${on} AIs on · ${p?.name ?? ""}`;
}

// ---------- Agent dialog
let editing = null;
function showProviderFields(provider) {
  document.querySelectorAll("#agentForm [data-for]").forEach((d) => (d.hidden = !d.dataset.for.split(" ").includes(provider)));
}
function fillFromPreset(key, keepIdentity) {
  const p = presets[key];
  const f = $("#agentForm");
  if (!p) return;
  f.dataset.provider = p.provider;
  f.elements.command.value = p.command ?? "";
  f.elements.args.value = (p.args ?? []).join("\n");
  f.elements.baseUrl.value = p.baseUrl ?? "";
  f.elements.model.value = p.provider === "openai" ? p.model ?? "" : "";
  f.elements.claudeModel.value = p.provider === "claude" ? p.model ?? "claude-opus-5-5" : "";
  f.elements.apiKeyEnv.value = p.apiKeyEnv ?? "";
  if (!keepIdentity) f.elements.name.value = p.label.split(" (")[0];
  $("#agHelp").innerHTML = `${esc(p.help ?? "")}${p.link ? ` <a href="${esc(p.link)}" target="_blank" rel="noopener">Set it up ↗</a>` : ""}`;
  showProviderFields(p.provider);
}

function openAgent(a) {
  editing = a;
  const f = $("#agentForm");
  f.elements.preset.innerHTML = Object.entries(presets).map(([k, p]) => `<option value="${k}">${esc(p.label)}</option>`).join("");
  $("#agKey").value = "";
  if (!a) {
    $("#agTitle").textContent = "Add an AI to the hive";
    $("#agStatus").textContent = "Pick which AI it is. Free options: OpenRouter free models, Mistral, Gemini, Groq, Cerebras, Pollinations, Ollama, Gemini CLI, Qwen Code.";
    f.elements.preset.value = "openrouter";
    fillFromPreset("openrouter");
    f.elements.role.value = "Builder";
    f.elements.lead.value = "2";
    f.elements.color.value = "#8fb3ff";
    f.elements.enabled.checked = true;
    f.elements.backup.checked = false;
    f.elements.autopilot.checked = false;
    f.elements.effort.value = "medium";
  } else {
    $("#agTitle").innerHTML = `<span style="color:${esc(a.color)}">@${a.num}</span> ${esc(a.name)}${a.boss ? ` · Boss ${a.boss}` : ""}`;
    $("#agStatus").innerHTML = `<i class="dot ${a.status}"></i> ${esc({ ready: "Ready", working: "Working now", signin: "Needs sign-in", off: "Off" }[a.status])}${a.statusReason ? " · " + esc(a.statusReason) : ""}${a.activeModel ? ` · using <code>${esc(a.activeModel)}</code>` : ""}`;
    f.elements.preset.value = a.preset in presets ? a.preset : a.provider === "cli" ? "custom-cli" : "custom-api";
    fillFromPreset(f.elements.preset.value, true);
    for (const k of ["name", "role", "command", "baseUrl", "apiKeyEnv", "color", "effort"]) f.elements[k].value = a[k] ?? "";
    f.elements.args.value = (a.args ?? []).join("\n");
    f.elements.model.value = a.provider === "openai" ? a.model : "";
    f.elements.claudeModel.value = a.provider === "claude" ? a.model : "";
    f.elements.lead.value = String(a.lead || 1);
    f.elements.enabled.checked = a.enabled;
    f.elements.backup.checked = a.backup;
    f.elements.autopilot.checked = a.autopilot;
    f.dataset.provider = a.provider;
    showProviderFields(a.provider);
  }
  document.querySelectorAll("#agentForm [data-worker]").forEach((d) => (d.hidden = !!a?.boss));
  $("#agDelete").hidden = !a || !!a.boss;
  $("#agentDialog").showModal();
}
$("#agentForm").elements.preset.onchange = (e) => fillFromPreset(e.target.value, !!editing);
$("#agDelete").onclick = async () => {
  if (!editing || !confirm(`Remove @${editing.num} ${editing.name} from the hive?`)) return;
  await api(`/api/agents/${editing.id}`, { method: "DELETE" });
  $("#agentDialog").close();
};
$("#agentDialog").addEventListener("close", async () => {
  if ($("#agentDialog").returnValue !== "save") return;
  const f = $("#agentForm");
  const provider = f.dataset.provider;
  const fields = {
    name: f.elements.name.value.trim(),
    role: f.elements.role.value.trim() || "Helper",
    preset: f.elements.preset.value,
    provider,
    command: f.elements.command.value.trim(),
    args: f.elements.args.value.split("\n").map((s) => s.trim()).filter(Boolean),
    baseUrl: f.elements.baseUrl.value.trim(),
    apiKeyEnv: f.elements.apiKeyEnv.value.trim(),
    model: provider === "claude" ? f.elements.claudeModel.value.trim() || "claude-opus-5-5" : f.elements.model.value.trim(),
    effort: f.elements.effort.value,
    lead: Number(f.elements.lead.value),
    color: f.elements.color.value,
    enabled: f.elements.enabled.checked,
    backup: f.elements.backup.checked,
    autopilot: f.elements.autopilot.checked,
  };
  try {
    const key = $("#agKey").value.trim();
    if (key && fields.apiKeyEnv) await api("/api/keys", { method: "POST", body: { name: fields.apiKeyEnv, value: key } });
    if (editing) await api(`/api/agents/${editing.id}`, { method: "PATCH", body: fields });
    else await api("/api/agents", { method: "POST", body: { preset: fields.preset, fields } });
  } catch (err) {
    toast(err.message);
  }
  $("#agKey").value = "";
  loadAgents();
});

// ---------- Projects
$("#projectSel").onchange = async (e) => {
  await api(`/api/projects/${e.target.value}/select`, { method: "POST" });
  await loadProjects();
};
let editingProject = null;
function openProject(p) {
  editingProject = p;
  const f = $("#projectForm");
  $("#pjTitle").textContent = p ? "Project settings" : "New project";
  f.elements.name.value = p?.name ?? "";
  f.elements.goal.value = p?.goal ?? "";
  f.elements.dir.value = p?.dir ?? "";
  f.elements.mode.value = p?.mode ?? "build";
  $("#pjDelete").hidden = !p || projects.length < 2;
  $("#projectDialog").showModal();
}
$("#projectEdit").onclick = () => openProject(project());
$("#projectNew").onclick = () => openProject(null);
$("#pjDelete").onclick = async () => {
  if (!confirm(`Delete the project "${editingProject.name}" from Hive? (Its folder stays on disk.)`)) return;
  await api(`/api/projects/${editingProject.id}`, { method: "DELETE" });
  $("#projectDialog").close();
  loadProjects();
};
$("#projectDialog").addEventListener("close", async () => {
  if ($("#projectDialog").returnValue !== "save") return;
  const f = $("#projectForm");
  const body = { name: f.elements.name.value.trim(), goal: f.elements.goal.value.trim(), mode: f.elements.mode.value, dir: f.elements.dir.value.trim() };
  try {
    if (editingProject) await api(`/api/projects/${editingProject.id}`, { method: "PATCH", body });
    else await api("/api/projects", { method: "POST", body });
  } catch (err) {
    toast(err.message);
  }
  loadProjects();
});

// ---------- Roadmap
function renderRoadmap() {
  const p = project();
  if (!p) return;
  const rm = p.roadmap;
  $("#rmState").textContent = rm.state;
  $("#rmState").className = "badge rm-" + rm.state;
  const doing = rm.tasks.findIndex((t) => t.status === "doing");
  $("#rmCurrent").textContent =
    rm.state === "planning" ? "The bosses are discussing a plan…" : doing >= 0 ? `Task ${doing + 1} of ${rm.tasks.length}: ${rm.tasks[doing].title}` : rm.tasks.length ? "" : "No roadmap yet. Describe what you want below and press Discuss + build.";
  $("#roadmap").innerHTML = rm.tasks
    .map((t) => `<li class="t-${t.status}" title="${esc(t.result)}"><span class="tag">[${t.status}]</span> ${esc(t.title)}</li>`)
    .join("");
  const running = ["running", "planning"].includes(rm.state);
  $("#rmPause").hidden = !running;
  $("#rmPause").classList.toggle("on", rm.pauseAfter);
  $("#rmPause").textContent = rm.pauseAfter ? "Will pause after this task ✓" : "Pause after this task";
  $("#rmCancel").hidden = !running;
  $("#rmResume").hidden = running || !rm.tasks.some((t) => t.status !== "done");
  $("#rmResume").textContent = rm.state === "ready" ? "Start" : "Resume";
}
$("#rmPause").onclick = () => api(`/api/projects/${currentPid}/pause-after`, { method: "POST", body: { on: !project().roadmap.pauseAfter } });
$("#rmResume").onclick = () => api(`/api/projects/${currentPid}/resume`, { method: "POST" });
$("#rmCancel").onclick = () => confirm("Stop the hive now? Running AIs are interrupted.") && api(`/api/projects/${currentPid}/cancel`, { method: "POST" });

// ---------- Chat
const live = new Map();
function chatEntry(e) {
  const d = document.createElement("div");
  if (e.kind === "delegate") {
    d.className = "chip";
    d.textContent = `${e.from === "hive" ? "hive" : "@" + e.from} → @${e.to}: ${e.text}`;
    return d;
  }
  if (e.kind === "system") {
    d.className = "sys";
    d.textContent = `${typeof e.from === "number" ? "@" + e.from + " " : ""}${e.text}`;
    return d;
  }
  const a = byNum(e.from);
  d.className = `msg ${e.from === "you" ? "user" : "bot"} ${e.kind === "error" ? "err" : ""}`;
  if (a) {
    d.style.setProperty("--c", a.color);
    const h = document.createElement("div");
    h.className = "from";
    h.textContent = `@${a.num} ${a.name}${a.boss ? ` · Boss ${a.boss}` : ""}`;
    d.append(h);
  } else if (e.from === "hive") {
    const h = document.createElement("div");
    h.className = "from";
    h.textContent = "hive";
    d.append(h);
  }
  const body = document.createElement("div");
  body.textContent = (e.kind === "error" ? "⚠ " : "") + e.text;
  d.append(body);
  return d;
}
async function loadChat() {
  const log = await api(`/api/projects/${currentPid}/chat`);
  const box = $("#chat");
  box.innerHTML = log.length ? "" : '<p class="hint">Say hi to the hive. Plain messages go to Boss 1; @2 or @5 goes to just that AI. "Discuss + build" gets the bosses to plan a roadmap and build it.</p>';
  for (const e of log) box.append(chatEntry(e));
  box.scrollTop = box.scrollHeight;
}
function appendChat(e) {
  const box = $("#chat");
  box.querySelector(".hint")?.remove();
  box.append(chatEntry(e));
  box.scrollTop = box.scrollHeight;
}
async function send(kind) {
  const message = $("#chatInput").value.trim();
  if (!message) return;
  $("#chatInput").value = "";
  try {
    await api(`/api/projects/${currentPid}/${kind}`, { method: "POST", body: { message } });
  } catch (err) {
    toast(err.message);
  }
}
$("#chatSend").onclick = () => send("chat");
$("#chatBuild").onclick = () => send("build");
$("#chatInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    send("chat");
  }
});
$("#chatClear").onclick = async () => {
  if (confirm("Clear this project's chat?")) await api(`/api/projects/${currentPid}/chat/clear`, { method: "POST" });
};

// ---------- Live events
const feed = $("#feed");
function log(html) {
  const li = document.createElement("li");
  li.innerHTML = `<span>${new Date().toLocaleTimeString()}</span> ${html}`;
  feed.prepend(li);
  while (feed.children.length > 150) feed.lastChild.remove();
}
let agentsTimer;
const refreshAgents = () => {
  clearTimeout(agentsTimer);
  agentsTimer = setTimeout(loadAgents, 150);
};
let seenInitial = false;
function startEvents() {
  const es = new EventSource("/api/events");
  setTimeout(() => (seenInitial = true), 800); // the server replays recent events on connect
  es.onmessage = (m) => onEvent(JSON.parse(m.data));
}
function onEvent(ev) {
  switch (ev.type) {
    case "agent.status":
    case "agents.change":
      refreshAgents();
      break;
    case "chat.add":
      if (seenInitial && ev.project === currentPid) appendChat(ev.entry);
      if (seenInitial && ev.entry.kind === "delegate") log(`<b>${esc(ev.entry.from === "hive" ? "hive" : "@" + ev.entry.from)}</b> → <b>@${ev.entry.to}</b>: ${esc(ev.entry.text.slice(0, 120))}`);
      break;
    case "chat.clear":
      if (ev.project === currentPid) loadChat();
      break;
    case "roadmap.change":
    case "projects.change":
      loadProjects();
      break;
    case "agent.tool":
      log(`🔌 ${esc(agents.find((a) => a.id === ev.agent)?.name ?? "")} used <code>${esc(ev.tool)}</code>`);
      break;
    case "project.file":
      log(`📄 <b>${esc(ev.author)}</b> wrote <i>${esc(ev.path)}</i>`);
      break;
    case "brain.write":
      log(`🧠 <b>${esc(ev.author)}</b> ${ev.mode === "append" ? "added to" : "wrote"} <i>${esc(ev.path)}</i>`);
      if ($("#tab-brain").classList.contains("active")) loadBrain();
      break;
    case "mini.add":
      log(`💭 <b>${esc(ev.entry.author)}</b>: ${esc(ev.entry.text)}`);
      if ($("#tab-mini").classList.contains("active")) loadMini();
      break;
    case "mini.focus":
      $("#focusText").textContent = ev.focus || "no focus set";
      log(`🎯 focus → ${esc(ev.focus)}`);
      break;
    case "inbox.add":
    case "inbox.update":
    case "inbox.remove":
      refreshBadges();
      if ($("#tab-inbox").classList.contains("active")) loadInbox();
      break;
    case "plugin.connected":
      log(`🔌 plugin <b>${esc(ev.name)}</b> connected (${ev.tools} tools)`);
      break;
    case "plugin.error":
      log(`🔌 plugin <b>${esc(ev.name)}</b> failed: ${esc(ev.error)}`);
      break;
    case "plugins.change":
      if ($("#tab-plugins").classList.contains("active")) loadPlugins();
      break;
  }
}

async function refreshBadges() {
  const items = await api("/api/inbox");
  $("#inboxCount").textContent = items.filter((i) => i.status === "new").length || "";
}

// ---------- Inbox
let pending = [];
const drop = $("#drop");
drop.addEventListener("dragover", (e) => (e.preventDefault(), drop.classList.add("over")));
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => {
  e.preventDefault();
  drop.classList.remove("over");
  queueFiles(e.dataTransfer.files);
});
$("#fileInput").onchange = (e) => queueFiles(e.target.files);
function queueFiles(files) {
  pending.push(...files);
  $("#pendingFiles").textContent = pending.length ? `Ready: ${pending.map((f) => f.name).join(", ")}` : "";
}
const toBase64 = (file) =>
  new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(",")[1]);
    r.onerror = rej;
    r.readAsDataURL(file);
  });

$("#inSend").onclick = async () => {
  const base = {
    title: $("#inTitle").value.trim(),
    url: $("#inUrl").value.trim(),
    assignedTo: $("#inBoss").value,
    mode: $("#inMode").value,
    processNow: $("#inNow").checked,
  };
  const text = $("#inText").value.trim();
  try {
    if (pending.length) {
      for (const f of pending) {
        await api("/api/inbox", { method: "POST", body: { ...base, title: base.title || f.name, instructions: text, filename: f.name, dataBase64: await toBase64(f) } });
      }
    } else if (text || base.url) {
      await api("/api/inbox", { method: "POST", body: { ...base, text } });
    } else return toast("Add some text, a link or a file first.");
    pending = [];
    $("#pendingFiles").textContent = "";
    $("#inText").value = $("#inTitle").value = $("#inUrl").value = "";
    loadInbox();
  } catch (err) {
    toast(err.message);
  }
};

async function loadInbox() {
  const items = await api("/api/inbox");
  const icons = { text: "📝", link: "🔗", image: "🖼", pdf: "📄", model3d: "🧊", file: "📦" };
  $("#inboxList").innerHTML =
    items
      .slice()
      .reverse()
      .map(
        (i) => `<li>
      <span>${icons[i.kind] || "📦"}</span>
      <div class="grow"><b>${esc(i.title)}</b> <span class="badge ${i.status}">${i.status}</span>
        <small>${esc(i.mode)} · ${esc(agentLabel(i.assignedTo))} · ${new Date(i.at).toLocaleString()}</small>
        ${i.result ? `<small>✅ ${esc(i.result)}</small>` : ""}</div>
      <select data-boss="${i.id}">${agentOptions(i.assignedTo)}</select>
      <button data-run="${i.id}">${i.status === "done" ? "Redo" : "Process"}</button>
      <button data-del="${i.id}" class="danger">✕</button></li>`,
      )
      .join("") || '<li class="hint">Nothing yet. Feed the hive above.</li>';
  $("#inboxList").querySelectorAll("[data-run]").forEach((b) => {
    b.onclick = () => api(`/api/inbox/${b.dataset.run}/process`, { method: "POST", body: { agent: $(`[data-boss="${b.dataset.run}"]`).value } });
  });
  $("#inboxList").querySelectorAll("[data-del]").forEach((b) => {
    b.onclick = async () => {
      await api(`/api/inbox/${b.dataset.del}`, { method: "DELETE" });
      loadInbox();
    };
  });
  refreshBadges();
}

// ---------- Main Brain
let notes = [];
let current = null;
let noteEditing = false;

function renderMarkdown(md) {
  const names = new Set(notes.map((n) => n.path.replace(/\.md$/, "").split("/").pop().toLowerCase()));
  const lines = esc(md).split("\n");
  let html = "";
  let inCode = false;
  let inList = false;
  for (let line of lines) {
    if (line.startsWith("```")) {
      if (inList) (html += "</ul>"), (inList = false);
      html += inCode ? "</pre>" : "<pre>";
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      html += line + "\n";
      continue;
    }
    line = line
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
      .replace(/(^|\W)\*([^*]+)\*/g, "$1<i>$2</i>")
      .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, (_, t, alias) => {
        const key = t.trim().split("/").pop().toLowerCase();
        return `<a class="wl ${names.has(key) ? "" : "missing"}" data-note="${t.trim()}">${alias || t}</a>`;
      })
      .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    const li = line.match(/^\s*[-*] (.*)/);
    if (li) {
      if (!inList) (html += "<ul>"), (inList = true);
      html += `<li>${li[1]}</li>`;
      continue;
    }
    if (inList) (html += "</ul>"), (inList = false);
    const h = line.match(/^(#{1,6}) (.*)/);
    html += h ? `<h${h[1].length}>${h[2]}</h${h[1].length}>` : line.trim() ? `<p>${line}</p>` : "";
  }
  return html + (inList ? "</ul>" : "") + (inCode ? "</pre>" : "");
}

async function loadBrain() {
  const q = $("#brainSearch").value.trim();
  const data = await api("/api/brain");
  notes = data.notes;
  $("#vaultPath").textContent = `Vault: ${data.vault} — open this folder in Obsidian`;
  const shown = q ? await api("/api/brain/search?q=" + encodeURIComponent(q)) : notes;
  $("#noteList").innerHTML = shown
    .map((n) => `<li data-path="${esc(n.path)}" class="${current?.path === n.path ? "active" : ""}">${esc(n.path.replace(/\.md$/, ""))}${n.snippet ? `<small>${esc(n.snippet)}</small>` : ""}</li>`)
    .join("");
  $("#noteList").querySelectorAll("li").forEach((li) => (li.onclick = () => openNote(li.dataset.path)));
  if (!current && notes[0]) openNote(notes[0].path);
  drawGraph();
}

async function openNote(path) {
  try {
    current = await api("/api/brain/note?path=" + encodeURIComponent(path));
  } catch {
    current = { path: path.endsWith(".md") ? path : path + ".md", content: `# ${path.replace(/\.md$/, "")}\n\n`, backlinks: [] };
    setEditing(true);
  }
  $("#notePath").value = current.path;
  $("#noteEdit").value = current.content;
  $("#noteView").innerHTML = renderMarkdown(current.content);
  $("#backlinks").textContent = current.backlinks.length ? "Linked from: " + current.backlinks.join(", ") : "";
  $("#noteView").querySelectorAll("a.wl").forEach((a) => {
    a.onclick = () => {
      const target = notes.find((n) => n.path.replace(/\.md$/, "").split("/").pop().toLowerCase() === a.dataset.note.split("/").pop().toLowerCase());
      openNote(target ? target.path : a.dataset.note);
    };
  });
  $("#noteList").querySelectorAll("li").forEach((li) => li.classList.toggle("active", li.dataset.path === current.path));
}

function setEditing(on) {
  noteEditing = on;
  $("#noteEdit").hidden = !on;
  $("#noteView").hidden = on;
  $("#saveNote").hidden = !on;
  $("#toggleEdit").textContent = on ? "Preview" : "Edit";
}
$("#toggleEdit").onclick = () => {
  if (noteEditing) $("#noteView").innerHTML = renderMarkdown($("#noteEdit").value);
  setEditing(!noteEditing);
};
$("#saveNote").onclick = async () => {
  const r = await api("/api/brain/note", { method: "PUT", body: { path: $("#notePath").value, content: $("#noteEdit").value } });
  setEditing(false);
  current = null;
  await loadBrain();
  openNote(r.path);
};
$("#deleteNote").onclick = async () => {
  if (!current || !confirm(`Delete ${current.path} from the Main Brain?`)) return;
  await api("/api/brain/note?path=" + encodeURIComponent(current.path), { method: "DELETE" });
  current = null;
  loadBrain();
};
$("#newNote").onclick = () => {
  const name = prompt("New note name (folders allowed, e.g. Topics/Bees)");
  if (name) openNote(name);
};
let searchTimer;
$("#brainSearch").oninput = () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadBrain, 250);
};

// Tiny force-directed graph, like Obsidian's graph view.
let graphAnim;
async function drawGraph() {
  const { nodes, edges } = await api("/api/brain/graph");
  const cv = $("#graph");
  const W = (cv.width = cv.clientWidth * devicePixelRatio);
  const H = (cv.height = cv.clientHeight * devicePixelRatio);
  const ctx = cv.getContext("2d");
  const pos = new Map(nodes.map((n) => [n.id, { x: W / 2 + (Math.random() - 0.5) * W * 0.5, y: H / 2 + (Math.random() - 0.5) * H * 0.5, vx: 0, vy: 0 }]));
  const degree = new Map();
  for (const e of edges) for (const k of [e.from, e.to]) degree.set(k, (degree.get(k) || 0) + 1);
  cancelAnimationFrame(graphAnim);
  let ticks = 0;
  const step = () => {
    const ps = [...pos.entries()];
    for (const [, a] of ps)
      for (const [, b] of ps) {
        if (a === b) continue;
        const dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy + 1;
        const f = (900 * devicePixelRatio * devicePixelRatio) / d2;
        a.vx += dx * f * 0.05; a.vy += dy * f * 0.05;
      }
    const L = 110 * devicePixelRatio;
    for (const e of edges) {
      const a = pos.get(e.from), b = pos.get(e.to);
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
      const k = ((d - L) / d) * 0.03;
      a.vx += dx * k; a.vy += dy * k; b.vx -= dx * k; b.vy -= dy * k;
    }
    for (const [, p] of ps) {
      p.vx += (W / 2 - p.x) * 0.002; p.vy += (H / 2 - p.y) * 0.002;
      p.x += p.vx *= 0.82; p.y += p.vy *= 0.82;
      p.x = Math.max(20, Math.min(W - 20, p.x)); p.y = Math.max(20, Math.min(H - 20, p.y));
    }
    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = "rgba(245,179,1,.25)";
    for (const e of edges) {
      const a = pos.get(e.from), b = pos.get(e.to);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    ctx.font = `${11 * devicePixelRatio}px system-ui`;
    for (const [idk, p] of ps) {
      const r = (4 + Math.min(8, degree.get(idk) || 0)) * devicePixelRatio;
      ctx.fillStyle = current?.path === idk ? "#fff" : "#f5b301";
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 7); ctx.fill();
      ctx.fillStyle = "#a89a80";
      ctx.fillText(idk.replace(/\.md$/, "").split("/").pop(), p.x + r + 3, p.y + 4);
    }
    if (ticks++ < 300) graphAnim = requestAnimationFrame(step);
  };
  step();
  cv.onclick = (e) => {
    const rect = cv.getBoundingClientRect();
    const x = (e.clientX - rect.left) * devicePixelRatio, y = (e.clientY - rect.top) * devicePixelRatio;
    for (const [idk, p] of pos) if (Math.hypot(p.x - x, p.y - y) < 14 * devicePixelRatio) return openNote(idk);
  };
}

// ---------- Mini Brain
async function loadMini() {
  const m = await api("/api/mini");
  $("#focusInput").value = m.focus;
  $("#focusText").textContent = m.focus || "no focus set";
  $("#miniMax").textContent = "60";
  $("#miniList").innerHTML =
    m.entries
      .slice()
      .reverse()
      .map(
        (e) => `<li><div class="grow"><b>${esc(e.author)}</b> <span class="badge">${esc(e.tag)}</span> ${esc(e.text)}<small>${new Date(e.at).toLocaleString()}</small></div>
        <button data-promote="${e.id}" title="Save permanently into the Main Brain">→ Main Brain</button>
        <button data-forget="${e.id}" class="danger">✕</button></li>`,
      )
      .join("") || '<li class="hint">Empty. Thoughts from you and the bosses show up here.</li>';
  $("#miniList").querySelectorAll("[data-promote]").forEach((b) => {
    b.onclick = async () => {
      const note = prompt("Append to which Main Brain note?", "Mini Brain");
      if (!note) return;
      await api(`/api/mini/${b.dataset.promote}/promote`, { method: "POST", body: { note } });
      loadMini();
    };
  });
  $("#miniList").querySelectorAll("[data-forget]").forEach((b) => {
    b.onclick = async () => {
      await api(`/api/mini/${b.dataset.forget}`, { method: "DELETE" });
      loadMini();
    };
  });
}
$("#focusSave").onclick = () => api("/api/mini/focus", { method: "PUT", body: { focus: $("#focusInput").value } });
$("#miniAdd").onclick = async () => {
  const text = $("#miniInput").value.trim();
  if (!text) return;
  $("#miniInput").value = "";
  await api("/api/mini", { method: "POST", body: { text } });
  loadMini();
};
$("#miniClear").onclick = async () => {
  if (!confirm("Clear the whole Mini Brain feed?")) return;
  await api("/api/mini/clear", { method: "POST" });
  loadMini();
};

// ---------- Plugins (MCP servers: Blender, files, fetch, …)
async function loadPlugins() {
  const { plugins, presets: pp } = await api("/api/plugins");
  $("#presets").innerHTML = pp
    .map(
      (p, i) => `<div class="preset"><b>🔌 ${esc(p.name)}</b>
      <p>${esc(p.notes)}</p><p><code>${esc(p.command + " " + p.args.join(" "))}</code></p>
      <button data-preset="${i}">Add</button></div>`,
    )
    .join("");
  $("#presets").querySelectorAll("[data-preset]").forEach((b) => {
    b.onclick = async () => {
      b.disabled = true;
      b.textContent = "Connecting…";
      try {
        await api("/api/plugins", { method: "POST", body: pp[b.dataset.preset] });
      } catch (err) {
        toast(err.message);
      }
      loadPlugins();
    };
  });
  $("#pluginList").innerHTML =
    plugins
      .map(
        (p) => `<li><div class="grow"><b>🔌 ${esc(p.name)}</b>
        <span class="badge ${p.error ? "err" : p.enabled ? "done" : ""}">${p.error ? "error" : !p.enabled ? "off" : p.connected ? `${p.toolCount} tools` : "connecting"}</span>
        <small>${esc(p.transport === "http" ? p.url : `${p.command} ${p.args.join(" ")}`)}</small>
        ${p.error ? `<small style="color:var(--danger)">${esc(p.error)}</small>` : ""}
        ${p.tools.length ? `<small>${esc(p.tools.join(", "))}</small>` : ""}</div>
        <label class="check"><input type="checkbox" data-toggle="${p.id}" ${p.enabled ? "checked" : ""}/> on</label>
        <button data-remove="${p.id}" class="danger">Remove</button></li>`,
      )
      .join("") || '<li class="hint">No plugins yet.</li>';
  $("#pluginList").querySelectorAll("[data-toggle]").forEach((c) => {
    c.onchange = async () => {
      await api(`/api/plugins/${c.dataset.toggle}/enabled`, { method: "POST", body: { enabled: c.checked } });
      loadPlugins();
    };
  });
  $("#pluginList").querySelectorAll("[data-remove]").forEach((b) => {
    b.onclick = async () => {
      await api(`/api/plugins/${b.dataset.remove}`, { method: "DELETE" });
      loadPlugins();
    };
  });
}
$("#plTransport").onchange = (e) => {
  const http = e.target.value === "http";
  $("#plUrl").hidden = !http;
  $("#plCommand").hidden = $("#plArgs").hidden = http;
};
$("#plAdd").onclick = async () => {
  const body = {
    name: $("#plName").value.trim() || "plugin",
    transport: $("#plTransport").value,
    command: $("#plCommand").value.trim(),
    args: $("#plArgs").value.trim(),
    url: $("#plUrl").value.trim(),
  };
  try {
    await api("/api/plugins", { method: "POST", body });
    loadPlugins();
  } catch (err) {
    toast(err.message);
  }
};

// ---------- Boot
Promise.all([loadAgents(), loadProjects()]).then(startEvents);
refreshBadges();
api("/api/mini").then((m) => ($("#focusText").textContent = m.focus || "no focus set"));
