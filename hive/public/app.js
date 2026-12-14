// Hive UI: plain JS modules, no build step.
import { startSpace, playIntro } from "./fx.js";
import { createGalaxy } from "./galaxy.js";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const SVGNS = "http://www.w3.org/2000/svg";
const clip = (s, n) => (String(s).length > n ? String(s).slice(0, n - 1) + "…" : String(s));

async function api(path, opts = {}) {
  const r = await fetch(path, {
    method: opts.method || "GET",
    headers: opts.body ? { "Content-Type": "application/json" } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
function toast(msg, kind = "") {
  const t = document.createElement("div");
  t.className = `toast ${kind}`;
  t.textContent = msg;
  $("#toasts").append(t);
  setTimeout(() => t.classList.add("out"), kind === "skill" ? 5200 : 3800);
  setTimeout(() => t.remove(), kind === "skill" ? 5700 : 4300);
}
const fail = (err) => toast(err.message || String(err), "err");

if (new URLSearchParams(location.search).has("desktop")) document.body.classList.add("desktop");
startSpace($("#space"));

// ---------- Views
let view = "hive";
function show(name) {
  view = name;
  $$(".rail button").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  $$(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + name));
  if (name === "brain") openBrain();
  else galaxy?.stop();
  ({ inbox: loadInbox, mini: loadMini, addons: loadAddons })[name]?.();
}
$$(".rail button").forEach((b) => (b.onclick = () => show(b.dataset.view)));

// ---------- State
let agents = [];
let presets = {};
let projects = [];
let currentPid = null;
const project = () => projects.find((p) => p.id === currentPid);
const byNum = (n) => agents.find((a) => a.num === Number(n));
const jobOf = (a) => project()?.jobs?.[a.num] ?? "";
const agentLabel = (agentId) => {
  const a = agents.find((x) => x.id === agentId);
  return a ? `@${a.num} ${a.name}` : "Boss 1";
};
const agentOptions = (selected) => agents.map((a) => `<option value="${a.id}" ${a.id === selected ? "selected" : ""}>@${a.num} ${esc(a.name)}</option>`).join("");
const STATUS = { ready: "Ready", working: "Working now", signin: "Needs sign-in", off: "Off", limited: "Resting (hit its limit)" };

async function loadAgents() {
  const r = await api("/api/agents");
  agents = r.agents;
  presets = r.presets;
  renderHex();
  renderNow();
  renderTo();
  renderThinking();
  renderStatusLine();
  if (drawerAgent) refreshDrawerHead();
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
  updateHex();
  renderNow();
  if (drawerAgent) refreshDrawerHead();
  if (changed) {
    loadChat();
    loadHuddle();
    loadSideChats();
  }
}

// ---------- "Now working": one line per AI saying what it's doing
const lastActivity = new Map();
function renderNow() {
  const order = [...agents].sort((a, b) => (b.status === "working") - (a.status === "working") || (a.boss || 99) - (b.boss || 99) || a.num - b.num);
  $("#nowList").innerHTML = order
    .map((a, i) => {
      const what = a.status === "working" ? a.activity || "working" : a.status === "signin" ? "needs sign-in" : a.status === "off" ? "off" : a.status === "limited" ? "resting: hit its limit" : jobOf(a) ? `idle · job: ${jobOf(a)}` : "idle, ready for a job";
      const m = meterOf(a);
      const changed = lastActivity.has(a.id) && lastActivity.get(a.id) !== what && a.status === "working";
      lastActivity.set(a.id, what);
      return `<li class="${a.status} ${changed ? "changed" : ""}" data-id="${a.id}" style="--c:${esc(a.color)};--i:${i}" title="${esc(what)}">
        <span class="n">${a.num}</span><span class="who">${esc(a.name)}${a.boss ? ` <span class="hint">· Boss ${a.boss}</span>` : ""}</span>
        <span class="what">${esc(what)}</span>${m ? `<span class="meter ${m.full ? "full" : ""}" title="${esc(m.title)}"><i style="width:${m.pct}%"></i></span>` : ""}</li>`;
    })
    .join("");
  $$("#nowList li").forEach((li) => (li.onclick = () => openDrawer(agents.find((a) => a.id === li.dataset.id))));
  $$("#nowList li").forEach((li) => (li.style.animationDelay = "0s"));
}

// ---------- Usage meter
let usageData = null;
const fmtK = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "k" : String(n));
function meterOf(a) {
  const row = usageData?.rows.find((r) => r.id === a.id);
  if (!row) return null;
  const used = row.today.calls;
  if (row.dailyLimit) return { pct: Math.min(100, (100 * used) / row.dailyLimit), full: used >= row.dailyLimit, title: `${used} of ${row.dailyLimit} requests today` };
  const max = Math.max(1, ...usageData.rows.map((r) => r.today.calls));
  return used ? { pct: (100 * used) / max, full: false, title: `${used} requests today` } : null;
}
async function loadUsage(bump = false) {
  usageData = await api("/api/usage").catch(() => null);
  if (!usageData) return;
  const t = usageData.totals;
  $("#usageText").textContent = `${t.calls} request${t.calls === 1 ? "" : "s"} · ${fmtK(t.tokens)} tokens`;
  const capped = usageData.rows.filter((r) => r.dailyLimit);
  const frac = capped.length ? Math.max(...capped.map((r) => r.today.calls / r.dailyLimit)) : Math.min(1, t.calls / 200);
  $("#gaugeArc").style.strokeDashoffset = String(94.2 * (1 - Math.min(1, frac)));
  $("#usageBtn").classList.toggle("warn", frac >= 0.8 || usageData.rows.some((r) => r.limitedRecently));
  $("#usageBtn").title = capped.length ? `The most-used capped AI is at ${Math.round(frac * 100)}% of its daily limit` : "Usage today";
  if (bump) {
    $("#usageBtn").classList.remove("bump");
    void $("#usageBtn").offsetWidth;
    $("#usageBtn").classList.add("bump");
  }
  renderNow();
  if ($("#usageDialog").open) renderUsage();
  if (drawerAgent && drawerAgent !== "new") renderAgentUsage();
}
function renderUsage() {
  const u = usageData;
  $("#usageDay").textContent = u.day;
  $("#usageTotals").innerHTML = [
    [u.totals.calls, "requests today"],
    [fmtK(u.totals.tokens), "tokens today"],
    [u.totals.errors, "errors"],
    [u.totals.limited, "rate limits hit"],
  ]
    .map(([v, l], i) => `<div style="animation-delay:${i * 60}ms"><b>${v}</b><span>${l}</span></div>`)
    .join("");
  const max = Math.max(1, ...u.rows.map((r) => r.today.calls));
  const wmax = Math.max(1, ...u.rows.flatMap((r) => r.week));
  $("#usageRows").innerHTML = u.rows
    .slice()
    .sort((x, y) => y.today.calls - x.today.calls || x.num - y.num)
    .map((r, i) => {
      const pct = r.dailyLimit ? Math.min(100, (100 * r.today.calls) / r.dailyLimit) : (100 * r.today.calls) / max;
      const full = r.dailyLimit && r.today.calls >= r.dailyLimit;
      const tok = r.today.tokensIn + r.today.tokensOut;
      return `<div class="urow" style="--c:${esc(r.color)};--i:${i}">
        <span class="nm">@${r.num} ${esc(r.name)}${r.limitedRecently ? '<br><span class="ulimit">rate-limited, resting</span>' : ""}</span>
        <div><div class="ubar ${full ? "full" : ""}"><i data-w="${pct}"></i></div><small>${r.today.calls}${r.dailyLimit ? ` of ${r.dailyLimit}` : ""} requests${r.today.errors ? ` · ${r.today.errors} failed` : ""}</small></div>
        <span><b>${r.today.estimated ? "≈" : ""}${fmtK(tok)}</b><small>tokens today</small></span>
        <span class="spark" title="Last 7 days: ${r.week.join(", ")}">${r.week.map((w, k) => `<i style="height:${Math.max(8, (100 * w) / wmax)}%;animation-delay:${k * 50}ms"></i>`).join("")}</span></div>`;
    })
    .join("");
  requestAnimationFrame(() => $$("#usageRows .ubar i").forEach((i) => (i.style.width = i.dataset.w + "%")));
}
function renderAgentUsage() {
  const row = usageData?.rows.find((r) => r.id === drawerAgent);
  $("#agUsage").innerHTML = row ? `Today: <b>${row.today.calls}</b>${row.dailyLimit ? ` of ${row.dailyLimit}` : ""} requests · ${row.today.estimated ? "≈" : ""}${fmtK(row.today.tokensIn + row.today.tokensOut)} tokens · last 7 days: ${row.week.reduce((s, x) => s + x, 0)} requests` : "";
}
$("#usageBtn").onclick = async () => {
  await loadUsage();
  renderUsage();
  $("#usageDialog").showModal();
};
$("#usageReset").onclick = () => confirm("Reset all usage counts?") && api("/api/usage/reset", { method: "POST" }).then(() => loadUsage(), fail);

// ---------- Hex map
const pos = new Map(); // agent num -> {x, y, r}
let hexKey = "";
let addPos = null;
const svgEl = (tag, attrs = {}, text) => {
  const n = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text != null) n.textContent = text;
  return n;
};
function hexPoints(cx, cy, r) {
  return Array.from({ length: 6 }, (_, k) => {
    const a = (Math.PI / 180) * (60 * k - 90);
    return `${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`;
  }).join(" ");
}
const shortModel = (a) => (a.activeModel || (a.provider === "cli" ? a.command : a.model) || "").replace(/^auto:/, "").split(/[,!]/)[0].split("/").pop();

