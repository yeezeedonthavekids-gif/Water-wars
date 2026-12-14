// Hive UI: plain JS, no build step.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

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

// ---------- Bosses
let bosses = [];
let pluginCache = [];
const live = {}; // boss id -> live streaming element

async function loadBosses() {
  bosses = await api("/api/bosses");
  const grid = $("#bossGrid");
  grid.innerHTML = "";
  for (const b of bosses) {
    const el = document.createElement("div");
    el.className = "panel boss";
    el.id = "boss-" + b.id;
    el.style.setProperty("--c", b.color);
    el.innerHTML = `
      <div class="boss-head">
        <span class="dot ${b.status}"></span><span class="name">${esc(b.name)}</span>
        <span class="spacer"></span>
        <select class="mode" title="Work mode">
          ${["learn", "build", "experiment"].map((m) => `<option value="${m}" ${m === b.mode ? "selected" : ""}>${m[0].toUpperCase() + m.slice(1)}</option>`).join("")}
        </select>
        <label class="check" title="Autopilot: pick up new inbox items automatically"><input type="checkbox" class="auto" ${b.autopilot ? "checked" : ""}/> auto</label>
        <button class="settings" title="Settings">⚙</button>
        <button class="reset" title="Start a fresh conversation (brains are kept)">↺</button>
        <span class="persona">${esc(b.persona)} · <i>${esc(b.model)}</i></span>
      </div>
      <div class="chat"></div>
      <div class="composer">
        <textarea rows="2" placeholder="Give ${esc(b.name)} a task, a question, or something to learn…"></textarea>
        <button class="primary send">Send</button>
      </div>`;
    grid.append(el);
    $(".mode", el).onchange = (e) => api(`/api/bosses/${b.id}`, { method: "PATCH", body: { mode: e.target.value } });
    $(".auto", el).onchange = (e) => api(`/api/bosses/${b.id}`, { method: "PATCH", body: { autopilot: e.target.checked } });
    $(".reset", el).onclick = async () => {
      if (!confirm(`Start a new conversation with ${b.name}? The Main and Mini Brain are kept.`)) return;
      await api(`/api/bosses/${b.id}/reset`, { method: "POST" });
      renderHistory(b.id);
    };
    $(".settings", el).onclick = () => openBossSettings(b);
    const ta = $("textarea", el);
    const send = async () => {
      const message = ta.value.trim();
      if (!message) return;
      ta.value = "";
      appendMsg(b.id, "user", message);
      await api(`/api/bosses/${b.id}/ask`, { method: "POST", body: { message } });
    };
    $(".send", el).onclick = send;
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        send();
      }
    });
    renderHistory(b.id);
  }
  const opts = bosses.map((b) => `<option value="${b.id}">${esc(b.name)}</option>`).join("");
  $("#inBoss").innerHTML = opts;
}

function appendMsg(bossId, kind, text) {
  const chat = $(`#boss-${bossId} .chat`);
  if (!chat) return;
  const d = document.createElement("div");
  d.className = kind === "tool" ? "chip" : `msg ${kind}`;
  d.textContent = text;
  chat.append(d);
  chat.scrollTop = chat.scrollHeight;
  return d;
}

async function renderHistory(bossId) {
  const chat = $(`#boss-${bossId} .chat`);
  if (!chat) return;
  chat.innerHTML = "";
  delete live[bossId];
  const history = await api(`/api/bosses/${bossId}/history`);
  for (const m of history) {
    const blocks = typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content;
    for (const c of blocks) {
      if (m.role === "user" && c.type === "text") {
        const t = c.text.replace(/<mini_brain>[\s\S]*?<\/mini_brain>\s*/, "").replace(/^Current mode:.*\n+/, "").trim();
        if (t) appendMsg(bossId, "user", t);
      } else if (m.role === "user" && (c.type === "image" || c.type === "document")) {
        appendMsg(bossId, "tool", `📎 ${c.type}`);
      } else if (m.role === "assistant" && c.type === "text" && c.text.trim()) {
        appendMsg(bossId, c.text.startsWith("⚠") ? "bot err" : "bot", c.text);
      } else if (m.role === "assistant" && c.type === "tool_use") {
        appendMsg(bossId, "tool", `🔧 ${c.name} ${JSON.stringify(c.input).slice(0, 140)}`);
      }
    }
  }
}

