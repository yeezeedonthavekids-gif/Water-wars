// Ambient effects: the living starfield behind the app, and the startup intro.

const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Slowly drifting parallax stars, a few nebula clouds and the odd shooting star. */
export function startSpace(canvas) {
  const ctx = canvas.getContext("2d");
  let W = 0, H = 0;
  const stars = [];
  const nebulae = [
    { x: 0.18, y: 0.25, r: 0.45, c: [120, 70, 220], p: 0 },
    { x: 0.82, y: 0.7, r: 0.5, c: [40, 160, 220], p: 2 },
    { x: 0.6, y: 0.15, r: 0.3, c: [230, 150, 60], p: 4 },
  ];
  let shooting = null;
  function resize() {
    W = canvas.width = innerWidth;
    H = canvas.height = innerHeight;
    stars.length = 0;
    const n = Math.round((W * H) / 2600);
    for (let i = 0; i < n; i++) stars.push({ x: Math.random() * W, y: Math.random() * H, z: Math.random() ** 2, p: Math.random() * 6.28 });
  }
  addEventListener("resize", resize);
  resize();
  let t = 0, last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (document.hidden) return requestAnimationFrame(frame);
    t += dt;
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = "#05040b";
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = "lighter";
    for (const n of nebulae) {
      const x = (n.x + Math.sin(t * 0.03 + n.p) * 0.03) * W, y = (n.y + Math.cos(t * 0.025 + n.p) * 0.03) * H;
      const r = n.r * Math.max(W, H) * (1 + 0.05 * Math.sin(t * 0.2 + n.p));
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(${n.c},0.13)`);
      g.addColorStop(0.5, `rgba(${n.c},0.04)`);
      g.addColorStop(1, `rgba(${n.c},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
    for (const s of stars) {
      s.x -= (4 + s.z * 18) * dt;
      if (s.x < 0) s.x += W;
      const a = (0.25 + s.z * 0.75) * (0.6 + 0.4 * Math.sin(t * (1 + s.z * 2) + s.p));
      ctx.fillStyle = `rgba(225,220,255,${a})`;
      const r = 0.4 + s.z * 1.4;
      ctx.fillRect(s.x, s.y, r, r);
    }
    if (!shooting && Math.random() < dt * 0.08) shooting = { x: Math.random() * W, y: Math.random() * H * 0.5, vx: -600 - Math.random() * 400, vy: 200 + Math.random() * 200, life: 1 };
    if (shooting) {
      const s = shooting;
      s.x += s.vx * dt; s.y += s.vy * dt; s.life -= dt * 1.2;
      const g = ctx.createLinearGradient(s.x, s.y, s.x - s.vx * 0.12, s.y - s.vy * 0.12);
      g.addColorStop(0, `rgba(255,255,255,${Math.max(0, s.life)})`);
      g.addColorStop(1, "rgba(180,140,255,0)");
      ctx.strokeStyle = g;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(s.x - s.vx * 0.12, s.y - s.vy * 0.12);
      ctx.stroke();
      if (s.life <= 0) shooting = null;
    }
    requestAnimationFrame(frame);
  }
  if (reduced) frame(performance.now());
  else requestAnimationFrame(frame);
}

/** Warp through the stars, hexagons assemble into the hive, the name lights up. */
export function playIntro(root, { skip = false } = {}) {
  return new Promise((resolve) => {
    if (skip || reduced) {
      root.remove();
      return resolve();
    }
    // Honeycomb of 7 cells.
    const cells = root.querySelector(".intro-cells");
    const hex = (cx, cy, r) => Array.from({ length: 6 }, (_, k) => { const a = (Math.PI / 3) * k - Math.PI / 2; return `${cx + r * Math.cos(a)},${cy + r * Math.sin(a)}`; }).join(" ");
    const r = 30, dx = r * Math.sqrt(3);
    const spots = [[0, 0], [dx, 0], [-dx, 0], [dx / 2, r * 1.5], [-dx / 2, r * 1.5], [dx / 2, -r * 1.5], [-dx / 2, -r * 1.5]];
    spots.forEach(([x, y], i) => {
      const p = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
      p.setAttribute("points", hex(x, y, r - 3));
      p.style.setProperty("--i", i);
      if (!i) p.classList.add("core");
      cells.append(p);
    });
    root.querySelectorAll(".intro-word span").forEach((s, i) => s.style.setProperty("--i", i));

    const cv = root.querySelector("#warp");
    const ctx = cv.getContext("2d");
    const W = (cv.width = innerWidth), H = (cv.height = innerHeight);
    const stars = Array.from({ length: 900 }, () => ({ x: (Math.random() - 0.5) * W * 2, y: (Math.random() - 0.5) * H * 2, z: Math.random() * W }));
    const start = performance.now();
    let done = false;
    function frame(now) {
      if (done) return;
      const t = (now - start) / 1000;
      // Accelerate into warp, then brake as the hive appears.
      const speed = t < 1.1 ? 200 + t * t * 5200 : Math.max(60, 6500 * Math.exp(-(t - 1.1) * 3));
      ctx.fillStyle = `rgba(2,1,8,${t < 1.1 ? 0.35 : 0.5})`;
      ctx.fillRect(0, 0, W, H);
      for (const s of stars) {
        const pz = s.z;
        s.z -= speed * 0.016;
        if (s.z < 1) { s.z = W; s.x = (Math.random() - 0.5) * W * 2; s.y = (Math.random() - 0.5) * H * 2; continue; }
        const k = 300 / s.z, pk = 300 / pz;
        const x = W / 2 + s.x * k, y = H / 2 + s.y * k;
        const px = W / 2 + s.x * pk, py = H / 2 + s.y * pk;
        const b = Math.min(1, 1.2 - s.z / W);
        ctx.strokeStyle = `rgba(${200 + 55 * b},${190 + 40 * b},255,${b})`;
        ctx.lineWidth = Math.max(0.5, 2 * b);
        ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(x, y); ctx.stroke();
      }
      // Flash as we drop out of warp.
      if (t > 1.0 && t < 1.5) {
        const a = 1 - Math.abs(t - 1.15) / 0.35;
        const g = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.6);
        g.addColorStop(0, `rgba(220,200,255,${Math.max(0, a) * 0.6})`);
        g.addColorStop(1, "rgba(120,80,255,0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
    const logo = root.querySelector(".intro-logo");
    const litTimer = setTimeout(() => logo.classList.add("lit"), 2000);
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(litTimer);
      clearTimeout(endTimer);
      root.classList.add("done");
      setTimeout(() => root.remove(), 950);
      resolve();
    };
    const endTimer = setTimeout(finish, 4300);
    root.addEventListener("click", finish);
    addEventListener("keydown", finish, { once: true });
  });
}