function layoutHex() {
  pos.clear();
  const C = { x: 500, y: 380 };
  const bosses = agents.filter((a) => a.boss);
  const workers = agents.filter((a) => !a.boss);
  const slots = workers.length + 1;
  const R = slots > 14 ? 48 : 58;
  const bossPos = { 1: { x: 452, y: 318 }, 2: { x: 548, y: 452 } };
  bosses.forEach((b) => pos.set(b.num, { ...bossPos[b.boss], r: 84 }));
  const at = (i) => {
    const ang = ((-150 + (360 / slots) * i) * Math.PI) / 180;
    return { x: C.x + 385 * Math.cos(ang), y: C.y + 290 * Math.sin(ang), r: R };
  };
  workers.forEach((w, i) => pos.set(w.num, at(i)));
  addPos = at(workers.length);
}

function renderHex() {
  const key = agents.map((a) => `${a.id}:${a.num}:${a.boss}:${a.lead}`).join("|");
  if (key === hexKey) return updateHex();
  const known = new Set($$("#hexNodes .hexnode[data-id]").map((g) => g.dataset.id));
  const first = !hexKey;
  hexKey = key;
  layoutHex();
  const edges = $("#hexEdges"), nodes = $("#hexNodes");
  edges.innerHTML = nodes.innerHTML = "";
  const b1 = agents.find((a) => a.boss === 1), b2 = agents.find((a) => a.boss === 2);
  const line = (a, b, cls) => {
    const p = pos.get(a.num), q = pos.get(b.num);
    edges.append(svgEl("line", { x1: p.x, y1: p.y, x2: q.x, y2: q.y, class: `edge ${cls}`, "data-a": a.num, "data-b": b.num }));
  };
  if (b1 && b2) line(b1, b2, "boss-edge");
  for (const w of agents.filter((a) => !a.boss)) {
    const lead = agents.find((a) => a.boss === Number(w.lead)) ?? b1;
    if (lead) line(w, lead, "");
  }
  if (b2 && addPos) {
    const q = pos.get(b2.num);
    edges.append(svgEl("line", { x1: addPos.x, y1: addPos.y, x2: q.x, y2: q.y, class: "edge faint" }));
  }
  agents.forEach((a, i) => {
    const p = pos.get(a.num);
    const big = a.boss ? 1.22 : 1;
    const g = svgEl("g", { class: "hexnode", tabindex: 0, role: "button", "data-id": a.id, "data-num": a.num });
    g.style.setProperty("--d", `${-(a.num * 0.77) % 6}s`);
    if (!known.has(a.id)) {
      g.classList.add("enter");
      g.style.animationDelay = `${first ? i * 0.07 : 0}s, ${-(a.num * 0.77) % 6}s`;
    }
    g.append(svgEl("title"));
    g.append(svgEl("circle", { cx: p.x, cy: p.y, r: p.r + 12, class: "ring" }));
    g.append(svgEl("polygon", { points: hexPoints(p.x, p.y, p.r), class: "hexshape" }));
    g.append(svgEl("text", { x: p.x, y: p.y - 22 * big, class: "hnum", "font-size": 28 * big }));
    g.append(svgEl("text", { x: p.x, y: p.y + 2 * big, class: "hname", "font-size": 14 * big }));
    g.append(svgEl("text", { x: p.x, y: p.y + 18 * big, class: "hrole", "font-size": 11 * big }));
    g.append(svgEl("text", { x: p.x, y: p.y + 32 * big, class: "hmodel", "font-size": 9.5 * big }));
    g.append(svgEl("circle", { cx: p.x + p.r * 0.5, cy: p.y - p.r * 0.58, r: a.boss ? 8 : 6.5, class: "sdot" }));
    g.append(svgEl("text", { x: p.x, y: p.y + p.r + 17, class: "hjob" }));
    if (a.boss) {
      const ty = p.y - p.r - 4;
      g.append(svgEl("rect", { x: p.x - 32, y: ty - 13, width: 64, height: 22, rx: 6, class: "bosstag" }));
      g.append(svgEl("text", { x: p.x, y: ty + 3, class: "bosstag-t" }, `Boss ${a.boss}`));
    }
    g.addEventListener("click", () => openDrawer(agents.find((x) => x.id === a.id)));
    g.addEventListener("keydown", (e) => e.key === "Enter" && openDrawer(agents.find((x) => x.id === a.id)));
    nodes.append(g);
  });
  if (addPos) {
    const add = svgEl("g", { class: "hexnode add", tabindex: 0, role: "button" });
    add.append(svgEl("title", {}, "Add an AI to the hive"));
    add.append(svgEl("polygon", { points: hexPoints(addPos.x, addPos.y, addPos.r), class: "hexshape" }));
    add.append(svgEl("text", { x: addPos.x, y: addPos.y + 2, class: "hnum", "font-size": 30 }, "+"));
    add.append(svgEl("text", { x: addPos.x, y: addPos.y + 22, class: "hname", "font-size": 12 }, "Add AI"));
    add.addEventListener("click", () => openDrawer(null));
    nodes.append(add);
  }
  updateHex();
}

function updateHex() {
  for (const a of agents) {
    const g = $(`#hexNodes .hexnode[data-id="${a.id}"]`);
    if (!g) continue;
    const keep = [...g.classList].filter((c) => ["enter", "flash"].includes(c));
    g.setAttribute("class", ["hexnode", a.boss && "boss", a.backup && "backup", `st-${a.status}`, ...keep].filter(Boolean).join(" "));
    g.style.setProperty("--c", a.color);
    const t = (sel, v) => ($(sel, g).textContent = v);
    t("title", `@${a.num} ${a.name} · ${a.role}${jobOf(a) ? "\nJob: " + jobOf(a) : ""}${a.activity ? "\nNow: " + a.activity : ""}${a.statusReason ? "\n" + a.statusReason : ""}`);
    t(".hnum", a.num);
    $(".hnum", g).setAttribute("fill", a.color);
    t(".hname", clip(a.name, a.boss ? 16 : 13));
    t(".hrole", clip(a.role, 18));
    t(".hmodel", clip(shortModel(a), a.boss ? 22 : 15));
    t(".hjob", jobOf(a) && !a.boss ? clip("⚡ " + jobOf(a), 26) : ""); // bosses' jobs show in the Now working panel
    $(".sdot", g).setAttribute("class", `sdot ${a.status}`);
  }
}

