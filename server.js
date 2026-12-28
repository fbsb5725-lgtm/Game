// STILL VR public server: sends the game page and connects the players on it.
// Settings (environment variables): PORT, OWNER_KEY (your secret), DATA_DIR (where bans are kept)
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { WebSocketServer } = require('ws');
const PORT = process.env.PORT || 8080, KEY = process.env.OWNER_KEY || '', DATA = process.env.DATA_DIR || __dirname;
const SERVERS = 6, ROOM = 10, PER_IP = 4, MAX_MSG = 7000, RATE = 45;
const BANS = path.join(DATA, 'bans.json'), REPORTS = path.join(DATA, 'reports.log'), MODS = path.join(DATA, 'mods.json'), FLAGS = path.join(DATA, 'flags.json');
let bans = {}; try { bans = JSON.parse(fs.readFileSync(BANS, 'utf8')); } catch (e) {}
const saveBans = () => fs.writeFile(BANS, JSON.stringify(bans), () => {});
// reports for the owner and mods: who, which rule, when. Never any sound or words.
let flags = []; try { flags = JSON.parse(fs.readFileSync(FLAGS, 'utf8')).slice(-60); } catch (e) {}
let flagNo = flags.reduce((a, f) => Math.max(a, f.k), 0), flagT = null;
const saveFlags = () => { if (!flagT) flagT = setTimeout(() => { flagT = null; fs.writeFile(FLAGS, JSON.stringify(flags), () => {}); }, 1500); };
const showFlag = f => { let on = 0, id = ''; for (const c of all) if (c.id && c.keys[1] === f.who && c.room){ on = c.room; id = c.id; } return { k: f.k, why: f.why, n: f.n, s: f.s, at: f.at, c: f.c, on, id }; };
function addFlag(o, why) { // the same person and reason within ten minutes counts up instead of filling the list
  if (o.owner || !o.last) return; let f = flags.find(q => q.who === o.keys[1] && q.why === why && Date.now() - q.at < 6e5); if (f) { f.c = Math.min(999, f.c + 1); f.at = Date.now(); f.n = o.last.n; f.s = o.last.nn; } else { f = { k: ++flagNo, why, n: o.last.n, s: o.last.nn, at: Date.now(), c: 1, who: o.keys[1] }; flags.push(f); flags = flags.slice(-60); }
  saveFlags(); for (const c of all) if (c.id && (c.owner || c.mod) && c !== o) say(c, { t: 'rep', e: showFlag(f) });
}
let mods = {}; try { mods = JSON.parse(fs.readFileSync(MODS, 'utf8')); } catch (e) {}
const saveMods = () => fs.writeFile(MODS, JSON.stringify(mods), () => {});
const salt = KEY || 'still', hash = s => crypto.createHash('sha256').update(salt + '|' + s).digest('hex').slice(0, 24);
const same = (a, b) => { const x = Buffer.from(hash(a)), y = Buffer.from(hash(b)); return crypto.timingSafeEqual(x, y); };
// a mod's browser keeps a signed pass, so they stay a mod when a free server restarts and forgets its files
const passFor = idKey => crypto.createHmac('sha256', KEY).update('mod|' + idKey).digest('hex');
const isMod = (idKey, pass) => idKey in mods ? !!mods[idKey] : KEY.length >= 8 && typeof pass === 'string' && same(pass, passFor(idKey));
const banOf = keys => { for (const k of keys) { const u = bans[k]; if (u === undefined) continue; if (u !== -1 && u < Date.now()) { delete bans[k]; saveBans(); continue; } return u; } return null; };

