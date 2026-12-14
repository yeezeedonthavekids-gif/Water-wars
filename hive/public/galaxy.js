// The Main Brain as a living galaxy: notes are stars, links are light threads.
// Plain Canvas 2D with additive blending (no libraries, runs offline in the .exe).
// Idle animation: slow spin, pulsing stars, light beads flowing along links,
// comets on wide orbits, orbit rings and a twinkling starfield.

const PALETTES = {
  violet: { core: [200, 170, 255], node: [196, 160, 255], link: [170, 140, 255], accent: [255, 255, 255] },
  white: { core: [255, 255, 255], node: [235, 235, 245], link: [220, 220, 235], accent: [180, 220, 255] },
  mint: { core: [190, 255, 220], node: [140, 255, 190], link: [120, 230, 170], accent: [255, 255, 255] },
  cyan: { core: [190, 245, 255], node: [120, 225, 255], link: [110, 200, 255], accent: [255, 255, 255] },
  honey: { core: [255, 225, 150], node: [255, 200, 90], link: [255, 190, 80], accent: [255, 255, 255] },
};

export const DEFAULTS = {
  color: "violet",
  glow: 0.75,
  glowSize: 0.55,
  nodeSize: 0.5,
  links: 0.45,
  rings: 3,
  beads: 0.5,
  beadSpeed: 0.5,
  spin: 0.35,
  comets: true,
  pulse: true,
  stars: true,
  folderNames: true,
  quality: "fast",
  saveGpu: true,
};

const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
}

function glowSprite(color, size = 64) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d");
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grd.addColorStop(0, rgba([255, 255, 255], 1));
  grd.addColorStop(0.12, rgba(color, 0.95));
  grd.addColorStop(0.35, rgba(color, 0.35));
  grd.addColorStop(1, rgba(color, 0));
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  return c;
}