/** A light bead flying between two hexes (delegation, private chats, idle chatter). */
function bead(fromNum, toNum, { color = "#fff", dur = 1100, size = 5, live = true } = {}) {
  const p = pos.get(Number(fromNum)), q = pos.get(Number(toNum));
  if (!p || !q || document.hidden || view !== "hive") return;
  const c = svgEl("circle", { r: size, class: "bead", fill: color });
  $("#hexBeads").append(c);
  const edge = $$("#hexEdges line").find((l) => [l.dataset.a, l.dataset.b].sort().join() === [String(fromNum), String(toNum)].sort().join());
  if (live) edge?.classList.add("live");
  const start = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - start) / dur);
    const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    // A gentle arc so beads between the same pair don't overlap the edge line exactly.
    const mx = (p.x + q.x) / 2 + (q.y - p.y) * 0.12, my = (p.y + q.y) / 2 - (q.x - p.x) * 0.12;
    const x = (1 - e) ** 2 * p.x + 2 * (1 - e) * e * mx + e * e * q.x;
    const y = (1 - e) ** 2 * p.y + 2 * (1 - e) * e * my + e * e * q.y;
    c.setAttribute("cx", x);
    c.setAttribute("cy", y);
    if (k < 1) return requestAnimationFrame(step);
    c.remove();
    edge?.classList.remove("live");
    const g = $(`#hexNodes .hexnode[data-num="${toNum}"]`);
    if (g && live) {
      g.classList.remove("flash");
      void g.getBBox();
      g.classList.add("flash");
      setTimeout(() => g.classList.remove("flash"), 900);
    }
  };
  requestAnimationFrame(step);
}
// Idle chatter: soft beads drifting along the team's links.
setInterval(() => {
  const lines = $$("#hexEdges line[data-a]");
  if (!lines.length || view !== "hive") return;
  const l = lines[Math.floor(Math.random() * lines.length)];
  const [a, b] = Math.random() < 0.5 ? [l.dataset.a, l.dataset.b] : [l.dataset.b, l.dataset.a];
  bead(a, b, { color: "rgba(200,180,255,.9)", dur: 2200, size: 3, live: false });
}, 1300);

function renderStatusLine() {
  const on = agents.filter((a) => ["ready", "working"].includes(a.status)).length;
  const working = agents.filter((a) => a.status === "working");
  $("#hiveStatus span").textContent = `${working.length ? `${working.length} working` : "Ready"} · ${on} AIs on`;
  $("#hiveStatus").classList.toggle("busy", working.length > 0);
}

$("#assignJobs").onclick = async () => {
  try {
    await api(`/api/projects/${currentPid}/assign-jobs`, { method: "POST" });
    toast("The bosses are handing out jobs ⚡");
  } catch (e) {
    fail(e);
  }
};

// ---------- AI drawer: private chat + settings
let drawerAgent = null; // agent id, or "new"
function openDrawer(a, tab = "chat") {
  drawerAgent = a ? a.id : "new";
  const isNew = !a;
  $("#dvJob").parentElement.hidden = isNew;
  $('[data-dtab="chat"]').hidden = isNew;
  fillAgentForm(a);
  refreshDrawerHead();
  dtab(isNew ? "settings" : tab);
  if (!isNew) loadDm();
  $("#drawer").classList.add("open");
  $("#drawer").setAttribute("aria-hidden", "false");
}
function closeDrawer() {
  drawerAgent = null;
  $("#drawer").classList.remove("open");
  $("#drawer").setAttribute("aria-hidden", "true");
}
$("#drawerClose").onclick = closeDrawer;
addEventListener("keydown", (e) => e.key === "Escape" && !$("dialog[open]") && closeDrawer());
function dtab(name) {
  $$("[data-dtab]").forEach((b) => b.classList.toggle("active", b.dataset.dtab === name));
  $("#dtab-chat").hidden = name !== "chat";
  $("#dtab-settings").hidden = name !== "settings";
}
$$("[data-dtab]").forEach((b) => (b.onclick = () => dtab(b.dataset.dtab)));

function refreshDrawerHead() {
  const a = agents.find((x) => x.id === drawerAgent);
  const d = $("#drawer");
  if (!a) {
    d.style.setProperty("--c", "#b48cff");
    $("#dvNum").textContent = "+";
    $("#dvName").textContent = "Add an AI to the hive";
    $("#dvStatus").textContent = "Free picks: OpenRouter free models, Mistral, Gemini, Groq, Cerebras, Pollinations, Ollama, Gemini CLI, Qwen Code.";
    d.classList.remove("working");
    return;
  }
  d.style.setProperty("--c", a.color);
  $("#dvNum").textContent = a.num;
  $("#dvName").innerHTML = `${esc(a.name)} <span class="hint">· ${esc(a.role)}${a.boss ? ` · Boss ${a.boss}` : ""}</span>`;
  $("#dvStatus").innerHTML = `<i class="dot ${a.status}"></i> ${esc(STATUS[a.status])}${a.activity ? ` · ${esc(a.activity)}` : ""}${a.statusReason ? " · " + esc(a.statusReason) : ""}${a.activeModel ? ` · <code>${esc(a.activeModel)}</code>` : ""}`;
  if (document.activeElement !== $("#dvJob")) $("#dvJob").value = jobOf(a);
  d.classList.toggle("working", a.status === "working");
  $("#dmThinking").innerHTML = a.status === "working" ? `<span>${esc(a.name)} is thinking <i></i><i></i><i></i></span>` : "";
}
$("#dvJob").onchange = async () => {
  const a = agents.find((x) => x.id === drawerAgent);
  if (!a) return;
  const jobs = { ...(project()?.jobs ?? {}) };
  const v = $("#dvJob").value.trim();
  if (v) jobs[a.num] = v;
  else delete jobs[a.num];
  try {
    await api(`/api/projects/${currentPid}/jobs`, { method: "PUT", body: { jobs } });
    toast(v ? `${a.name}'s job: ${v}` : `${a.name} has no job now`);
  } catch (e) {
    fail(e);
  }
};

const dmThread = () => `dm-${drawerAgent}`;
async function loadDm() {
  const a = agents.find((x) => x.id === drawerAgent);
  const log = await api(`/api/projects/${currentPid}/chat?thread=${encodeURIComponent(dmThread())}`);
  const box = $("#dmChat");
  box.innerHTML = log.length ? "" : `<p class="hint">A private line to ${esc(a?.name ?? "this AI")}. Nobody else sees it.</p>`;
  for (const e of log) box.append(chatEntry(e, dmThread()));
  box.scrollTop = box.scrollHeight;
}
async function sendDm() {
  const message = $("#dmInput").value.trim();
  if (!message || !drawerAgent || drawerAgent === "new") return;
  $("#dmInput").value = "";
  try {
    await api(`/api/projects/${currentPid}/dm/${drawerAgent}`, { method: "POST", body: { message } });
  } catch (e) {
    fail(e);
  }
}
$("#dmSend").onclick = sendDm;
$("#dmInput").addEventListener("keydown", (e) => e.key === "Enter" && !e.shiftKey && (e.preventDefault(), sendDm()));
$("#dmClear").onclick = () => confirm("Clear this private chat?") && api(`/api/projects/${currentPid}/chat/clear`, { method: "POST", body: { thread: dmThread() } });

