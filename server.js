// Snake Party — private snake.io-style games, joined by QR code.
const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { Server } = require('socket.io');

const app = express();
app.set('trust proxy', true);
const server = http.createServer(app);
const io = new Server(server, { pingInterval: 10000, pingTimeout: 8000 });

// ---- game constants ----
const R = 1500;               // arena radius
const C = R;                  // arena centre (x and y)
const TICK = 50;              // ms per server tick (20/s)
const FOOD_N = 550;           // natural food kept on the map
const START_LEN = 22;         // body points at spawn
const SEG = 8;                // distance between body points
const SPEED = 8.5, BOOST = 15, TURN = 0.24;
const VIEW = 1150;            // how far around a player we send things
const MAX_PLAYERS = 40;
const COLORS = ['#ff5a5f', '#ffc22e', '#19d3b5', '#5b8cff', '#c77dff', '#ff7ad9',
  '#8be04e', '#ff8f3a', '#38d6ff', '#f2f2f2', '#ff4f9a', '#b8f35b'];
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

const rooms = new Map();
const MAX_ROOMS = 300;
const rnd = (a, b) => a + Math.random() * (b - a);
function makeId(n) {
  const b = crypto.randomBytes(n); let s = '';
  for (let i = 0; i < n; i++) s += ALPHA[b[i] % ALPHA.length];
  return s;
}
const cleanName = s => String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);
const radius = len => 9 + Math.sqrt(len) * 0.95;

function randomInArena(margin) {
  const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * (R - margin);
  return [C + Math.cos(a) * d, C + Math.sin(a) * d];
}
function newFood(room, x, y, v, c, ttl) {
  if (x === undefined) [x, y] = randomInArena(40);
  room.food.push({ x, y, v: v || 1, c: c ?? (Math.random() * COLORS.length) | 0, die: ttl ? Date.now() + ttl : 0 });
}

function createRoom() {
  let code; do code = makeId(6); while (rooms.has(code));
  const room = {
    code, key: crypto.randomBytes(16).toString('hex'),
    players: new Map(), food: [], state: 'lobby', minutes: 3, endsAt: 0,
    locked: false, lastActive: Date.now(), colorIx: 0, tick: 0, results: null
  };
  for (let i = 0; i < FOOD_N; i++) newFood(room);
  rooms.set(code, room);
  return room;
}

function spawn(p) {
  const [x, y] = randomInArena(350);
  const a = Math.atan2(C - y, C - x) + rnd(-0.6, 0.6);   // face roughly inwards
  p.pts = [];
  for (let i = 0; i < START_LEN; i++) p.pts.push([x - Math.cos(a) * i * SEG, y - Math.sin(a) * i * SEG]);
  p.a = p.ta = a; p.len = START_LEN; p.grow = 0; p.alive = true; p.boost = false; p.boostT = 0;
  p.spawnedAt = Date.now();
}

function kill(room, p, killer, silent) {
  p.alive = false; p.boost = false;
  p.best = Math.max(p.best, p.len);
  for (let i = 0; i < p.pts.length; i += 2) {
    let [x, y] = p.pts[i];
    x += rnd(-6, 6); y += rnd(-6, 6);
    const dx = x - C, dy = y - C, d = Math.hypot(dx, dy), lim = R - 30;   // keep dropped food inside the arena
    if (d > lim) { x = C + dx / d * lim; y = C + dy / d * lim; }
    newFood(room, x, y, 2, COLORS.indexOf(p.color), 45000);
  }
  if (killer) killer.kills++;
  p.deaths++;
  if (p.sock && !silent) io.to(p.sock).emit('dead', { len: p.len, by: killer ? killer.name : null, wall: !killer });
}

function lobbyInfo(room) {
  return {
    code: room.code, state: room.state, locked: room.locked, minutes: room.minutes,
    players: [...room.players.values()].map(p => ({ id: p.id, name: p.name, color: p.color, online: !!p.sock }))
  };
}
function sendLobby(room) {
  io.to('host:' + room.code).emit('lobby', lobbyInfo(room));
  io.to('play:' + room.code).emit('lobby', lobbyInfo(room));
}