function setStatus(bossId, status) {
  const dot = $(`#boss-${bossId} .dot`);
  if (dot) dot.className = "dot " + status;
}

async function openBossSettings(b) {
  const dlg = $("#bossDialog");
  const f = $("#bossForm");
  for (const k of ["name", "color", "persona", "model", "effort"]) f.elements[k].value = b[k] ?? "";
  if (!pluginCache.length) pluginCache = (await api("/api/plugins")).plugins;
  $("#bossPlugins").innerHTML =
    pluginCache.map((p) => `<label><input type="checkbox" value="${esc(p.name)}" ${!b.plugins || b.plugins.includes(p.name) ? "checked" : ""}/> ${esc(p.name)}</label>`).join("") ||
    '<span class="hint">No plugins yet. Add some in the Plugins tab.</span>';
  dlg.showModal();
  dlg.onclose = async () => {
    if (dlg.returnValue !== "save") return;
    const checks = [...$("#bossPlugins").querySelectorAll("input")];
    const allowed = checks.filter((c) => c.checked).map((c) => c.value);
    await api(`/api/bosses/${b.id}`, {
      method: "PATCH",
      body: {
        name: f.elements.name.value.trim() || b.name,
        color: f.elements.color.value,
        persona: f.elements.persona.value,
        model: f.elements.model.value.trim() || "claude-opus-5-5",
        effort: f.elements.effort.value,
        plugins: checks.length && allowed.length === checks.length ? null : allowed,
      },
    });
    loadBosses();
  };
}

// ---------- Live events
const feed = $("#feed");
const bossName = (bid) => bosses.find((b) => b.id === bid)?.name ?? bid;
function log(html) {
  const li = document.createElement("li");
  li.innerHTML = `<span>${new Date().toLocaleTimeString()}</span> ${html}`;
  feed.prepend(li);
  while (feed.children.length > 150) feed.lastChild.remove();
}

let seenInitial = false;
function startEvents() {
  const es = new EventSource("/api/events");
  setTimeout(() => (seenInitial = true), 800); // the server replays recent events on connect
  es.onmessage = onEvent;
}
function onEvent(e) {
  const ev = JSON.parse(e.data);
  const name = esc(bossName(ev.boss));
  switch (ev.type) {
    case "boss.status":
      setStatus(ev.boss, ev.status);
      if (ev.status === "idle" && seenInitial) {
        renderHistory(ev.boss);
        refreshBadges();
      }
      break;
    case "boss.delta":
      if (!seenInitial) break;
      live[ev.boss] ??= appendMsg(ev.boss, "bot live", "");
      if (live[ev.boss]) {
        live[ev.boss].textContent += ev.delta;
        live[ev.boss].parentElement.scrollTop = 1e9;
      }
      break;
    case "boss.say":
      delete live[ev.boss];
      break;
    case "boss.tool":
      delete live[ev.boss];
      if (seenInitial) appendMsg(ev.boss, "tool", `🔧 ${ev.tool} ${ev.input}`);
      log(`<b>${name}</b> used <code>${esc(ev.tool)}</code>`);
      break;
    case "boss.toolError":
      log(`<b>${name}</b> tool <code>${esc(ev.tool)}</code> failed: ${esc(ev.error)}`);
      break;
    case "boss.error":
      log(`<b>${name}</b> error: ${esc(ev.error)}`);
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
      pluginCache = [];
      if ($("#tab-plugins").classList.contains("active")) loadPlugins();
      break;
    case "boss.update":
      if (seenInitial) loadBosses();
      break;
  }
}