// Agent settings form
function showProviderFields(provider) {
  $$("#agentForm [data-for]").forEach((d) => (d.hidden = !d.dataset.for.split(" ").includes(provider)));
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
  if (!keepIdentity) f.elements.dailyLimit.value = p.dailyLimit || "";
  if (!keepIdentity) f.elements.name.value = p.label.split(" (")[0];
  $("#agHelp").innerHTML = `${esc(p.help ?? "")}${p.link ? ` <a href="${esc(p.link)}" target="_blank" rel="noopener">Set it up ↗</a>` : ""}`;
  showProviderFields(p.provider);
}
function fillAgentForm(a) {
  const f = $("#agentForm");
  f.elements.preset.innerHTML = Object.entries(presets).map(([k, p]) => `<option value="${k}">${esc(p.label)}</option>`).join("");
  $("#agKey").value = "";
  if (!a) {
    f.elements.preset.value = "openrouter";
    fillFromPreset("openrouter");
    f.elements.role.value = "Builder";
    f.elements.lead.value = "2";
    f.elements.color.value = "#8fb3ff";
    f.elements.enabled.checked = true;
    f.elements.backup.checked = false;
    f.elements.autopilot.checked = false;
    f.elements.effort.value = "medium";
    f.elements.dailyLimit.value = presets.openrouter?.dailyLimit ?? "";
    $("#agUsage").textContent = "";
  } else {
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
    f.elements.dailyLimit.value = a.dailyLimit || "";
    renderAgentUsage();
    f.dataset.provider = a.provider;
    showProviderFields(a.provider);
  }
  $$("#agentForm [data-worker]").forEach((d) => (d.hidden = !!a?.boss));
  $("#agDelete").hidden = !a || !!a.boss;
}
$("#agentForm").elements.preset.onchange = (e) => fillFromPreset(e.target.value, drawerAgent !== "new");
$("#agDelete").onclick = async () => {
  const a = agents.find((x) => x.id === drawerAgent);
  if (!a || !confirm(`Remove @${a.num} ${a.name} from the hive?`)) return;
  await api(`/api/agents/${a.id}`, { method: "DELETE" }).catch(fail);
  closeDrawer();
};
$("#agentForm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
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
    dailyLimit: Math.max(0, Math.round(Number(f.elements.dailyLimit.value) || 0)),
  };
  try {
    const key = $("#agKey").value.trim();
    if (key && fields.apiKeyEnv) await api("/api/keys", { method: "POST", body: { name: fields.apiKeyEnv, value: key } });
    if (drawerAgent !== "new") {
      await api(`/api/agents/${drawerAgent}`, { method: "PATCH", body: fields });
      toast(`Saved ${fields.name}`);
    } else {
      const made = await api("/api/agents", { method: "POST", body: { preset: fields.preset, fields } });
      toast(`Welcome to the hive, ${made.name} ✨`);
      closeDrawer();
    }
    $("#agKey").value = "";
    loadAgents();
  } catch (err) {
    fail(err);
  }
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
  await api(`/api/projects/${editingProject.id}`, { method: "DELETE" }).catch(fail);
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
    fail(err);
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
  const done = rm.tasks.filter((t) => t.status === "done").length;
  $("#rmProgress").style.width = rm.tasks.length ? `${(100 * (done + (doing >= 0 ? 0.5 : 0))) / rm.tasks.length}%` : "0";
  $("#rmCurrent").textContent =
    rm.state === "planning" ? "The bosses are discussing a plan…" : doing >= 0 ? `Task ${doing + 1} of ${rm.tasks.length}: ${rm.tasks[doing].title}` : rm.tasks.length ? `${done} of ${rm.tasks.length} done` : "No roadmap yet. Describe what you want and press ✦ Discuss + build.";
  $("#roadmap").innerHTML = rm.tasks.map((t, i) => `<li class="t-${t.status}" style="--i:${i}" title="${esc(t.result)}">${esc(t.title)}</li>`).join("");
  const running = ["running", "planning"].includes(rm.state);
  $("#rmPause").hidden = !running;
  $("#rmPause").classList.toggle("on", rm.pauseAfter);
  $("#rmPause").textContent = rm.pauseAfter ? "Will pause after this task ✓" : "Pause after this task";
  $("#rmCancel").hidden = !running;
  $("#rmResume").hidden = running || !rm.tasks.some((t) => t.status !== "done");
  $("#rmResume").textContent = rm.state === "ready" ? "Start" : "Resume";
}
$("#rmPause").onclick = () => api(`/api/projects/${currentPid}/pause-after`, { method: "POST", body: { on: !project().roadmap.pauseAfter } }).catch(fail);
$("#rmResume").onclick = () => api(`/api/projects/${currentPid}/resume`, { method: "POST" }).catch(fail);
$("#rmCancel").onclick = () => confirm("Stop the hive now? Running AIs are interrupted.") && api(`/api/projects/${currentPid}/cancel`, { method: "POST" }).catch(fail);

// ---------- Chat entries (team, private, side chats)
function chatEntry(e, thread = "team") {
  const d = document.createElement("div");
  if (e.kind === "delegate") {
    d.className = "chip";
    const from = e.from === "hive" ? "hive" : byNum(e.from)?.name ?? "@" + e.from;
    d.textContent = `${from} → ${byNum(e.to)?.name ?? "@" + e.to}: ${e.text}`;
    d.title = e.text;
    return d;
  }
  if (e.kind === "system") {
    d.className = "sys";
    d.textContent = `${typeof e.from === "number" ? (byNum(e.from)?.name ?? "@" + e.from) + " " : ""}${e.text}`;
    return d;
  }
  if (e.kind === "skill") {
    d.className = "skillmsg";
    d.textContent = e.text;
    return d;
  }
  const a = byNum(e.from);
  const mine = e.from === "you";
  d.className = `msg ${e.kind === "comment" ? "comment" : mine ? "user" : "bot"} ${e.kind === "error" ? "err" : ""}`;
  if (a || e.from === "hive" || e.kind === "comment") {
    if (a) d.style.setProperty("--c", a.color);
    const h = document.createElement("div");
    h.className = "from";
    h.textContent = e.kind === "comment" ? "💬 your comment" : a ? `@${a.num} ${a.name}${a.boss ? ` · Boss ${a.boss}` : ""}${e.to && byNum(e.to) ? ` → ${byNum(e.to).name}` : ""}` : "hive";
    d.append(h);
  }
  const body = document.createElement("div");
  body.textContent = (e.kind === "error" ? "⚠ " : "") + e.text;
  d.append(body);
  if (mine && e.toList) {
    const to = document.createElement("div");
    to.className = "to";
    to.textContent = "to: " + (e.toList === "all" ? "all" : e.toList.map((n) => byNum(n)?.name ?? "@" + n).join(", "));
    d.append(to);
  }
  if (a && e.kind === "msg") {
    const acts = document.createElement("div");
    acts.className = "acts";
    const like = document.createElement("button");
    like.textContent = "👍";
    like.title = "Good answer (saved to the Mini Brain)";
    like.onclick = async () => {
      like.classList.add("liked");
      acts.classList.add("done");
      await api("/api/mini", { method: "POST", body: { text: `👍 The user liked ${a.name}'s answer: "${clip(e.text, 140)}"`, tag: "praise" } }).catch(fail);
      toast(`Told the hive you liked ${a.name}'s answer`);
    };
    const crit = document.createElement("button");
    crit.textContent = "✎ Critique";
    crit.title = "Say what should change. The hive learns it as a skill.";
    crit.onclick = () => openCritique(e, thread);
    acts.append(like, crit);
    d.append(acts);
  }
  return d;
}

