// STILL VR public server: sends the game page and connects the players on it.
// Settings (environment variables): PORT, OWNER_KEY (your secret), DATA_DIR (where bans are kept)
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { WebSocketServer } = require('ws');
const PORT = process.env.PORT || 8080, KEY = process.env.OWNER_KEY || '', DATA = process.env.DATA_DIR || __dirname;
const SERVERS = 6, ROOM = 10, PER_IP = 4, MAX_MSG = 3500, RATE = 45;
const BANS = path.join(DATA, 'bans.json'), REPORTS = path.join(DATA, 'reports.log'), MODS = path.join(DATA, 'mods.json');
let bans = {}; try { bans = JSON.parse(fs.readFileSync(BANS, 'utf8')); } catch (e) {}
const saveBans = () => fs.writeFile(BANS, JSON.stringify(bans), () => {});
let mods = {}; try { mods = JSON.parse(fs.readFileSync(MODS, 'utf8')); } catch (e) {}
const saveMods = () => fs.writeFile(MODS, JSON.stringify(mods), () => {});
const salt = KEY || 'still', hash = s => crypto.createHash('sha256').update(salt + '|' + s).digest('hex').slice(0, 24);
const same = (a, b) => { const x = Buffer.from(hash(a)), y = Buffer.from(hash(b)); return crypto.timingSafeEqual(x, y); };
// a mod's browser keeps a signed pass, so they stay a mod when a free server restarts and forgets its files
const passFor = idKey => crypto.createHmac('sha256', KEY).update('mod|' + idKey).digest('hex');
const isMod = (idKey, pass) => idKey in mods ? !!mods[idKey] : KEY.length >= 8 && typeof pass === 'string' && same(pass, passFor(idKey));
const banOf = keys => { for (const k of keys) { const u = bans[k]; if (u === undefined) continue; if (u !== -1 && u < Date.now()) { delete bans[k]; saveBans(); continue; } return u; } return null; };

const page = fs.readFileSync(path.join(__dirname, 'public', 'index.html'));
const server = http.createServer((q, r) => {
  const url = q.url.split('?')[0];
  if (url === '/' || url === '/index.html') { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'permissions-policy': 'xr-spatial-tracking=(self), microphone=(self)' }); return r.end(page); }
  if (url === '/health') { r.writeHead(200); return r.end('ok'); }
  r.writeHead(404); r.end('Not found');
});
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_MSG, verifyClient: ({ origin, req }) => { try { return !origin || new URL(origin).host === req.headers.host; } catch (e) { return false; } } });
const rooms = Array.from({ length: SERVERS + 1 }, () => new Map());
const counts = () => Object.fromEntries(rooms.map((m, i) => [i, m.size]).filter(([i, n]) => i && n));
const say = (c, m) => { if (c.ws.readyState === 1 && c.ws.bufferedAmount < 60000) c.ws.send(typeof m === 'string' ? m : JSON.stringify(m)); };
const all = new Set(); let dirty = false;
const leave = c => { if (!c.room) return; rooms[c.room].delete(c.id); const m = JSON.stringify({ t: 'x', id: c.id }); for (const o of rooms[c.room].values()) say(o, m); c.room = 0; dirty = true; };
setInterval(() => { if (dirty) { dirty = false; const m = JSON.stringify({ t: 'n', counts: counts() }); for (const c of all) if (c.id) say(c, m); } }, 1000);
setInterval(() => { for (const c of all) { if (!c.alive) { c.ws.terminate(); continue; } c.alive = false; c.ws.ping(); } }, 20000);