function leaderboard(room) {
  return [...room.players.values()].filter(p => p.alive)
    .sort((a, b) => b.len - a.len).slice(0, 10)
    .map(p => ({ id: p.id, n: p.name, c: p.color, l: Math.round(p.len) }));
}

function endRound(room) {
  room.state = 'over';
  room.results = [...room.players.values()]
    .map(p => ({ id: p.id, name: p.name, color: p.color, best: Math.round(Math.max(p.best, p.alive ? p.len : 0)), kills: p.kills }))
    .filter(r => r.best > 0)
    .sort((a, b) => b.best - a.best || b.kills - a.kills);
  io.to('host:' + room.code).emit('over', room.results);
  io.to('play:' + room.code).emit('over', room.results);
  sendLobby(room);
}

function step(room) {
  const now = Date.now();
  for (const p of room.players.values()) {          // phone closed or lost signal: don't leave a ghost snake
    if (p.alive && !p.sock && now - (p.offlineAt || now) > 4000) kill(room, p, null, true);
  }
  const ps = [...room.players.values()].filter(p => p.alive);
  // move
  for (const p of ps) {
    let d = p.ta - p.a;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    p.a += Math.max(-TURN, Math.min(TURN, d));
    const boosting = p.boost && p.len > START_LEN + 3;
    const v = boosting ? BOOST : SPEED;
    if (boosting && ++p.boostT % 4 === 0) {          // boosting costs length
      p.len -= 1; const t = p.pts[p.pts.length - 1];
      newFood(room, t[0], t[1], 0.8, COLORS.indexOf(p.color), 30000);
    }
    const h = p.pts[0];
    const nx = h[0] + Math.cos(p.a) * v, ny = h[1] + Math.sin(p.a) * v;
    p.pts[0] = [nx, ny];
    for (let i = 1; i < p.pts.length; i++) {
      const a = p.pts[i - 1], b = p.pts[i];
      const dx = b[0] - a[0], dy = b[1] - a[1], dd = Math.hypot(dx, dy);
      if (dd > SEG) { const k = SEG / dd; b[0] = a[0] + dx * k; b[1] = a[1] + dy * k; }
    }
    const want = Math.floor(p.len);
    while (p.pts.length < want) p.pts.push(p.pts[p.pts.length - 1].slice());
    while (p.pts.length > want) p.pts.pop();
    p.boosting = boosting;
  }
  // food
  room.food = room.food.filter(f => !f.die || f.die > now);
  for (const p of ps) {
    const [hx, hy] = p.pts[0], r = radius(p.len) + 8;
    for (let i = room.food.length - 1; i >= 0; i--) {
      const f = room.food[i];
      if (Math.abs(f.x - hx) < r && Math.abs(f.y - hy) < r && (f.x - hx) ** 2 + (f.y - hy) ** 2 < r * r) {
        p.len += f.v; room.food.splice(i, 1);
      }
    }
    p.best = Math.max(p.best, p.len);
  }
  let natural = 0; for (const f of room.food) if (!f.die) natural++;
  for (; natural < FOOD_N; natural++) newFood(room);
  // collisions
  const dead = [];
  for (const p of ps) {
    const [hx, hy] = p.pts[0], pr = radius(p.len);
    if ((hx - C) ** 2 + (hy - C) ** 2 > (R - pr) ** 2) { dead.push([p, null]); continue; }
    if (now - p.spawnedAt < 1500) continue;            // short spawn protection
    for (const q of ps) {
      if (q === p) continue;
      const qh = q.pts[0], reach = q.pts.length * SEG + 60;
      if (Math.abs(qh[0] - hx) > reach || Math.abs(qh[1] - hy) > reach) continue;
      const lim = (pr * 0.6 + radius(q.len)) ** 2;
      let hit = false;
      for (let i = 0; i < q.pts.length; i++) {
        const b = q.pts[i];
        if ((b[0] - hx) ** 2 + (b[1] - hy) ** 2 < lim) { hit = true; break; }
      }
      if (hit) { dead.push([p, q]); break; }
    }
  }
  for (const [p, q] of dead) if (p.alive) kill(room, p, q);
}