// ---------- Team chat, with a "To:" picker so only the chosen AIs answer
let toSel = new Set(JSON.parse(localStorage.getItem("hive.to") || "[]")); // empty = Boss 1, "all" = everyone
function renderTo() {
  const box = $("#toPicker");
  const chips = [`<button data-to="all" class="${toSel.has("all") ? "on" : ""}" style="--c:#ffc94a">All</button>`];
  for (const a of agents) {
    const on = toSel.has(a.num) || (!toSel.size && a.boss === 1);
    chips.push(`<button data-to="${a.num}" class="${on ? "on" : ""}" style="--c:${esc(a.color)}" title="@${a.num} ${esc(a.role)}">${esc(a.name)}</button>`);
  }
  box.innerHTML = chips.join("");
  $$("button", box).forEach(
    (b) =>
      (b.onclick = () => {
        const v = b.dataset.to === "all" ? "all" : Number(b.dataset.to);
        if (v === "all") toSel = toSel.has("all") ? new Set() : new Set(["all"]);
        else {
          toSel.delete("all");
          if (!toSel.size && byNum(v)?.boss === 1) toSel.add(v); // first click on the default keeps Boss 1 explicitly
          toSel.has(v) ? toSel.delete(v) : toSel.add(v);
        }
        localStorage.setItem("hive.to", JSON.stringify([...toSel]));
        renderTo();
      }),
  );
  const names = toSel.has("all") ? "everyone" : toSel.size ? [...toSel].map((n) => byNum(n)?.name).filter(Boolean).join(", ") : agents.find((a) => a.boss === 1)?.name ?? "Boss 1";
  $("#chatInput").placeholder = `Message ${names}…`;
}
function renderThinking() {
  if (!$("#ctab-huddle").hidden) renderHuddlePicker();
  $("#thinking").innerHTML = $("#huddleThinking").innerHTML = agents
    .filter((a) => a.status === "working")
    .map((a) => `<span style="color:${esc(a.color)}">${esc(a.name)} <i></i><i></i><i></i></span>`)
    .join("");
}
async function loadChat() {
  const log = await api(`/api/projects/${currentPid}/chat`);
  const box = $("#chat");
  box.innerHTML = log.length ? "" : '<p class="hint">Say hi to the hive. Pick who should answer in <b>To:</b>. ✦ Discuss + build gets the bosses to plan a roadmap, give everyone a job, and build it.</p>';
  for (const e of log) box.append(chatEntry(e));
  box.scrollTop = box.scrollHeight;
}
function appendTo(box, e, thread) {
  box.querySelector(":scope > .hint")?.remove();
  box.append(chatEntry(e, thread));
  box.scrollTop = box.scrollHeight;
}
async function send(kind) {
  const message = $("#chatInput").value.trim();
  if (!message) return;
  $("#chatInput").value = "";
  const to = toSel.has("all") ? "all" : [...toSel];
  try {
    await api(`/api/projects/${currentPid}/${kind}`, { method: "POST", body: { message, to } });
  } catch (err) {
    fail(err);
  }
}
$("#chatSend").onclick = () => send("chat");
$("#chatBuild").onclick = () => send("build");
$("#chatInput").addEventListener("keydown", (e) => e.key === "Enter" && !e.shiftKey && (e.preventDefault(), send("chat")));
$("#chatClear").onclick = () => {
  const thread = !$("#ctab-side").hidden && sideOpen ? sideOpen : !$("#ctab-huddle").hidden ? "huddle" : "team";
  if (confirm(thread === "team" ? "Clear this project's team chat?" : thread === "huddle" ? "Clear the huddle?" : "Clear this side chat?")) api(`/api/projects/${currentPid}/chat/clear`, { method: "POST", body: { thread } }).catch(fail);
};
$$("[data-ctab]").forEach(
  (b) =>
    (b.onclick = () => {
      $$("[data-ctab]").forEach((x) => x.classList.toggle("active", x === b));
      for (const k of ["team", "huddle", "side"]) $(`#ctab-${k}`).hidden = b.dataset.ctab !== k;
      if (b.dataset.ctab === "side") loadSideChats();
      if (b.dataset.ctab === "huddle") (renderHuddlePicker(), loadHuddle());
    }),
);

// ---------- Huddle: the AIs talk to each other as a group, in turns
let huddleSel = null; // null = everyone who's ready
let huddleLast = null;
function renderHuddlePicker() {
  const box = $("#huddlePicker");
  const ready = agents.filter((a) => ["ready", "working"].includes(a.status));
  const on = (a) => (huddleSel ? huddleSel.has(a.num) : ready.includes(a)) || a.boss === 1;
  box.innerHTML = agents
    .map((a) => `<button data-n="${a.num}" class="${on(a) ? "on" : ""}" style="--c:${esc(a.color)}" ${["ready", "working"].includes(a.status) ? "" : 'disabled title="not available"'}>${esc(a.name)}</button>`)
    .join("");
  $$("button", box).forEach(
    (b) =>
      (b.onclick = () => {
        const n = Number(b.dataset.n);
        huddleSel ??= new Set(ready.map((a) => a.num));
        huddleSel.has(n) ? huddleSel.delete(n) : huddleSel.add(n);
        renderHuddlePicker();
      }),
  );
}
async function loadHuddle() {
  const log = await api(`/api/projects/${currentPid}/chat?thread=huddle`);
  const box = $("#huddleChat");
  box.innerHTML = log.length ? "" : '<p class="hint">A huddle is a group chat where the AIs talk to <b>each other</b>: give a topic, pick who joins, and they take turns building on each other\'s ideas. Boss 1 sums it up in the team chat at the end.</p>';
  for (const e of log) box.append(chatEntry(e, "huddle"));
  box.scrollTop = box.scrollHeight;
}
$("#huddleStart").onclick = async () => {
  const topic = $("#huddleTopic").value.trim();
  if (!topic) return toast("Give the huddle a topic first.");
  const ready = agents.filter((a) => ["ready", "working"].includes(a.status)).map((a) => a.num);
  try {
    await api(`/api/projects/${currentPid}/huddle`, { method: "POST", body: { topic, with: huddleSel ? [...huddleSel] : ready, rounds: Number($("#huddleRounds").value) } });
    $("#huddleTopic").value = "";
  } catch (e) {
    fail(e);
  }
};
$("#huddleStop").onclick = () => api(`/api/projects/${currentPid}/cancel`, { method: "POST" }).catch(fail);
function huddleState(running) {
  $("#huddleLive").hidden = !running;
  $("#huddleStop").hidden = !running;
  $("#huddleStart").disabled = running;
}

// ---------- Side chats: private AI-to-AI conversations the user can read and comment on
let sideOpen = null;
let sideThreads = [];
async function loadSideChats() {
  sideThreads = await api(`/api/projects/${currentPid}/threads`).catch(() => []);
  $("#sideCount").textContent = sideThreads.length || "";
  if (sideOpen) return openSide(sideOpen);
  $("#sideList").hidden = false;
  $("#sideThread").hidden = true;
  $("#sideList").innerHTML =
    sideThreads
      .map((t, i) => {
        const a = byNum(t.a), b = byNum(t.b);
        return `<li data-thread="${t.thread}" style="--i:${i}"><span class="pair"><span style="color:${esc(a?.color)}">${esc(a?.name ?? "@" + t.a)}</span><i>⇄</i><span style="color:${esc(b?.color)}">${esc(b?.name ?? "@" + t.b)}</span></span> <span class="hint">· ${t.count} messages</span><small>${esc(t.last)}</small></li>`;
      })
      .join("") || '<li class="hint">No side chats yet. When an AI needs to clarify something with a teammate, it shows up here.</li>';
  $$("#sideList li[data-thread]").forEach((li) => (li.onclick = () => openSide(li.dataset.thread)));
}
async function openSide(thread) {
  sideOpen = thread;
  const [, x, y] = thread.match(/^pair-(\d+)-(\d+)$/);
  $("#sideTitle").textContent = `${byNum(x)?.name ?? "@" + x} ⇄ ${byNum(y)?.name ?? "@" + y}`;
  $("#sideList").hidden = true;
  $("#sideThread").hidden = false;
  const log = await api(`/api/projects/${currentPid}/chat?thread=${thread}`);
  const box = $("#sideChat");
  box.innerHTML = "";
  for (const e of log) box.append(chatEntry(e, thread));
  box.scrollTop = box.scrollHeight;
}
$("#sideBack").onclick = () => {
  sideOpen = null;
  loadSideChats();
};
async function sendComment() {
  const text = $("#sideInput").value.trim();
  if (!text || !sideOpen) return;
  $("#sideInput").value = "";
  await api(`/api/projects/${currentPid}/comment`, { method: "POST", body: { thread: sideOpen, text } }).catch(fail);
}
$("#sideSend").onclick = sendComment;
$("#sideInput").addEventListener("keydown", (e) => e.key === "Enter" && !e.shiftKey && (e.preventDefault(), sendComment()));