async function refreshBadges() {
  const items = await api("/api/inbox");
  const n = items.filter((i) => i.status === "new").length;
  $("#inboxCount").textContent = n || "";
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
        <small>${esc(i.mode)} · ${esc(bossName(i.assignedTo) || "anyone")} · ${new Date(i.at).toLocaleString()}</small>
        ${i.result ? `<small>✅ ${esc(i.result)}</small>` : ""}</div>
      <select data-boss="${i.id}">${bosses.map((b) => `<option value="${b.id}" ${b.id === i.assignedTo ? "selected" : ""}>${esc(b.name)}</option>`).join("")}</select>
      <button data-run="${i.id}">${i.status === "done" ? "Redo" : "Process"}</button>
      <button data-del="${i.id}" class="danger">✕</button></li>`,
      )
      .join("") || '<li class="hint">Nothing yet. Feed the hive above.</li>';
  $("#inboxList").querySelectorAll("[data-run]").forEach((b) => {
    b.onclick = () => api(`/api/inbox/${b.dataset.run}/process`, { method: "POST", body: { boss: $(`[data-boss="${b.dataset.run}"]`).value } });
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
let editing = false;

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
  editing = on;
  $("#noteEdit").hidden = !on;
  $("#noteView").hidden = on;
  $("#saveNote").hidden = !on;
  $("#toggleEdit").textContent = on ? "Preview" : "Edit";
}
$("#toggleEdit").onclick = () => {
  if (editing) $("#noteView").innerHTML = renderMarkdown($("#noteEdit").value);
  setEditing(!editing);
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

// ---------- Plugins
async function loadPlugins() {
  const { plugins, presets } = await api("/api/plugins");
  pluginCache = plugins;
  $("#presets").innerHTML = presets
    .map(
      (p, i) => `<div class="preset"><b>${p.type === "ai" ? "🤖" : "🔌"} ${esc(p.name)}</b>
      <p>${esc(p.notes)}</p><p><code>${esc(p.type === "ai" ? p.baseUrl + " · " + p.model : p.command + " " + p.args.join(" "))}</code></p>
      <button data-preset="${i}">Add</button></div>`,
    )
    .join("");
  $("#presets").querySelectorAll("[data-preset]").forEach((b) => {
    b.onclick = async () => {
      b.disabled = true;
      b.textContent = "Connecting…";
      try {
        await api("/api/plugins", { method: "POST", body: presets[b.dataset.preset] });
      } catch (err) {
        toast(err.message);
      }
      loadPlugins();
    };
  });
  $("#pluginList").innerHTML =
    plugins
      .map(
        (p) => `<li><div class="grow"><b>${p.type === "ai" ? "🤖" : "🔌"} ${esc(p.name)}</b>
        <span class="badge ${p.error ? "err" : p.enabled ? "done" : ""}">${p.error ? "error" : !p.enabled ? "off" : p.type === "ai" ? "ready" : p.connected ? `${p.toolCount} tools` : "connecting"}</span>
        <small>${esc(p.type === "ai" ? `${p.baseUrl} · ${p.model}` : p.transport === "http" ? p.url : `${p.command} ${p.args.join(" ")}`)}</small>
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
$("#plType").onchange = (e) => {
  $("#plMcp").hidden = e.target.value !== "mcp";
  $("#plAi").hidden = e.target.value !== "ai";
};
$("#plTransport").onchange = (e) => {
  const http = e.target.value === "http";
  $("#plUrl").hidden = !http;
  $("#plCommand").hidden = $("#plArgs").hidden = http;
};
$("#plAdd").onclick = async () => {
  const body = {
    type: $("#plType").value,
    name: $("#plName").value.trim() || "plugin",
    transport: $("#plTransport").value,
    command: $("#plCommand").value.trim(),
    args: $("#plArgs").value.trim(),
    url: $("#plUrl").value.trim(),
    baseUrl: $("#plBase").value.trim(),
    model: $("#plModel").value.trim(),
    apiKeyEnv: $("#plKeyEnv").value.trim(),
  };
  try {
    await api("/api/plugins", { method: "POST", body });
    loadPlugins();
  } catch (err) {
    toast(err.message);
  }
};

// ---------- Boot
loadBosses().then(startEvents);
refreshBadges();
api("/api/mini").then((m) => ($("#focusText").textContent = m.focus || "no focus set"));