function broadcast(room) {
  const tick = room.tick;
  const withLb = tick % 5 === 0, withFood = tick % 2 === 0;
  const lb = withLb ? leaderboard(room) : undefined;
  const left = Math.max(0, room.endsAt - Date.now());
  const all = [...room.players.values()];
  const alive = all.filter(p => p.alive);
  // build each snake's data once per tick (every 2nd body point is plenty to draw)
  const out = new Map();
  for (const p of alive) {
    const pts = [];
    for (let i = 0; i < p.pts.length; i += 2) pts.push(Math.round(p.pts[i][0]), Math.round(p.pts[i][1]));
    out.set(p, { id: p.id, n: p.name, c: p.color, r: Math.round(radius(p.len) * 10) / 10, b: p.boosting ? 1 : 0, p: pts });
  }
  for (const p of all) {
    if (!p.sock) continue;
    const cx = p.pts.length ? p.pts[0][0] : C, cy = p.pts.length ? p.pts[0][1] : C;
    const snakes = [];
    for (const q of alive) {
      const reach = VIEW + q.pts.length * SEG;
      if (Math.abs(q.pts[0][0] - cx) < reach && Math.abs(q.pts[0][1] - cy) < reach) snakes.push(out.get(q));
    }
    const msg = { t: tick, left, me: { x: Math.round(cx), y: Math.round(cy), a: Math.round(p.a * 1000) / 1000, l: Math.round(p.len), alive: p.alive, b: p.boosting ? 1 : 0 }, sn: snakes };
    if (withFood) {
      const food = [];
      for (const f of room.food) if (Math.abs(f.x - cx) < VIEW && Math.abs(f.y - cy) < VIEW) food.push(Math.round(f.x), Math.round(f.y), f.c, f.v > 1 ? 1 : 0);
      msg.f = food;
    }
    if (withLb) msg.lb = lb;
    io.to(p.sock).volatile.emit('s', msg);   // volatile: skip a frame rather than queue up lag
  }
  if (tick % 2 === 0) {
    const hs = alive.map(p => out.get(p));
    io.to('host:' + room.code).volatile.emit('h', {
      left, lb: lb || leaderboard(room), alive: alive.length, sn: hs,
      f: room.food.filter((_, i) => i % 3 === 0).map(f => [Math.round(f.x), Math.round(f.y), f.c])
    });
  }
}

setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (room.state === 'playing') {
      room.tick++;
      step(room);
      broadcast(room);
      if (now >= room.endsAt) endRound(room);
      room.lastActive = now;
    }
    const hostOn = io.sockets.adapter.rooms.get('host:' + room.code)?.size || 0;
    const anyoneOn = [...room.players.values()].some(p => p.sock);
    if (!hostOn && !anyoneOn && now - room.lastActive > 1000 * 60 * 30) rooms.delete(room.code);  // abandoned
    else if (now - room.lastActive > 1000 * 60 * 60 * 6) rooms.delete(room.code);                  // idle too long
    else if (hostOn || anyoneOn) room.lastActive = Math.max(room.lastActive, now - 1000 * 60 * 60 * 5);
  }
}, TICK);

