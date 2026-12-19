// Shared canvas drawing for the player and host screens.
window.SP = (() => {
  const R = 1500, C = 1500;
  const COLORS = ['#ff5a5f', '#ffc22e', '#19d3b5', '#5b8cff', '#c77dff', '#ff7ad9',
    '#8be04e', '#ff8f3a', '#38d6ff', '#f2f2f2', '#ff4f9a', '#b8f35b'];

  // hex-cell grass pattern, made once
  let pattern = null;
  function getPattern(ctx) {
    if (pattern) return pattern;
    const s = 46, h = Math.sqrt(3) * s / 2;
    const c = document.createElement('canvas'); c.width = s * 3; c.height = h * 2;
    const g = c.getContext('2d');
    g.fillStyle = '#17442d'; g.fillRect(0, 0, c.width, c.height);
    g.strokeStyle = '#1d5236'; g.lineWidth = 3;
    const hex = (x, y) => { g.beginPath(); for (let i = 0; i < 6; i++) { const a = Math.PI / 3 * i; g.lineTo(x + Math.cos(a) * s / 2 * 1.0, y + Math.sin(a) * s / 2 * 1.0); } g.closePath(); g.stroke(); };
    for (const [x, y] of [[0, 0], [s * 1.5, 0], [s * 3, 0], [s * 0.75, h], [s * 2.25, h], [0, h * 2], [s * 1.5, h * 2], [s * 3, h * 2]]) hex(x, y);
    pattern = ctx.createPattern(c, 'repeat');
    return pattern;
  }

  function shade(hex, k) {
    const n = parseInt(hex.slice(1), 16);
    let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    r = Math.max(0, Math.min(255, r * k)); g = Math.max(0, Math.min(255, g * k)); b = Math.max(0, Math.min(255, b * k));
    return `rgb(${r | 0},${g | 0},${b | 0})`;
  }

  // v = {cx, cy, scale, w, h}  (cx,cy = world point at screen centre)
  function draw(ctx, v, snakes, food, opts = {}) {
    const { w, h, scale } = v;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#07160e'; ctx.fillRect(0, 0, w, h);
    ctx.setTransform(scale, 0, 0, scale, w / 2 - v.cx * scale, h / 2 - v.cy * scale);
    // arena
    ctx.beginPath(); ctx.arc(C, C, R, 0, Math.PI * 2);
    ctx.fillStyle = getPattern(ctx); ctx.fill();
    ctx.lineWidth = 14; ctx.strokeStyle = '#ff5a5f'; ctx.stroke();
    ctx.lineWidth = 40; ctx.strokeStyle = 'rgba(255,90,95,.18)'; ctx.stroke();
    // food
    const fr = opts.big ? 9 : 5;
    if (food.length && Array.isArray(food[0])) {
      for (const f of food) { ctx.fillStyle = COLORS[f[2]] || '#fff'; ctx.beginPath(); ctx.arc(f[0], f[1], fr, 0, 6.283); ctx.fill(); }
    } else {
      for (let i = 0; i < food.length; i += 4) {
        const big = food[i + 3], r = big ? 7.5 : 5;
        ctx.fillStyle = COLORS[food[i + 2]] || '#fff';
        ctx.globalAlpha = 0.25; ctx.beginPath(); ctx.arc(food[i], food[i + 1], r * 2, 0, 6.283); ctx.fill();
        ctx.globalAlpha = 1; ctx.beginPath(); ctx.arc(food[i], food[i + 1], r, 0, 6.283); ctx.fill();
      }
    }
    // snakes: smaller first so big ones sit on top
    const list = snakes.slice().sort((a, b) => a.p.length - b.p.length);
    for (const s of list) drawSnake(ctx, s, s.id === opts.me, scale, opts);
  }

  function drawSnake(ctx, s, isMe, scale, opts) {
    const p = s.p, n = p.length / 2; if (!n) return;
    const r = s.r, dark = shade(s.c, 0.62), light = s.c;
    const step = s.st || opts.stride || 1;
    if (s.b) { // boost glow
      ctx.fillStyle = s.c; ctx.globalAlpha = 0.18;
      for (let i = n - 1; i >= 0; i -= 2) { ctx.beginPath(); ctx.arc(p[i * 2], p[i * 2 + 1], r * 1.7, 0, 6.283); ctx.fill(); }
      ctx.globalAlpha = 1;
    }
    for (let i = n - 1; i >= 0; i--) {
      const x = p[i * 2], y = p[i * 2 + 1];
      ctx.fillStyle = dark; ctx.beginPath(); ctx.arc(x, y, r + 1.6, 0, 6.283); ctx.fill();
      ctx.fillStyle = (Math.floor(i * step / 5) % 2) ? light : shade(s.c, 0.85);
      ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill();
    }
    // eyes
    const hx = p[0], hy = p[1];
    const nx = n > 1 ? p[2] : hx - 1, ny = n > 1 ? p[3] : hy;
    const a = Math.atan2(hy - ny, hx - nx);
    for (const side of [-1, 1]) {
      const ex = hx + Math.cos(a + side * 0.75) * r * 0.55, ey = hy + Math.sin(a + side * 0.75) * r * 0.55;
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(ex, ey, r * 0.36, 0, 6.283); ctx.fill();
      ctx.fillStyle = '#111'; ctx.beginPath(); ctx.arc(ex + Math.cos(a) * r * 0.12, ey + Math.sin(a) * r * 0.12, r * 0.19, 0, 6.283); ctx.fill();
    }
    // name
    const fs = Math.max(13, 15 / Math.max(scale, 0.35)) * (opts.nameScale || 1);
    ctx.font = `700 ${fs}px "Baloo Bhaijaan 2", system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.lineWidth = fs / 4; ctx.strokeStyle = 'rgba(0,0,0,.6)';
    const ty = hy - r - fs * 0.5;
    ctx.strokeText(s.n, hx, ty);
    ctx.fillStyle = isMe ? '#ffc22e' : '#fff'; ctx.fillText(s.n, hx, ty);
  }

  // smooth between two server frames
  function lerpSnakes(prev, curr, t) {
    if (!prev) return curr;
    const pm = new Map(prev.map(s => [s.id, s]));
    return curr.map(s => {
      const o = pm.get(s.id); if (!o || Math.abs(o.p[0] - s.p[0]) > 150 || Math.abs(o.p[1] - s.p[1]) > 150) return s;  // respawned: don't streak across the map
      const p = new Array(s.p.length);
      for (let i = 0; i < s.p.length; i++) p[i] = o.p[i] === undefined ? s.p[i] : o.p[i] + (s.p[i] - o.p[i]) * t;
      return { ...s, p };
    });
  }

  const fmt = ms => { const s = Math.ceil(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  return { draw, lerpSnakes, fmt, esc, R, C };
})();