export function createGalaxy(canvas, { onPick, onHover } = {}) {
  const ctx = canvas.getContext("2d");
  let settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem("hive.galaxy") || "{}") };
  let pal = PALETTES[settings.color] ?? PALETTES.violet;
  let sprites = {};
  const makeSprites = () => (sprites = { node: glowSprite(pal.node), core: glowSprite(pal.core, 256), accent: glowSprite(pal.accent), flash: glowSprite([255, 255, 255], 128) });
  makeSprites();

  let nodes = [];
  let edges = [];
  let adj = [];
  let folders = [];
  const cam = { spin: 0, tilt: 1.08, zoom: 1, panX: 0, panY: 0 };
  let W = 0, H = 0, dpr = 1;
  let running = false, raf = 0, last = performance.now(), time = 0;
  let hover = -1, selected = null;
  const births = [];

  const stars = Array.from({ length: 700 }, () => ({ x: Math.random(), y: Math.random(), r: Math.random() * 1.2 + 0.2, p: Math.random() * 6.28, s: 0.5 + Math.random() * 1.5 }));
  let beads = [];
  const comets = Array.from({ length: 4 }, (_, i) => ({ a: 1.4 + i * 0.35, b: 0.75 + i * 0.2, tilt: (i * 1.3) % 3.14, phase: Math.random() * 6.28, speed: 0.18 + Math.random() * 0.12, trail: [] }));

  function resize() {
    dpr = settings.quality === "high" ? Math.min(2, window.devicePixelRatio || 1) : 1;
    W = canvas.clientWidth;
    H = canvas.clientHeight;
    canvas.width = Math.max(1, W * dpr);
    canvas.height = Math.max(1, H * dpr);
  }
  new ResizeObserver(resize).observe(canvas);

  // ---- Layout: a spiral galaxy. Hubs sit near the core, folders form arms,
  // and linked notes are pulled together.
  function layout(data, keep) {
    const old = new Map(keep.map((n) => [n.id, n]));
    const deg = new Map();
    for (const e of data.edges) for (const k of [e.from, e.to]) deg.set(k, (deg.get(k) || 0) + 1);
    folders = [...new Set(data.nodes.map((n) => (n.id.includes("/") ? n.id.split("/")[0] : "")))];
    const ranked = [...data.nodes].sort((a, b) => (deg.get(b.id) || 0) - (deg.get(a.id) || 0));
    const N = Math.max(1, ranked.length);
    const R = 300;
    const idx = new Map();
    nodes = ranked.map((n, rank) => {
      idx.set(n.id, rank);
      const prev = old.get(n.id);
      const folder = n.id.includes("/") ? n.id.split("/")[0] : "";
      const fi = folders.indexOf(folder);
      const h = hash(n.id);
      const r = 30 + Math.sqrt((rank + 0.5) / N) * R * (0.85 + 0.3 * h);
      const arm = (fi / Math.max(1, folders.length)) * Math.PI * 2;
      const ang = arm + r * 0.012 + (h - 0.5) * 1.1;
      const base = { id: n.id, folder, deg: deg.get(n.id) || 0, phase: h * 6.28, label: n.id.replace(/\.md$/, "").split("/").pop() };
      if (prev) return { ...base, x: prev.x, y: prev.y, z: prev.z };
      return { ...base, x: Math.cos(ang) * r, z: Math.sin(ang) * r, y: (hash(n.id + "y") - 0.5) * 40 * (1 - r / (R * 1.2)) };
    });
    edges = data.edges.map((e) => [idx.get(e.from), idx.get(e.to)]).filter(([a, b]) => a != null && b != null);
    adj = nodes.map(() => []);
    for (const [a, b] of edges) {
      adj[a].push(b);
      adj[b].push(a);
    }
    // Relax: springs on links + local repulsion through a spatial grid.
    for (let it = 0; it < 60; it++) {
      for (const [a, b] of edges) {
        const p = nodes[a], q = nodes[b];
        const dx = q.x - p.x, dz = q.z - p.z, d = Math.hypot(dx, dz) || 1;
        const k = ((d - 45) / d) * 0.02;
        p.x += dx * k; p.z += dz * k; q.x -= dx * k; q.z -= dz * k;
      }
      const grid = new Map();
      const cell = 30;
      nodes.forEach((p, i) => {
        const key = `${Math.floor(p.x / cell)},${Math.floor(p.z / cell)}`;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(i);
      });
      nodes.forEach((p) => {
        const cx = Math.floor(p.x / cell), cz = Math.floor(p.z / cell);
        for (let gx = -1; gx <= 1; gx++) for (let gz = -1; gz <= 1; gz++) {
          for (const j of grid.get(`${cx + gx},${cz + gz}`) ?? []) {
            const q = nodes[j];
            if (q === p) continue;
            const dx = p.x - q.x, dz = p.z - q.z, d2 = dx * dx + dz * dz + 0.1;
            if (d2 < cell * cell) {
              const f = 6 / d2;
              p.x += dx * f; p.z += dz * f;
            }
          }
        }
      });
    }
    beads = [];
  }

  // ---- Projection
  function project(x, y, z) {
    const cs = Math.cos(cam.spin), sn = Math.sin(cam.spin);
    const x1 = x * cs - z * sn, z1 = x * sn + z * cs;
    const ct = Math.cos(cam.tilt), st = Math.sin(cam.tilt);
    const y2 = y * ct - z1 * st, z2 = y * st + z1 * ct;
    const fov = 900;
    const f = fov / (fov + z2 + 400);
    const scale = Math.min(W, H) / 760;
    return { x: W / 2 + cam.panX + x1 * f * cam.zoom * scale * 1.6, y: H / 2 + cam.panY + y2 * f * cam.zoom * scale * 1.6, f, depth: z2 };
  }

  function frame(now) {
    if (!running) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    time += dt;
    if (!drag) cam.spin += dt * settings.spin * 0.12;
    draw(dt);
    raf = requestAnimationFrame(frame);
  }

  function draw(dt) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    const bg = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.7);
    bg.addColorStop(0, "#120c24");
    bg.addColorStop(1, "#03020a");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = "lighter";

    if (settings.stars) {
      for (const s of stars) {
        const tw = 0.35 + 0.65 * Math.abs(Math.sin(time * s.s + s.p));
        ctx.fillStyle = `rgba(255,255,255,${0.5 * tw})`;
        ctx.fillRect(s.x * W, s.y * H, s.r, s.r);
      }
    }

    const P = nodes.map((n) => project(n.x, n.y, n.z));

    // Orbit rings in the galaxy plane.
    for (let r = 0; r < settings.rings; r++) {
      const rad = 160 + r * 95;
      ctx.beginPath();
      for (let k = 0; k <= 96; k++) {
        const a = (k / 96) * Math.PI * 2;
        const p = project(Math.cos(a) * rad, 0, Math.sin(a) * rad);
        k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y);
      }
      ctx.strokeStyle = rgba(pal.link, 0.07 + 0.03 * Math.sin(time + r));
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Links: one batched path.
    if (settings.links > 0 && edges.length) {
      ctx.beginPath();
      for (const [a, b] of edges) {
        ctx.moveTo(P[a].x, P[a].y);
        ctx.lineTo(P[b].x, P[b].y);
      }
      ctx.strokeStyle = rgba(pal.link, 0.05 + settings.links * 0.25);
      ctx.lineWidth = 0.8;
      ctx.stroke();
      if (hover >= 0) {
        ctx.beginPath();
        for (const j of adj[hover]) {
          ctx.moveTo(P[hover].x, P[hover].y);
          ctx.lineTo(P[j].x, P[j].y);
        }
        ctx.strokeStyle = rgba(pal.accent, 0.7);
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
    }

    // Galactic core.
    const core = project(0, 0, 0);
    const coreSize = (140 + 25 * Math.sin(time * 1.3)) * core.f * cam.zoom * (0.6 + settings.glowSize);
    ctx.globalAlpha = 0.55 * settings.glow + 0.25;
    ctx.drawImage(sprites.core, core.x - coreSize / 2, core.y - coreSize / 2, coreSize, coreSize);
    ctx.globalAlpha = 1;

    // Light beads flowing along links.
    const want = Math.round(settings.beads * Math.min(160, edges.length * 0.6));
    while (beads.length < want && edges.length) {
      const e = Math.floor(Math.random() * edges.length);
      beads.push({ a: edges[e][0], b: edges[e][1], t: Math.random() });
    }
    beads.length = Math.min(beads.length, want);
    for (const bd of beads) {
      bd.t += dt * (0.15 + settings.beadSpeed * 0.9);
      if (bd.t >= 1) {
        const next = adj[bd.b];
        bd.a = bd.b;
        bd.b = next.length ? next[Math.floor(Math.random() * next.length)] : bd.a;
        bd.t = 0;
      }
      const p = P[bd.a], q = P[bd.b];
      if (!p || !q) continue;
      const x = p.x + (q.x - p.x) * bd.t, y = p.y + (q.y - p.y) * bd.t;
      const s = 10 * (p.f + q.f) * 0.5 * cam.zoom;
      ctx.drawImage(sprites.accent, x - s / 2, y - s / 2, s, s);
    }

    // Stars (notes).
    const baseSize = 4 + settings.nodeSize * 10;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i], p = P[i];
      const pulse = settings.pulse ? 1 + 0.18 * Math.sin(time * 2 + n.phase) : 1;
      const s = (baseSize + Math.min(14, n.deg * 1.6)) * p.f * cam.zoom * pulse * (0.6 + settings.glowSize * 1.4) * (i === hover ? 1.8 : 1);
      ctx.globalAlpha = Math.max(0.2, Math.min(1, settings.glow + 0.25));
      ctx.drawImage(i === hover || n.id === selected ? sprites.accent : sprites.node, p.x - s / 2, p.y - s / 2, s, s);
    }
    ctx.globalAlpha = 1;

    // New notes are born with a flash and a shockwave.
    for (let k = births.length - 1; k >= 0; k--) {
      const b = births[k];
      const age = time - b.t;
      if (age > 2.2) { births.splice(k, 1); continue; }
      const i = nodes.findIndex((n) => n.id === b.id);
      if (i < 0) continue;
      const p = P[i];
      const s = (60 + age * 120) * p.f * cam.zoom;
      ctx.globalAlpha = Math.max(0, 1 - age / 2.2);
      ctx.drawImage(sprites.flash, p.x - s / 4, p.y - s / 4, s / 2, s / 2);
      ctx.beginPath();
      ctx.arc(p.x, p.y, age * 90 * p.f * cam.zoom, 0, Math.PI * 2);
      ctx.strokeStyle = rgba(pal.accent, 0.8 * (1 - age / 2.2));
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Comets on wide tilted orbits.
    if (settings.comets) {
      for (const c of comets) {
        c.phase += dt * c.speed;
        const a = c.phase;
        const x = Math.cos(a) * 330 * c.a, z = Math.sin(a) * 330 * c.b;
        const y = Math.sin(a + c.tilt) * 90;
        const p = project(x, y, z);
        c.trail.push(p);
        if (c.trail.length > 40) c.trail.shift();
        for (let k = 1; k < c.trail.length; k++) {
          ctx.beginPath();
          ctx.moveTo(c.trail[k - 1].x, c.trail[k - 1].y);
          ctx.lineTo(c.trail[k].x, c.trail[k].y);
          ctx.strokeStyle = rgba(pal.accent, (k / c.trail.length) * 0.55);
          ctx.lineWidth = (k / c.trail.length) * 2.2;
          ctx.stroke();
        }
        const s = 18 * p.f * cam.zoom;
        ctx.drawImage(sprites.accent, p.x - s / 2, p.y - s / 2, s, s);
      }
    }

    // Labels.
    ctx.globalCompositeOperation = "source-over";
    ctx.textAlign = "center";
    if (settings.folderNames) {
      ctx.font = "600 12px system-ui, sans-serif";
      for (const f of folders) {
        if (!f) continue;
        const members = nodes.filter((n) => n.folder === f);
        if (members.length < 2) continue;
        let x = 0, y = 0, z = 0;
        for (const m of members) { x += m.x; y += m.y; z += m.z; }
        const p = project(x / members.length, y / members.length - 25, z / members.length);
        ctx.fillStyle = "rgba(220,210,255,0.35)";
        ctx.fillText(f.toUpperCase(), p.x, p.y);
      }
    }
    if (hover >= 0) {
      const p = P[hover];
      ctx.font = "600 13px system-ui, sans-serif";
      ctx.fillStyle = "rgba(255,255,255,0.95)";
      ctx.shadowColor = "rgba(160,120,255,0.9)";
      ctx.shadowBlur = 12;
      ctx.fillText(nodes[hover].label, p.x, p.y - 14);
      ctx.shadowBlur = 0;
    }
  }

  // ---- Interaction: left drag spins any way, right drag moves, wheel zooms, click opens.
  let drag = null;
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("pointerdown", (e) => {
    drag = { x: e.clientX, y: e.clientY, button: e.button, moved: 0 };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.moved += Math.abs(dx) + Math.abs(dy);
      if (drag.button === 0) {
        cam.spin += dx * 0.006;
        cam.tilt = Math.max(0.05, Math.min(1.55, cam.tilt + dy * 0.005));
      } else {
        cam.panX += dx;
        cam.panY += dy;
      }
      drag.x = e.clientX;
      drag.y = e.clientY;
      return;
    }
    hover = pick(mx, my);
    canvas.style.cursor = hover >= 0 ? "pointer" : "grab";
    onHover?.(hover >= 0 ? nodes[hover].id : null);
  });
  canvas.addEventListener("pointerup", (e) => {
    if (drag && drag.moved < 5 && drag.button === 0) {
      const rect = canvas.getBoundingClientRect();
      const i = pick(e.clientX - rect.left, e.clientY - rect.top);
      if (i >= 0) {
        selected = nodes[i].id;
        onPick?.(nodes[i].id);
      }
    }
    drag = null;
  });
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    cam.zoom = Math.max(0.3, Math.min(6, cam.zoom * Math.exp(-e.deltaY * 0.0012)));
  }, { passive: false });

  function pick(mx, my) {
    let best = -1, bd = 14 * 14;
    nodes.forEach((n, i) => {
      const p = project(n.x, n.y, n.z);
      const d = (p.x - mx) ** 2 + (p.y - my) ** 2;
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  }

  const api = {
    setData(data) {
      const known = new Set(nodes.map((n) => n.id));
      layout(data, nodes);
      if (known.size) for (const n of nodes) if (!known.has(n.id)) births.push({ id: n.id, t: time });
      return { notes: nodes.length, links: edges.length };
    },
    birth(id) {
      births.push({ id, t: time });
    },
    select(id) {
      selected = id;
    },
    settings: () => ({ ...settings }),
    set(key, value) {
      settings[key] = value;
      localStorage.setItem("hive.galaxy", JSON.stringify(settings));
      if (key === "color") {
        pal = PALETTES[value] ?? PALETTES.violet;
        makeSprites();
      }
      if (key === "quality") resize();
    },
    reset() {
      settings = { ...DEFAULTS };
      localStorage.removeItem("hive.galaxy");
      pal = PALETTES[settings.color];
      makeSprites();
      Object.assign(cam, { spin: 0, tilt: 1.08, zoom: 1, panX: 0, panY: 0 });
      resize();
    },
    start() {
      if (running) return;
      running = true;
      resize();
      last = performance.now();
      raf = requestAnimationFrame(frame);
    },
    stop() {
      running = false;
      cancelAnimationFrame(raf);
    },
    palettes: Object.keys(PALETTES),
  };
  return api;
}