const page = fs.readFileSync(path.join(__dirname, 'public', 'index.html'));
// the offline word listener: only the files in public/ear are served
const ear = new Map(), EAR = path.join(__dirname, 'public', 'ear');
(function add(dir, base) { let L = []; try { L = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; } for (const f of L) if (f.isDirectory()) add(path.join(dir, f.name), base + f.name + '/'); else ear.set(base + f.name, { data: fs.readFileSync(path.join(dir, f.name)), type: f.name.endsWith('.js') ? 'text/javascript; charset=utf-8' : f.name.endsWith('.wasm') ? 'application/wasm' : f.name.endsWith('.json') ? 'application/json' : f.name.endsWith('.txt') ? 'text/plain; charset=utf-8' : 'application/octet-stream' }); })(EAR, '/ear/');
const server = http.createServer((q, r) => {
  const url = q.url.split('?')[0];
  if (url === '/' || url === '/index.html') { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'permissions-policy': 'xr-spatial-tracking=(self), microphone=(self)' }); return r.end(page); }
  if (url === '/health') { r.writeHead(200); return r.end('ok'); }
  const f = ear.get(url); if (f) { r.writeHead(200, { 'content-type': f.type, 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff' }); return r.end(f.data); }
  r.writeHead(404); r.end('Not found');
});
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_MSG, verifyClient: ({ origin, req }) => { try { return !origin || new URL(origin).host === req.headers.host; } catch (e) { return false; } } });
const rooms = Array.from({ length: SERVERS + 1 }, () => new Map());
const codes = new Map(), roomOf = k => typeof k === 'string' ? codes.get(k) : rooms[k]; // private rooms: only people who know the code get in, and they vanish when empty
const counts = () => Object.fromEntries(rooms.map((m, i) => [i, m.size]).filter(([i, n]) => i && n));
const say = (c, m) => { if (c.ws.readyState === 1 && c.ws.bufferedAmount < 60000) c.ws.send(typeof m === 'string' ? m : JSON.stringify(m)); };
const all = new Set(); let dirty = false;
const leave = c => { if (!c.room) return; const R = roomOf(c.room); R.delete(c.id); const m = JSON.stringify({ t: 'x', id: c.id }); for (const o of R.values()) say(o, m); if (typeof c.room === 'string' && !R.size) codes.delete(c.room); c.room = 0; dirty = true; };
setInterval(() => { if (dirty) { dirty = false; const m = JSON.stringify({ t: 'n', counts: counts() }); for (const c of all) if (c.id) say(c, m); } }, 1000);
setInterval(() => { for (const c of all) { if (!c.alive) { c.ws.terminate(); continue; } c.alive = false; c.ws.ping(); } }, 20000);