const int = (v, a, b) => Number.isInteger(v) && v >= a && v <= b, nums = (a, n) => Array.isArray(a) && a.length === n && a.every(v => int(v, -200000, 200000));
function clean(d) { // only known fields, only in the right shape, get passed on
  if (!d || typeof d !== 'object' || !nums(d.h, 21) || !Array.isArray(d.n) || d.n.length !== 3 || !int(d.n[0], 0, 15) || !int(d.n[1], 0, 15) || !int(d.n[2], 0, 99)) return null;
  const o = { n: d.n, h: d.h, c: (Array.isArray(d.c) ? d.c : []).filter(x => typeof x === 'string' && /^[a-z_]{2,16}$/.test(x)).slice(0, 7), k: int(d.k, -1, 9) ? d.k : -1, lv: int(d.lv, 1, 9999) ? d.lv : 1, pl: typeof d.pl === 'string' && /^(lobby|mine|sandbox|simon|hunt|L\d{1,2})?$/.test(d.pl) ? d.pl : '', t: d.t === 'H' || d.t === 'G' || int(d.t, 0, 9) ? d.t : null, z: int(d.z, 0, 9) ? d.z : 0, tag: d.tag ? 1 : 0, b: d.b ? 1 : 0 };
  if (Array.isArray(d.v)) o.v = d.v.slice(0, 4).filter(q => Array.isArray(q) && int(q[0], 0, 1e6) && typeof q[1] === 'string' && /^[A-Za-z0-9+/=]{1,300}$/.test(q[1])).map(q => [q[0], q[1]]);
  if (Array.isArray(d.m)) o.m = d.m.slice(0, 8).filter(a => nums(a, 7));
  return o;
}
wss.on('connection', (ws, req) => {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim(), ipKey = 'ip:' + hash(ip);
  if ([...all].filter(c => c.ipKey === ipKey).length >= PER_IP) return ws.close(1013, 'Too many connections');
  const c = { ws, ipKey, id: '', keys: [ipKey], room: 0, owner: false, mod: false, alive: true, n: 0, t: Date.now(), reps: 0 }; all.add(c);
  const hello = setTimeout(() => { if (!c.id) ws.close(); }, 8000);
  ws.on('pong', () => c.alive = true); ws.on('error', () => {}); ws.on('close', () => { clearTimeout(hello); leave(c); all.delete(c); });
  ws.on('message', raw => {
    const now = Date.now(); if (now - c.t > 1000) { c.t = now; c.n = 0; } if (++c.n > RATE) { if (c.n > RATE * 4) ws.close(1008, 'Too fast'); return; }
    let m; try { m = JSON.parse(raw); } catch (e) { return; } if (!m || typeof m !== 'object') return;
    if (!c.id) {
      if (m.t !== 'hi' || typeof m.cid !== 'string' || !/^[0-9a-f]{24}$/.test(m.cid)) return;
      c.owner = KEY.length >= 8 && typeof m.key === 'string' && same(m.key, KEY); c.keys.push('id:' + hash(m.cid)); const u = c.owner ? null : banOf(c.keys);
      if (u !== null) { say(c, { t: 'out', act: 'ban', until: u }); return setTimeout(() => ws.close(), 300); }
      c.mod = !c.owner && isMod(c.keys[1], m.pass); c.id = crypto.randomBytes(6).toString('hex'); return say(c, { t: 'hi', id: c.id, owner: c.owner, mod: c.mod, counts: counts() });
    }
    if (m.t === 'join' && int(m.n, 1, SERVERS)) { if (m.n === c.room) return; if (rooms[m.n].size >= ROOM && !c.owner) { say(c, { t: 'full' }); if (c.room) return; m.n = rooms.findIndex((r, i) => i && r.size < ROOM); if (m.n < 1) return; } leave(c); c.room = m.n; rooms[m.n].set(c.id, c); dirty = true; say(c, { t: 'in', n: m.n }); for (const o of rooms[m.n].values()) if (o !== c && o.last) say(c, { t: 'p', id: o.id, o: o.owner, g: o.mod, d: { ...o.last, v: undefined } }); return; }
    if (m.t === 'p' && c.room) { const d = clean(m.d); if (!d) return; if (!c.owner && (d.t === 'H' || d.t === 'G')) d.t = null; c.last = d; const s = JSON.stringify({ t: 'p', id: c.id, o: c.owner, g: c.mod, d }); for (const o of rooms[c.room].values()) if (o !== c) say(o, s); return; }
    if (m.t === 'report' && c.room && c.reps < 10) { const o = rooms[c.room].get(m.id); if (!o || !o.last) return; c.reps++; fs.appendFile(REPORTS, JSON.stringify({ at: new Date().toISOString(), server: c.room, player: o.last.n, id: o.id, keys: o.keys, from: c.id }) + '\n', () => {}); return; }
    if (m.t === 'mod' && (c.owner || c.mod)) {
      if (m.act === 'unban' && c.owner) { bans = {}; return saveBans(); }
      const o = c.room && rooms[c.room].get(m.id); if (!o || o.owner) return;
      if (m.act === 'promote' && c.owner) { const k = o.keys[1], on = !!m.on; mods[k] = on ? 1 : 0; saveMods(); for (const q of all) if (q.id && !q.owner && q.keys[1] === k) { q.mod = on; say(q, { t: 'role', mod: on, pass: on ? passFor(k) : '' }); } return; }
      if (m.act !== 'kick' && !(m.act === 'ban' && c.owner)) return; if (!c.owner && o.mod) return; let until = 0; // mods kick, only the owner bans
      if (m.act === 'ban') { until = m.ms === -1 ? -1 : Date.now() + Math.min(Math.max(+m.ms || 60000, 60000), 366 * 864e5); for (const k of o.keys) bans[k] = until; saveBans(); mods[o.keys[1]] = 0; saveMods(); }
      say(o, { t: 'out', act: m.act, until }); leave(o); setTimeout(() => o.ws.close(), 400);
    }
  });
});
server.listen(PORT, () => console.log('STILL VR is running on port ' + PORT + (KEY.length >= 8 ? '' : '  (set OWNER_KEY, 8+ characters, to use your owner powers)')));