// ---- HTTP ----
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));
const baseUrl = req => (process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');

app.post('/api/rooms', (req, res) => {
  if (rooms.size >= MAX_ROOMS) return res.status(503).json({ error: 'Too many games right now, try again in a few minutes.' });
  const room = createRoom();
  res.json({ code: room.code, key: room.key });
});
app.get('/api/rooms/:code/qr', async (req, res) => {
  const room = rooms.get(String(req.params.code).toUpperCase());
  if (!room) return res.status(404).json({ error: 'not found' });
  const url = `${baseUrl(req)}/play/${room.code}`;
  const svg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0f2a1d', light: '#ffffff' } });
  res.json({ url, svg });
});
app.get('/play/:code', (req, res) => res.sendFile(path.join(__dirname, 'public', 'play.html')));
app.get('/host/:code', (req, res) => res.sendFile(path.join(__dirname, 'public', 'host.html')));
app.get('/healthz', (req, res) => res.send('ok'));

// ---- sockets ----
io.on('connection', socket => {
  let room = null, me = null, isHost = false;

  socket.on('host:join', ({ code, key }, cb) => {
    const r = rooms.get(String(code || '').toUpperCase());
    if (!r || r.key !== key) return cb && cb({ error: 'This game was not found or the host link is wrong.' });
    room = r; isHost = true; room.lastActive = Date.now();
    socket.join('host:' + r.code);
    cb && cb({ ok: true, lobby: lobbyInfo(r), results: r.results });
  });

  const hostOnly = fn => (...args) => { if (isHost && room) { room.lastActive = Date.now(); fn(...args); } };

  socket.on('host:start', hostOnly(({ minutes } = {}) => {
    room.minutes = Math.max(1, Math.min(20, Number(minutes) || 3));
    room.food = []; for (let i = 0; i < FOOD_N; i++) newFood(room);
    for (const p of room.players.values()) { p.kills = 0; p.best = 0; p.deaths = 0; p.alive = false; if (p.sock) spawn(p); }
    room.state = 'playing'; room.results = null; room.endsAt = Date.now() + room.minutes * 60000;
    io.to('play:' + room.code).emit('start', { minutes: room.minutes });
    sendLobby(room);
  }));
  socket.on('host:end', hostOnly(() => { if (room.state === 'playing') endRound(room); }));
  socket.on('host:lobby', hostOnly(() => {
    room.state = 'lobby'; room.results = null;
    for (const p of room.players.values()) p.alive = false;
    io.to('play:' + room.code).emit('tolobby');
    sendLobby(room);
  }));
  socket.on('host:lock', hostOnly(v => { room.locked = !!v; sendLobby(room); }));
  socket.on('host:kick', hostOnly(id => {
    const p = room.players.get(id); if (!p) return;
    if (p.sock) { io.to(p.sock).emit('kicked'); io.sockets.sockets.get(p.sock)?.leave('play:' + room.code); }
    room.players.delete(id); sendLobby(room);
  }));

  socket.on('player:join', ({ code, name, token } = {}, cb) => {
    if (typeof cb !== 'function') return;
    const r = rooms.get(String(code || '').toUpperCase());
    if (!r) return cb({ error: 'This game doesn\u2019t exist any more. Ask the host for a new QR code.' });
    // rejoin with saved token keeps your seat
    const back = token && [...r.players.values()].find(p => p.token === token);
    if (back) {
      room = r; me = back; me.sock = socket.id; me.offlineAt = 0; socket.join('play:' + r.code);
      if (r.state === 'playing' && !me.alive) spawn(me);
      sendLobby(r);
      return cb({ ok: true, id: me.id, token: me.token, name: me.name, color: me.color, state: r.state, alive: me.alive, minutes: r.minutes, results: r.results });
    }
    const n = cleanName(name);
    if (!n) return cb({ error: 'Please type your name.' });
    if (r.locked) return cb({ error: 'The host has locked this game.' });
    if (r.players.size >= MAX_PLAYERS) return cb({ error: 'This game is full.' });
    if ([...r.players.values()].some(p => p.name.toLowerCase() === n.toLowerCase())) return cb({ error: 'Someone already has that name. Try another.' });
    room = r;
    me = { id: makeId(8), token: crypto.randomBytes(12).toString('hex'), name: n, color: COLORS[r.colorIx++ % COLORS.length],
      sock: socket.id, alive: false, pts: [], len: START_LEN, best: 0, kills: 0, deaths: 0, a: 0, ta: 0 };
    r.players.set(me.id, me);
    socket.join('play:' + r.code);
    if (r.state === 'playing') spawn(me);
    r.lastActive = Date.now();
    sendLobby(r);
    cb({ ok: true, id: me.id, token: me.token, name: me.name, color: me.color, state: r.state, alive: me.alive, minutes: r.minutes, results: r.results });
  });

  socket.on('pg', (_, cb) => typeof cb === 'function' && cb());
  socket.on('in', d => {
    if (!me || !me.alive || !d) return;
    if (typeof d.a === 'number' && Number.isFinite(d.a)) me.ta = d.a;
    me.boost = !!d.b;
  });
  socket.on('respawn', () => {
    if (me && room && room.state === 'playing' && !me.alive && room.players.has(me.id)) spawn(me);
  });
  socket.on('leave', () => {
    if (me && room) { room.players.delete(me.id); sendLobby(room); me = null; }
  });
  socket.on('disconnect', () => {
    if (me && room && me.sock === socket.id) { me.sock = null; me.boost = false; me.offlineAt = Date.now(); sendLobby(room); }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Snake Party on http://localhost:' + PORT));