const int = (v, a, b) => Number.isInteger(v) && v >= a && v <= b, nums = (a, n) => Array.isArray(a) && a.length === n && a.every(v => int(v, -200000, 200000));
// ------------------------------------------------------------ words: everything a player types goes through here first (the server checks it again)
const rot = t => t.replace(/[a-z]/g,c => String.fromCharCode((c.charCodeAt(0)-84)%26+97)), W_HARD = rot('shpx fuvg ovgpu phag avtt fntt snttbg ergneq chffl cravf intvan cbea frkl juber fyhg uvgyre genaal puvax xvxr nffubyr uragnv zbyrfg crqb xvyylbhefrys onfgneq cbeauho').split(' '), W_WORD = new Set(rot('frk nany phz obbo obbof gvgf gvggvrf qvpx pbpx encr encvfg anmv xlf nff fcvp pbba snt snttf avt ubzb ahqr ahqrf qnza chffvrf jgs fgsh qvyqb').split(' '));
function badWords(t){ const u = t.toLowerCase().replace(/[@4]/g,'a').replace(/3/g,'e').replace(/[1!|]/g,'i').replace(/0/g,'o').replace(/[$5]/g,'s').replace(/7/g,'t'), tight = u.replace(/[^a-z]/g,''), once = tight.replace(/(.)\1+/g,'$1'), parts = [...u.split(/[^a-z]+/),...t.toLowerCase().split(/[^a-z]+/)]; return W_HARD.some(w => tight.includes(w) || once.includes(w)) || parts.some(w => W_WORD.has(w)) || W_WORD.has(tight) || (/^(\S\s+){2,}\S$/.test(t.trim()) && W_WORD.has(tight)); }
const privateInfo = t => /(\d[\s\-().]*){7,}/.test(t) || /https?:|www\.|\.(com|net|org|gg|io)\b|\S@\S/i.test(t);
const okNick = n => typeof n === 'string' && /^[A-Z0-9][A-Z0-9 ]{0,10}[A-Z0-9]$/.test(n) && !badWords(n), okCode = c => typeof c === 'string' && /^[A-Z0-9]{2,10}$/.test(c) && !badWords(c);
function clean(d) { // only known fields, only in the right shape, get passed on
  if (!d || typeof d !== 'object' || !nums(d.h, 21) || !Array.isArray(d.n) || d.n.length !== 3 || !int(d.n[0], 0, 15) || !int(d.n[1], 0, 15) || !int(d.n[2], 0, 99)) return null;
  const o = { n: d.n, h: d.h, c: (Array.isArray(d.c) ? d.c : []).filter(x => typeof x === 'string' && /^[a-z_]{2,16}$/.test(x)).slice(0, 7), k: int(d.k, -1, 9) ? d.k : -1, lv: int(d.lv, 1, 9999) ? d.lv : 1, pl: typeof d.pl === 'string' && /^(lobby|mine|sandbox|simon|hunt|btm|L\d{1,2})?$/.test(d.pl) ? d.pl : '', t: d.t === 'H' || d.t === 'G' || d.t === 'K' || int(d.t, 0, 9) ? d.t : null, fg: Array.isArray(d.fg) && d.fg.length === 2 && d.fg.every(v => int(v, 0, 999)) ? d.fg : undefined, z: int(d.z, 0, 9) ? d.z : 0, tag: d.tag ? 1 : 0, b: d.b ? 1 : 0 };
  if (Array.isArray(d.v)) o.v = d.v.slice(0, 4).filter(q => Array.isArray(q) && int(q[0], 0, 1e6) && typeof q[1] === 'string' && /^[A-Za-z0-9+/=]{1,300}$/.test(q[1])).map(q => [q[0], q[1]]);
  const w = d.w, idOk = s => typeof s === 'string' && /^[0-9a-f]{12}$/.test(s);
  if (w && typeof w === 'object') { // Be the Monster: vote, countdown and round
    o.w = { v: int(w.v, 0, 7) ? w.v : -1, k: int(w.k, 0, 7) ? w.k : 0, i: w.i ? 1 : undefined, f: Array.isArray(w.f) && w.f.length === 5 && nums(w.f, 5) && int(w.f[0], 0, 999) && int(w.f[1], 1, 2) ? w.f : undefined, m: w.m ? 1 : 0, l: int(w.l, 0, 999) ? w.l : -1, t: int(w.t, 0, 2000) ? w.t : -1, e: int(w.e, 0, 3) ? w.e : 0, g: idOk(w.g) ? w.g : '', a: int(w.a, 0, 7) ? w.a : 0, c: Array.isArray(w.c) ? w.c.filter(idOk).slice(0, 16) : [], s: Array.isArray(w.s) ? w.s.filter(idOk).slice(0, 16) : undefined, x: Array.isArray(w.x) ? w.x.filter(q => Array.isArray(q) && idOk(q[0]) && int(q[1], 1, 3)).slice(0, 16).map(q => [q[0], q[1]]) : undefined, y: int(w.y, 0, 29) ? w.y : undefined };
    const r = w.r; if (r && typeof r === 'object' && int(r.i, 1, 1e6) && int(r.m, 0, 7) && idOk(r.o) && Array.isArray(r.p) && r.p.length > 1 && r.p.length <= 16 && r.p.every(idOk)) o.w.r = { i: r.i, m: r.m, o: r.o, p: r.p };
  }
  const q = d.q; if (q && typeof q === 'object' && nums(q.h, 21) && int(q.s, 0, 5)) o.q = { h: q.h, s: q.s, o: idOk(q.o) ? q.o : '' }; // the lobby regular
  if (okNick(d.nn)) o.nn = d.nn;
  if (d.bo && typeof d.bo === 'object' && Object.keys(d.bo).length < 22 && Object.values(d.bo).every(v => v === null || Number.isFinite(v) && Math.abs(v) < 1e7 || Array.isArray(v) && v.length === 4 && v.every(x => Number.isFinite(x)))) o.bo = d.bo; // the boss fight
  if (Array.isArray(d.gn) && d.gn.length === 3 && int(d.gn[0], -1, 3) && int(d.gn[1], -1, 3) && int(d.gn[2], 0, 999)) o.gn = d.gn; // the guns in your hands
  if (int(d.sm, 0, 7)) o.sm = d.sm; // a monster in the Sandbox
  if (Array.isArray(d.ch) && int(d.ch[0], 0, 1e9) && typeof d.ch[1] === 'string' && /^[ -~]{1,70}$/.test(d.ch[1]) && !badWords(d.ch[1]) && !privateInfo(d.ch[1])) o.ch = [d.ch[0], d.ch[1]]; // typed chat
  if (int(d.i, 0, 9999)) o.i = d.i;
  if (Array.isArray(d.kx) && d.kx.length === 6 && int(d.kx[0], 0, 1e7) && nums(d.kx.slice(0, 5), 5) && typeof d.kx[5] === 'string' && /^[\w-]{1,30}$/.test(d.kx[5])) o.kx = d.kx; // a monster is killing this player
  if (Array.isArray(d.r)) o.r = d.r.slice(0, 40).filter(a => nums(a, 6) && int(a[0], 0, 200000) && int(a[1], 0, 12)); // loose ore in the mines
  if (Array.isArray(d.rq) && int(d.rq[0], 0, 1e8) && idOk(d.rq[1]) && int(d.rq[2], 0, 200000)) o.rq = [d.rq[0], d.rq[1], d.rq[2]]; // asking someone for an ore
  if (Array.isArray(d.rg)) o.rg = d.rg.slice(0, 8).filter(a => Array.isArray(a) && int(a[0], 0, 1e8) && idOk(a[1])).map(a => [a[0], a[1]]);
  if (Array.isArray(d.px)) o.px = d.px.slice(0, 12).filter(a => nums(a, 10) && int(a[0], 0, 200) && int(a[1], 0, 1e6) && int(a[9], 0, 2)); // loose things people push and throw
  if (Array.isArray(d.sc) && d.sc.length === 5 && int(d.sc[0], 0, 255) && int(d.sc[1], 0, 999) && int(d.sc[2], 0, 20) && int(d.sc[3], 0, 999) && int(d.sc[4], 0, 199)) o.sc = d.sc; // SCP mode: blinking, pocket dimension, flood lights
  if (Array.isArray(d.m)) o.m = d.m.slice(0, 20).filter(a => nums(a, 7));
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
    if (m.t === 'join' && okCode(m.code)) { if (m.code === c.room) return say(c, { t: 'in', code: m.code }); const R = codes.get(m.code); if ((R && R.size >= ROOM && !c.owner) || (!R && codes.size >= 100)) return say(c, { t: 'full', cur: c.room || 1 }); leave(c); if (!codes.has(m.code)) codes.set(m.code, new Map()); const N = codes.get(m.code); c.room = m.code; N.set(c.id, c); dirty = true; say(c, { t: 'in', code: m.code }); for (const o of N.values()) if (o !== c && o.last) say(c, { t: 'p', id: o.id, o: o.owner, g: o.mod, d: { ...o.last, v: undefined, ch: undefined } }); return; }
    if (m.t === 'join' && int(m.n, 1, SERVERS)) { if (m.n === c.room) return; if (rooms[m.n].size >= ROOM && !c.owner) { say(c, { t: 'full' }); if (c.room) return; m.n = rooms.findIndex((r, i) => i && r.size < ROOM); if (m.n < 1) return; } leave(c); c.room = m.n; rooms[m.n].set(c.id, c); dirty = true; say(c, { t: 'in', n: m.n }); for (const o of rooms[m.n].values()) if (o !== c && o.last) say(c, { t: 'p', id: o.id, o: o.owner, g: o.mod, d: { ...o.last, v: undefined, ch: undefined } }); return; }
    if (m.t === 'p' && c.room) { const d = clean(m.d); if (!d) return; if (!c.owner && (d.t === 'H' || d.t === 'G' || (d.t === 'K' && !c.mod))) d.t = null; if (d.ch && d.ch[0] !== c.chN) { if (now - (c.chAt || 0) < 900) d.ch = undefined; else { c.chN = d.ch[0]; c.chAt = now; } } c.last = d; const s = JSON.stringify({ t: 'p', id: c.id, o: c.owner, g: c.mod, d }); for (const o of roomOf(c.room).values()) if (o !== c) say(o, s); return; }
    if (m.t === 'report' && c.room && c.reps < 10) { const o = roomOf(c.room).get(m.id); if (!o || !o.last) return; c.reps++; fs.appendFile(REPORTS, JSON.stringify({ at: new Date().toISOString(), server: c.room, player: o.last.n, id: o.id, keys: o.keys, from: c.id }) + '\n', () => {}); addFlag(o, c.mod ? 'mod' : 'player'); return; }
    if (m.t === 'flag' && c.room && (m.why === 'slur' || m.why === 'sexual')) { if (Date.now() - (c.flagAt || 0) < 15000) return; c.flagAt = Date.now(); addFlag(c, m.why); return; }
    if (m.t === 'reports' && (c.owner || c.mod)) return say(c, { t: 'reps', L: flags.slice(-20).reverse().map(showFlag) });
    if (m.t === 'clear' && (c.owner || c.mod) && int(m.k, 1, 1e9)) { flags = flags.filter(f => f.k !== m.k); saveFlags(); return; }
    if (m.t === 'mod' && (c.owner || c.mod)) {
      if (m.act === 'unban' && c.owner) { bans = {}; return saveBans(); }
      const o = c.room && roomOf(c.room).get(m.id); if (!o || o.owner) return;
      if (m.act === 'promote' && c.owner) { const k = o.keys[1], on = !!m.on; mods[k] = on ? 1 : 0; saveMods(); for (const q of all) if (q.id && !q.owner && q.keys[1] === k) { q.mod = on; say(q, { t: 'role', mod: on, pass: on ? passFor(k) : '' }); } return; }
      if (m.act !== 'kick' && !(m.act === 'ban' && c.owner)) return; if (!c.owner && o.mod) return; let until = 0; // mods kick, only the owner bans
      if (m.act === 'ban') { until = m.ms === -1 ? -1 : Date.now() + Math.min(Math.max(+m.ms || 60000, 60000), 366 * 864e5); for (const k of o.keys) bans[k] = until; saveBans(); mods[o.keys[1]] = 0; saveMods(); }
      say(o, { t: 'out', act: m.act, until }); leave(o); setTimeout(() => o.ws.close(), 400);
    }
  });
});
server.listen(PORT, () => console.log('STILL VR is running on port ' + PORT + (KEY.length >= 8 ? '' : '  (set OWNER_KEY, 8+ characters, to use your owner powers)')));