// ---------- Critique → skill
let critiqueTarget = null;
function openCritique(entry, thread) {
  critiqueTarget = { entry, thread };
  const a = byNum(entry.from);
  $("#crWho").textContent = a ? `· ${a.name}` : "";
  $("#crQuote").textContent = clip(entry.text, 600);
  $("#critiqueForm").elements.text.value = "";
  $("#critiqueDialog").showModal();
}
$("#critiqueDialog").addEventListener("close", async () => {
  if ($("#critiqueDialog").returnValue !== "send" || !critiqueTarget) return;
  const text = $("#critiqueForm").elements.text.value.trim();
  if (!text) return;
  try {
    await api(`/api/projects/${currentPid}/critique`, { method: "POST", body: { thread: critiqueTarget.thread, entryId: critiqueTarget.entry.id, text } });
    toast("Teaching the hive… a new skill is being written");
  } catch (e) {
    fail(e);
  }
});

// ---------- Live events
function feed(html) {
  const li = document.createElement("li");
  li.innerHTML = `<span>${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>${html}`;
  $("#feed").prepend(li);
  while ($("#feed").children.length > 30) $("#feed").lastChild.remove();
}
let agentsTimer;
const refreshAgents = () => {
  clearTimeout(agentsTimer);
  agentsTimer = setTimeout(loadAgents, 120);
};
let live = false;
let usageTimer;
function startEvents() {
  const es = new EventSource("/api/events");
  setTimeout(() => (live = true), 800); // the server replays recent events on connect
  es.onmessage = (m) => live && onEvent(JSON.parse(m.data));
}
const name = (n) => (n === "hive" ? "hive" : n === "you" ? "you" : byNum(n)?.name ?? "@" + n);
function onEvent(ev) {
  switch (ev.type) {
    case "agent.status":
    case "agents.change":
      refreshAgents();
      break;
    case "chat.add": {
      if (ev.project !== currentPid) break;
      const thread = ev.thread || "team";
      const e = ev.entry;
      if (thread === "team") {
        appendTo($("#chat"), e, "team");
        if (e.kind === "delegate") {
          bead(e.from === "hive" ? agents.find((a) => a.boss === 1)?.num : e.from, e.to, { color: "#5ee7ff" });
          feed(`<b>${esc(name(e.from))}</b> → <b>${esc(name(e.to))}</b>: ${esc(clip(e.text, 100))}`);
        }
      } else if (thread === "huddle") {
        appendTo($("#huddleChat"), e, thread);
        if (typeof e.from === "number" && e.kind === "msg") {
          if (huddleLast && huddleLast !== e.from) bead(e.from, huddleLast, { color: "#7dffb5", dur: 1200 });
          huddleLast = e.from;
          feed(`🗣 <b>${esc(name(e.from))}</b>: ${esc(clip(e.text, 90))}`);
        }
      } else if (drawerAgent && thread === dmThread()) appendTo($("#dmChat"), e, thread);
      else if (thread.startsWith("pair-")) {
        if (typeof e.from === "number" && e.to) {
          bead(e.from, e.to, { color: "#ffc94a", dur: 1400 });
          feed(`💬 <b>${esc(name(e.from))}</b> → <b>${esc(name(e.to))}</b>: ${esc(clip(e.text, 90))}`);
        }
        if (sideOpen === thread) appendTo($("#sideChat"), e, thread);
        else loadSideChats();
      }
      break;
    }
    case "chat.clear":
      if (ev.project !== currentPid) break;
      if ((ev.thread || "team") === "team") loadChat();
      else if (ev.thread === "huddle") loadHuddle();
      else if (drawerAgent && ev.thread === dmThread()) loadDm();
      else loadSideChats();
      break;
    case "usage.change":
      clearTimeout(usageTimer);
      usageTimer = setTimeout(() => loadUsage(true), 400);
      break;
    case "huddle.state":
      if (ev.project === currentPid) huddleState(ev.running);
      if (!ev.running) huddleLast = null;
      break;
    case "roadmap.change":
    case "projects.change":
      loadProjects();
      break;
    case "agent.tool":
      feed(`🔌 <b>${esc(agents.find((a) => a.id === ev.agent)?.name ?? "")}</b> used <code>${esc(ev.tool)}</code>`);
      break;
    case "project.file":
      feed(`📄 <b>${esc(ev.author)}</b> wrote <i>${esc(ev.path)}</i>`);
      break;
    case "brain.write":
      feed(`🧠 <b>${esc(ev.author)}</b> ${ev.mode === "append" ? "added to" : "wrote"} <i>${esc(ev.path)}</i>`);
      brainChanged(ev.path);
      break;
    case "brain.delete":
      brainChanged();
      break;
    case "mini.add":
      feed(`💭 <b>${esc(ev.entry.author)}</b>: ${esc(clip(ev.entry.text, 100))}`);
      if (view === "mini") loadMini();
      break;
    case "mini.remove":
    case "mini.clear":
      if (view === "mini") loadMini();
      break;
    case "mini.focus":
      $("#focusText").textContent = ev.focus || "no focus set";
      feed(`🎯 focus → ${esc(ev.focus)}`);
      break;
    case "inbox.add":
    case "inbox.update":
    case "inbox.remove":
      refreshBadges();
      if (view === "inbox") loadInbox();
      break;
    case "skill.learned":
      toast(`New skill learned: ${ev.name}`, "skill");
      freshSkill = ev.path;
      if (view === "addons") loadAddons();
      break;
    case "skills.change":
      if (view === "addons") loadAddons();
      break;
    case "plugin.connected":
      toast(`🔌 ${ev.name} connected (${ev.tools} tools)`);
      break;
    case "plugin.error":
      toast(`🔌 ${ev.name} failed: ${ev.error}`, "err");
      break;
    case "plugins.change":
      if (view === "addons") loadAddons();
      break;
  }
}

async function refreshBadges() {
  const items = await api("/api/inbox").catch(() => []);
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
  const base = { title: $("#inTitle").value.trim(), url: $("#inUrl").value.trim(), assignedTo: $("#inBoss").value, mode: $("#inMode").value, processNow: $("#inNow").checked };
  const text = $("#inText").value.trim();
  try {
    if (pending.length) {
      for (const f of pending) await api("/api/inbox", { method: "POST", body: { ...base, title: base.title || f.name, instructions: text, filename: f.name, dataBase64: await toBase64(f) } });
    } else if (text || base.url) await api("/api/inbox", { method: "POST", body: { ...base, text } });
    else return toast("Add some text, a link or a file first.");
    toast("Sent to the hive, and filed in the Main Brain 🧠");
    pending = [];
    $("#pendingFiles").textContent = "";
    $("#inText").value = $("#inTitle").value = $("#inUrl").value = "";
    loadInbox();
  } catch (err) {
    fail(err);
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
        (i, k) => `<li style="--i:${k}"><span>${icons[i.kind] || "📦"}</span>
      <div class="grow"><b>${esc(i.title)}</b> <span class="badge ${i.status}">${i.status}</span>
        <small>${esc(i.mode)} · ${esc(agentLabel(i.assignedTo))} · ${new Date(i.at).toLocaleString()}</small>
        ${i.result ? `<small>✅ ${esc(clip(i.result, 200))}</small>` : ""}</div>
      <select data-boss="${i.id}">${agentOptions(i.assignedTo)}</select>
      <button data-run="${i.id}">${i.status === "done" ? "Redo" : "Process"}</button>
      <button data-del="${i.id}" class="danger">✕</button></li>`,
      )
      .join("") || '<li class="hint">Nothing yet. Feed the hive above.</li>';
  $$("#inboxList [data-run]").forEach((b) => (b.onclick = () => api(`/api/inbox/${b.dataset.run}/process`, { method: "POST", body: { agent: $(`[data-boss="${b.dataset.run}"]`).value } }).catch(fail)));
  $$("#inboxList [data-del]").forEach((b) => (b.onclick = async () => (await api(`/api/inbox/${b.dataset.del}`, { method: "DELETE" }), loadInbox())));
  refreshBadges();
}

// ---------- Main Brain: the galaxy
let galaxy = null;
let notes = [];
let knownNotes = new Set();
let current = null;
let noteEditing = false;

function openBrain() {
  if (!galaxy) {
    galaxy = createGalaxy($("#galaxy"), { onPick: (id) => openNote(id) });
    buildGalaxySettings();
  }
  galaxy.start();
  loadBrain();
}
document.addEventListener("visibilitychange", () => {
  if (!galaxy || view !== "brain") return;
  if (document.hidden && galaxy.settings().saveGpu) galaxy.stop();
  else if (!document.hidden) galaxy.start();
});
let brainTimer;
function brainChanged(path) {
  if (!galaxy || view !== "brain") return;
  clearTimeout(brainTimer);
  brainTimer = setTimeout(async () => {
    await loadBrain();
    if (path && knownNotes.has(path)) galaxy.birth(path);
  }, 250);
}

function renderMarkdown(md) {
  const names = new Set(notes.map((n) => n.path.replace(/\.md$/, "").split("/").pop().toLowerCase()));
  let html = "", inCode = false, inList = false;
  for (let line of esc(md).split("\n")) {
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
      .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, (_, t, alias) => `<a class="wl ${names.has(t.trim().split("/").pop().toLowerCase()) ? "" : "missing"}" data-note="${t.trim()}">${alias || t}</a>`)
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
  const [data, graph] = await Promise.all([api("/api/brain"), api("/api/brain/graph")]);
  notes = data.notes;
  knownNotes = new Set(notes.map((n) => n.path));
  $("#vaultPath").textContent = `Vault: ${data.vault} (open this folder in Obsidian too)`;
  const stats = galaxy.setData(graph);
  $("#galaxyStats").textContent = `${stats.notes} notes · ${stats.links} links`;
  const shown = q ? await api("/api/brain/search?q=" + encodeURIComponent(q)) : notes;
  $("#noteList").innerHTML = shown
    .map((n) => {
      const parts = n.path.replace(/\.md$/, "").split("/");
      const leaf = parts.pop();
      return `<li data-path="${esc(n.path)}" class="${current?.path === n.path ? "active" : ""}">${parts.length ? `<span class="folder">${esc(parts.join("/"))}/</span>` : ""}${esc(leaf)}${n.snippet ? `<small>${esc(n.snippet)}</small>` : ""}</li>`;
    })
    .join("");
  $$("#noteList li").forEach((li) => (li.onclick = () => openNote(li.dataset.path)));
}
async function openNote(path) {
  try {
    current = await api("/api/brain/note?path=" + encodeURIComponent(path));
    setEditing(false);
  } catch {
    current = { path: path.endsWith(".md") ? path : path + ".md", content: `# ${path.replace(/\.md$/, "")}\n\n`, backlinks: [] };
    setEditing(true);
  }
  $("#reader").hidden = false;
  galaxy?.select(current.path);
  $("#notePath").value = current.path;
  $("#noteEdit").value = current.content;
  $("#noteView").innerHTML = renderMarkdown(current.content);
  $("#backlinks").textContent = current.backlinks?.length ? "Linked from: " + current.backlinks.join(", ") : "";
  $$("#noteView a.wl").forEach(
    (a) =>
      (a.onclick = () => {
        const target = notes.find((n) => n.path.replace(/\.md$/, "").split("/").pop().toLowerCase() === a.dataset.note.split("/").pop().toLowerCase());
        openNote(target ? target.path : a.dataset.note);
      }),
  );
  $$("#noteList li").forEach((li) => li.classList.toggle("active", li.dataset.path === current.path));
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
  try {
    const r = await api("/api/brain/note", { method: "PUT", body: { path: $("#notePath").value, content: $("#noteEdit").value } });
    setEditing(false);
    await loadBrain();
    openNote(r.path);
    galaxy.birth(r.path);
  } catch (e) {
    fail(e);
  }
};
$("#deleteNote").onclick = async () => {
  if (!current || !confirm(`Delete ${current.path} from the Main Brain?`)) return;
  await api("/api/brain/note?path=" + encodeURIComponent(current.path), { method: "DELETE" }).catch(fail);
  current = null;
  $("#reader").hidden = true;
  loadBrain();
};
$("#closeReader").onclick = () => {
  $("#reader").hidden = true;
  current = null;
  galaxy?.select(null);
};
$("#newNote").onclick = () => {
  const n = prompt("New note name (folders allowed, e.g. Topics/Bees)");
  if (n) openNote(n);
};
let searchTimer;
$("#brainSearch").oninput = () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadBrain, 250);
};

// Galaxy settings panel
const SWATCH = { violet: "#b48cff", white: "#ffffff", mint: "#7dffb5", cyan: "#5ee7ff", honey: "#ffc94a" };
function buildGalaxySettings() {
  const P = $("#galaxySettings");
  const st = galaxy.settings();
  P.innerHTML = "<h3>Galaxy</h3>";
  const row = (label, el) => {
    const d = document.createElement("div");
    d.className = "gs-row";
    d.innerHTML = `<span>${label}</span>`;
    d.append(el);
    P.append(d);
  };
  const sw = document.createElement("div");
  sw.className = "swatches";
  for (const [k, v] of Object.entries(SWATCH)) {
    const b = document.createElement("button");
    b.style.background = v;
    b.style.color = v;
    b.title = k;
    b.className = st.color === k ? "on" : "";
    b.onclick = () => {
      galaxy.set("color", k);
      $$("button", sw).forEach((x) => (x.className = ""));
      b.className = "on";
    };
    sw.append(b);
  }
  row("Color", sw);
  for (const [k, l, max, step] of [["glow", "Glow", 1, 0.01], ["glowSize", "Glow size", 1, 0.01], ["nodeSize", "Node size", 1, 0.01], ["links", "Links", 1, 0.01], ["rings", "Rings", 6, 1], ["beads", "Light beads", 1, 0.01], ["beadSpeed", "Bead speed", 1, 0.01], ["spin", "Spin", 1, 0.01]]) {
    const i = document.createElement("input");
    Object.assign(i, { type: "range", min: 0, max, step, value: st[k] });
    i.oninput = () => galaxy.set(k, Number(i.value));
    row(l, i);
  }
  for (const [k, l] of [["comets", "Comets"], ["pulse", "Pulse"], ["stars", "Stars"], ["folderNames", "Folder names"], ["saveGpu", "Save GPU in background"]]) {
    const i = document.createElement("input");
    i.type = "checkbox";
    i.checked = st[k];
    i.onchange = () => galaxy.set(k, i.checked);
    row(l, i);
  }
  const q = document.createElement("div");
  q.className = "seg";
  for (const v of ["fast", "high"]) {
    const b = document.createElement("button");
    b.textContent = v === "fast" ? "Fast" : "High";
    b.className = st.quality === v ? "on" : "";
    b.onclick = () => {
      galaxy.set("quality", v);
      $$("button", q).forEach((x) => (x.className = ""));
      b.className = "on";
    };
    q.append(b);
  }
  row("Quality", q);
  const reset = document.createElement("button");
  reset.textContent = "Reset to default";
  reset.onclick = () => {
    galaxy.reset();
    buildGalaxySettings();
  };
  P.append(reset);
}
$("#galaxyGear").onclick = () => ($("#galaxySettings").hidden = !$("#galaxySettings").hidden);

// ---------- Mini Brain
async function loadMini() {
  const m = await api("/api/mini");
  $("#focusInput").value = m.focus;
  $("#focusText").textContent = m.focus || "no focus set";
  $("#miniList").innerHTML =
    m.entries
      .slice()
      .reverse()
      .map(
        (e, i) => `<li style="--i:${Math.min(i, 20)}"><div class="grow"><b>${esc(e.author)}</b> <span class="badge">${esc(e.tag)}</span> ${esc(e.text)}<small>${new Date(e.at).toLocaleString()}</small></div>
        <button data-promote="${e.id}" title="Save permanently into the Main Brain">→ Main Brain</button>
        <button data-forget="${e.id}" class="danger">✕</button></li>`,
      )
      .join("") || '<li class="hint">Empty. Thoughts from you and the AIs show up here.</li>';
  $$("#miniList [data-promote]").forEach(
    (b) =>
      (b.onclick = async () => {
        const note = prompt("Append to which Main Brain note?", "Mini Brain");
        if (!note) return;
        await api(`/api/mini/${b.dataset.promote}/promote`, { method: "POST", body: { note } }).catch(fail);
        toast(`Saved into ${note} 🧠`);
      }),
  );
  $$("#miniList [data-forget]").forEach((b) => (b.onclick = () => api(`/api/mini/${b.dataset.forget}`, { method: "DELETE" }).catch(fail)));
}
$("#focusSave").onclick = () => api("/api/mini/focus", { method: "PUT", body: { focus: $("#focusInput").value } }).then(() => toast("Focus set 🎯"), fail);
$("#miniAdd").onclick = async () => {
  const text = $("#miniInput").value.trim();
  if (!text) return;
  $("#miniInput").value = "";
  await api("/api/mini", { method: "POST", body: { text } }).catch(fail);
};
$("#miniClear").onclick = () => confirm("Clear the whole Mini Brain feed?") && api("/api/mini/clear", { method: "POST" }).catch(fail);

// ---------- Add-ons: skills + plug-ins, shared by every AI
let freshSkill = null;
let editingSkill = null;
async function loadAddons() {
  const [skills, { plugins, presets: pp }] = await Promise.all([api("/api/skills"), api("/api/plugins")]);
  $("#skillList").innerHTML =
    skills
      .map(
        (k, i) => `<li class="${k.enabled ? "" : "off"} ${k.path === freshSkill ? "fresh" : ""}" style="--i:${i}">
        <div class="row between"><b>📘 ${esc(k.name)}</b><span class="badge">${esc(k.appliesTo)}</span></div>
        <p>${esc(k.body)}</p>
        <div class="row"><span class="hint">${k.source === "critique" ? "learned from your critique" : esc(k.source)}</span><span class="spacer"></span>
          <label class="check"><input type="checkbox" data-skill-on="${esc(k.path)}" ${k.enabled ? "checked" : ""}/> on</label>
          <button class="small" data-skill-edit="${i}">Edit</button><button class="small danger" data-skill-del="${esc(k.path)}">✕</button></div></li>`,
      )
      .join("") || '<li class="hint">No skills yet. Press ✎ Critique on any AI answer and the hive learns one.</li>';
  freshSkill = null;
  $$("[data-skill-on]").forEach((c) => (c.onchange = () => api("/api/skills/enabled", { method: "POST", body: { path: c.dataset.skillOn, enabled: c.checked } }).catch(fail)));
  $$("[data-skill-del]").forEach((b) => (b.onclick = () => confirm("Delete this skill?") && api("/api/skills?path=" + encodeURIComponent(b.dataset.skillDel), { method: "DELETE" }).catch(fail)));
  $$("[data-skill-edit]").forEach((b) => (b.onclick = () => openSkill(skills[b.dataset.skillEdit])));

  const installed = new Set(plugins.map((p) => p.name));
  $("#presets").innerHTML = pp
    .map(
      (p, i) => `<div class="addon ${installed.has(p.name) ? "installed" : ""}" style="--i:${i}"><div class="ic">${p.icon ?? "🔌"}</div><b>${esc(p.title ?? p.name)}</b>
      <p>${esc(p.notes)}</p><button data-preset="${i}" ${installed.has(p.name) ? "disabled" : ""}>${installed.has(p.name) ? "Added ✓" : "Add"}</button></div>`,
    )
    .join("");
  $$("#presets [data-preset]").forEach(
    (b) =>
      (b.onclick = async () => {
        b.disabled = true;
        b.textContent = "Connecting…";
        await api("/api/plugins", { method: "POST", body: pp[b.dataset.preset] }).catch(fail);
        loadAddons();
      }),
  );
  $("#pluginList").innerHTML =
    plugins
      .map(
        (p, i) => `<li style="--i:${i}"><div class="grow"><b>🔌 ${esc(p.name)}</b>
        <span class="badge ${p.error ? "err" : p.enabled && p.connected ? "done" : ""}">${p.error ? "error" : !p.enabled ? "off" : p.connected ? `${p.toolCount} tools` : "connecting"}</span>
        <small>${esc(p.transport === "http" ? p.url : `${p.command} ${p.args.join(" ")}`)}</small>
        ${p.error ? `<small style="color:var(--danger)">${esc(p.error)}</small>` : ""}
        ${p.tools.length ? `<small>${esc(p.tools.join(", "))}</small>` : ""}</div>
        <label class="check"><input type="checkbox" data-toggle="${p.id}" ${p.enabled ? "checked" : ""}/> on</label>
        <button data-remove="${p.id}" class="danger">Remove</button></li>`,
      )
      .join("") || '<li class="hint">No plug-ins yet. Add one above.</li>';
  $$("#pluginList [data-toggle]").forEach((c) => (c.onchange = () => api(`/api/plugins/${c.dataset.toggle}/enabled`, { method: "POST", body: { enabled: c.checked } }).catch(fail)));
  $$("#pluginList [data-remove]").forEach((b) => (b.onclick = () => api(`/api/plugins/${b.dataset.remove}`, { method: "DELETE" }).catch(fail)));
}
function openSkill(k) {
  editingSkill = k ?? null;
  const f = $("#skillForm");
  f.elements.name.value = k?.name ?? "";
  f.elements.appliesTo.value = k?.appliesTo ?? "all";
  f.elements.body.value = k?.body ?? "";
  $("#skillDialog").showModal();
}
$("#skillNew").onclick = () => openSkill(null);
$("#skillDialog").addEventListener("close", async () => {
  if ($("#skillDialog").returnValue !== "save") return;
  const f = $("#skillForm");
  await api("/api/skills", { method: "POST", body: { name: f.elements.name.value.trim(), appliesTo: f.elements.appliesTo.value.trim() || "all", body: f.elements.body.value, path: editingSkill?.path } }).catch(fail);
  loadAddons();
});
$("#plTransport").onchange = (e) => {
  const http = e.target.value === "http";
  $("#plUrl").hidden = !http;
  $("#plCommand").hidden = $("#plArgs").hidden = http;
};
$("#plAdd").onclick = async () => {
  const body = { name: $("#plName").value.trim() || "plugin", transport: $("#plTransport").value, command: $("#plCommand").value.trim(), args: $("#plArgs").value.trim(), url: $("#plUrl").value.trim() };
  await api("/api/plugins", { method: "POST", body }).catch(fail);
  loadAddons();
};

// ---------- Boot: the intro plays while the hive loads
const seen = sessionStorage.getItem("hive.intro");
sessionStorage.setItem("hive.intro", "1");
const intro = playIntro($("#intro"), { skip: !!seen || new URLSearchParams(location.search).has("nointro") });
Promise.all([loadAgents(), loadProjects()])
  .then(() => loadUsage())
  .then(startEvents)
  .catch(fail);
refreshBadges();
api("/api/mini").then((m) => ($("#focusText").textContent = m.focus || "no focus set"));
intro.then(() => document.body.classList.add("ready"));
