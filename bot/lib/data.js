// Үнийн өгөгдөл: OANDA XAU/USD (TradingView-ийн "OANDA:XAUUSD"-тэй яг ижил) + Binance нөөц.
// TradingView нь FX/металлын chart-ыг брокерын BID үнээр зурдаг тул OANDA-аас price=B (bid) лаа татна.
'use strict';
const TFMS = { '1m': 6e4, '5m': 3e5, '15m': 9e5, '30m': 18e5, '1h': 36e5, '4h': 144e5, '1d': 864e5 };
const GRAN = { '1m': 'M1', '5m': 'M5', '15m': 'M15', '30m': 'M30', '1h': 'H1', '4h': 'H4', '1d': 'D' };
const OANDA_HOSTS = { practice: 'https://api-fxpractice.oanda.com', live: 'https://api-fxtrade.oanda.com' };

const cleanTok = s => String(s || '').trim().replace(/^['"]|['"]$/g, '').replace(/^Bearer\s+/i, '').trim();

// Нэг хүсэлт. to (ms) өгвөл түүнээс өмнөх count лааг буцаана. Хаагдаагүй (complete=false) лаа x:false-тэй.
async function oandaFetch(env, tok, tf, count, to) {
  const g = GRAN[tf]; if (!g) throw new Error('OANDA: хүрээ ' + tf + ' дэмжихгүй');
  const q = `price=B&granularity=${g}&count=${Math.min(5000, count)}${to ? '&to=' + Math.floor(to / 1000) : ''}` +
    (g === 'D' || g === 'H4' ? '&dailyAlignment=17&alignmentTimezone=America%2FNew_York' : '');
  const r = await fetch(`${OANDA_HOSTS[env]}/v3/instruments/XAU_USD/candles?${q}`, {
    headers: { Authorization: 'Bearer ' + tok, 'Accept-Datetime-Format': 'UNIX' }, signal: AbortSignal.timeout(15000) });
  if (r.status === 401 || r.status === 403) { let m = ''; try { m = (await r.json()).errorMessage || '' } catch (x) { } const e = new Error('OANDA token буруу эсвэл ' + env + ' дансных биш (HTTP ' + r.status + (m ? ' — ' + m : '') + ')'); e.auth = true; throw e }
  if (!r.ok) { let m = ''; try { m = (await r.json()).errorMessage || '' } catch (e) { } throw new Error('OANDA HTTP ' + r.status + (m ? ' — ' + m : '')) }
  const j = await r.json();
  return (j.candles || []).filter(c => c.bid).map(c => ({ t: Math.round(+c.time * 1000), o: +c.bid.o, h: +c.bid.h, l: +c.bid.l, c: +c.bid.c, v: +c.volume || 0, x: !!c.complete }));
}

// practice / live-ийг token-оор нь автоматаар танина (эхлээд OANDA_ENV, дараа нь нөгөөг нь).
let ENV_OK = null;
async function oandaKlines(tf, limit, o = {}) {
  const tok = cleanTok(o.token);
  if (!tok) throw new Error('OANDA_TOKEN алга');
  // Нууцыг задлахгүйгээр token-ы хэлбэрийг шалгана (v20 token = 32 hex - 32 hex, нийт 65 тэмдэгт).
  const shape = `token ${tok.length} тэмдэгт, ${/^[0-9a-f]{32}-[0-9a-f]{32}$/i.test(tok) ? 'хэлбэр зөв' : 'хэлбэр v20 token биш (32hex-32hex байх ёстой)'}${/\s/.test(tok) ? ', дунд нь зай/мөр шилжилт байна' : ''}`;
  const pref = (o.env || '').trim().toLowerCase();
  const envs = ENV_OK ? [ENV_OK] : pref === 'live' ? ['live', 'practice'] : pref === 'practice' ? ['practice', 'live'] : ['practice', 'live'];
  let err;
  for (const env of envs) {
    try {
      let out = [], to = o.endTime || null;
      while (out.length < limit) {
        const want = Math.min(5000, limit - out.length), a = await oandaFetch(env, tok, tf, want, to);
        if (!a.length) break;
        out = a.concat(out); to = a[0].t;
        if (a.length < want) break;
      }
      ENV_OK = env;
      return out;
    } catch (e) { err = err && err.auth && e.auth ? Object.assign(new Error(err.message + ' · ' + e.message), { auth: true }) : e; if (!e.auth) break }
  }
  if (err && err.auth) err.message += ' [' + shape + ']';
  throw err;
}

const BIN = {
  xau: { nm: 'Binance XAU/USDT', urls: ['https://fapi.binance.com/fapi/v1/klines?symbol=XAUUSDT'] },
  paxg: { nm: 'Binance PAXG/USDT', urls: ['https://api.binance.com/api/v3/klines?symbol=PAXGUSDT', 'https://data-api.binance.vision/api/v3/klines?symbol=PAXGUSDT'] },
};
async function binanceKlines(key, tf, limit, endTime) {
  let err;
  for (const u of BIN[key].urls) {
    try {
      let out = [], end = endTime || null;
      while (out.length < limit) {
        const want = Math.min(1000, limit - out.length);
        const r = await fetch(`${u}&interval=${tf}&limit=${want}${end ? '&endTime=' + end : ''}`, { signal: AbortSignal.timeout(15000) });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const a = (await r.json()).map(k => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5], x: k[6] < Date.now() }));
        if (!a.length) break; out = a.concat(out); end = a[0].t - 1; if (a.length < want) break;
      }
      return out;
    } catch (e) { err = new Error(`${u.split('/')[2]}: ${e.message}`) }
  }
  throw err;
}

// ---------- Twelve Data (XAU/USD spot, үнэгүй key: 8 хүсэлт/мин, 800/өдөр) ----------
// Хүсэлт хэмнэхийн тулд 1м лааг кэшлэж (state), 5м/15м/30м/1ц-ийг 1м-ээс нийлүүлж бүтээнэ → нэг run = ихэвчлэн 1 хүсэлт.
// Хүрээний кэш анх хоосон эсвэл тасарсан үед л тухайн хүрээг шууд татна (нэг удаа).
// Twelve Data амралтын өдөр ч XAU/USD "үнэ" өгдөг — TradingView/брокерт тэр үед лаа байхгүй тул хасна.
// Алтны зах: Баасан 17:00 NY → Ням 18:00 NY хаалттай, мөн өдөр бүр 17:00–18:00 NY завсарлага.
const NYF = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', hourCycle: 'h23' });
function goldClosed(t) {
  const p = {}; NYF.formatToParts(t).forEach(x => p[x.type] = x.value);
  const h = +p.hour; return p.weekday === 'Sat' || (p.weekday === 'Fri' && h >= 17) || (p.weekday === 'Sun' && h < 18) || h === 17;
}
const openBars = a => a.filter(b => !goldClosed(b[0]));
const TDI = { '1m': '1min', '5m': '5min', '15m': '15min', '30m': '30min', '1h': '1h', '4h': '4h', '1d': '1day' };
async function tdFetch(key, tf, n) {
  const u = `https://api.twelvedata.com/time_series?symbol=XAU/USD&interval=${TDI[tf]}&outputsize=${Math.min(5000, Math.max(2, n))}&timezone=UTC&order=ASC&apikey=${encodeURIComponent(key)}`;
  const r = await fetch(u, { signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.status === 'error') throw new Error(`Twelve Data ${j.code || r.status}: ${j.message || 'алдаа'}`);
  return openBars((j.values || []).map(v => [Date.parse(v.datetime.replace(' ', 'T') + 'Z'), +v.open, +v.high, +v.low, +v.close]).filter(b => b[0] && b[4]));
}
const mergeBars = (a, b) => { const m = new Map(a.map(x => [x[0], x])); for (const x of b) m.set(x[0], x); return [...m.values()].sort((x, y) => x[0] - y[0]) };
// 1м лаанаас том хүрээний лааг бүтээнэ (UTC-ээр зэрэгцсэн — TradingView-ийн ≤1ц лаатай ижил).
function aggregate(m1, ms, from) {
  const out = new Map();
  for (const b of m1) {
    const k = Math.floor(b[0] / ms) * ms; if (k < from) continue;
    const o = out.get(k);
    if (!o) out.set(k, [k, b[1], b[2], b[3], b[4]]); else { o[2] = Math.max(o[2], b[2]); o[3] = Math.min(o[3], b[3]); o[4] = b[4] }
  }
  return [...out.values()];
}
// Нэг run-д нэг удаа дуудна. cache = state.td (bot state.json-д хадгалагдана).
async function tdSync(cache, tfs, key, now = Date.now(), log = () => { }) {
  cache.m1 = openBars(cache.m1 || []); cache.tf = cache.tf || {};
  for (const k in cache.tf) if (TFMS[k] <= 36e5) cache.tf[k] = openBars(cache.tf[k]);
  let calls = 0;
  const last = cache.m1.length ? cache.m1[cache.m1.length - 1][0] : 0;
  const need = last && now - last < 3 * 864e5 ? Math.ceil((now - last) / 6e4) + 3 : 1500;
  const a = await tdFetch(key, '1m', need); calls++;
  cache.m1 = mergeBars(cache.m1, a).slice(-1500);
  const first = cache.m1.length ? cache.m1[0][0] : Infinity;
  for (const tf of tfs) {
    if (tf === '1m') continue;
    const ms = TFMS[tf]; let c = cache.tf[tf] || [];
    const lastT = c.length ? c[c.length - 1][0] : 0;
    // 4ц+ эсвэл кэш тасарсан (1м кэшээс өмнө дууссан) бол шууд татна
    if (ms > 36e5 || !c.length || lastT + ms < first) {
      if (ms > 36e5 && c.length && (now - lastT < ms + 6e5 || goldClosed(now))) { /* шинэ 4ц/1ө лаа хаагдаагүй эсвэл зах хаалттай — хүсэлт хэмнэнэ */ }
      else { c = mergeBars(c, await tdFetch(key, tf, 1100)); calls++ }
    }
    if (ms <= 36e5) {
      // 1м кэшээр бүрэн хамрагдсан лаанууд + сүүлийн 2 лааг (нөхөгдөөгүй минут байж болох) дахин бүтээнэ
      const from = Math.ceil(first / ms) * ms, lt = c.length ? c[c.length - 1][0] : 0, start = Math.max(from, lt - 2 * ms);
      c = mergeBars(c.filter(b => b[0] < start), aggregate(cache.m1, ms, start));
    }
    cache.tf[tf] = c.slice(-1100);
  }
  cache.at = now; cache.calls = (cache.day === new Date(now).toISOString().slice(0, 10) ? cache.calls || 0 : 0) + calls; cache.day = new Date(now).toISOString().slice(0, 10);
  log(`Twelve Data: ${calls} хүсэлт (өнөөдөр ${cache.calls}/800)`);
  return calls;
}
function tdBars(cache, tf) {
  const a = tf === '1m' ? cache.m1 : (cache.tf || {})[tf];
  if (!a || !a.length) throw new Error('кэш хоосон');
  return a.map(b => ({ t: b[0], o: b[1], h: b[2], l: b[3], c: b[4], v: 0, x: true }));
}

// ---------- MT5 (OANDA Global) EA-ийн bid лаа (mt5/OT_Feed.mq5 → workflow_dispatch input "mt5") ----------
// EA 1м лаа хаагдах бүрт бот-ын workflow-ийг өөрийн лаатай нь дуудна. Мөрүүд (CSV):
//   V,1,<at UTC сек>,<сервер−GMT сек>,<symbol>,<bid>,<ask>,<server>
//   B,<tf>,<лааны нээлт, СЕРВЕРИЙН цагаар сек>,o,h,l,c      (зөвхөн хаагдсан лаа)
//   END
// Ихэнх MT5 брокер (OANDA орно) сервер цаг = Нью-Йорк + 7ц (17:00 NY = 00:00) тул зуны цагийн шилжилтийг
// лаа бүрт тусад нь тооцно. Сервер өөр бүстэй бол EA-гийн одоогийн зөрүүг тогтмолоор хэрэглэнэ.
const NYO = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', timeZoneName: 'shortOffset' });
const nyOff = t => { const m = (NYO.formatToParts(t).find(x => x.type === 'timeZoneName') || {}).value.match(/GMT([+-]\d+)/); return (m ? +m[1] : -5) * 3600 };
const MT5_CAP = { '1m': 1500 };
function mt5Ingest(cache, csv, now = Date.now()) {
  const L = String(csv || '').split(/\r?\n|\\n|;/).map(s => s.trim()).filter(Boolean);
  const v = (L.find(l => l.startsWith('V,')) || '').split(',');
  if (v[1] !== '1' || !L.includes('END')) throw new Error('MT5 feed буруу хэлбэр (V,1 … END алга)');
  const at = +v[2] * 1000, off = +v[3];
  if (!(at > 1.6e12) || at > now + 3e5 || !isFinite(off)) throw new Error('MT5 feed цаг буруу');
  const ny7 = Math.abs(off - (nyOff(at) + 7 * 3600)) < 60;   // сервер = NY+7 эсэх
  const toUtc = ts => ny7 ? ts - (nyOff((ts - off) * 1000) + 7 * 3600) : ts - off;
  const add = {};
  for (const l of L) {
    if (!l.startsWith('B,')) continue;
    const [, tf, ts, o, h, lo, c] = l.split(','), ms = TFMS[tf];
    if (!ms || !(+c > 0)) continue;
    const t = toUtc(+ts) * 1000;
    if (t + ms > at + 5e3) continue;                             // хаагдаагүй лаа
    (add[tf] = add[tf] || []).push([t, +o, +h, +lo, +c]);
  }
  cache.tf = cache.tf || {};
  let n = 0;
  for (const tf in add) { n += add[tf].length; cache.tf[tf] = mergeBars(cache.tf[tf] || [], add[tf]).slice(-(MT5_CAP[tf] || 1100)) }
  if (at >= (cache.at || 0)) Object.assign(cache, { at, off, ny7, sym: v[4] || '', bid: +v[5] || null, ask: +v[6] || null, srv: v[7] || '' });
  return n;
}
// Ашиглаж болох эсэх: EA сүүлийн 3 минутад ирсэн (зах хаалттай үед 3 хоног) бөгөөд хүрээ бүрт ≥ min лаа.
function mt5Fresh(cache, tfs, now = Date.now(), min = 300) {
  if (!cache || !cache.at) return { ok: false, why: 'MT5 feed ирээгүй' };
  const age = now - cache.at;
  if (age > (goldClosed(now) ? 3 * 864e5 : 3 * 6e4)) return { ok: false, why: `MT5 feed ${Math.round(age / 6e4)} мин хуучирсан` };
  const short = tfs.filter(tf => ((cache.tf || {})[tf] || []).length < min);
  return { ok: true, age, short };
}
function mt5Bars(cache, tf) {
  const a = ((cache || {}).tf || {})[tf];
  if (!a || !a.length) throw new Error('MT5 кэш хоосон (' + tf + ')');
  return a.map(b => ({ t: b[0], o: b[1], h: b[2], l: b[3], c: b[4], v: 0, x: true }));
}

const NAMES = { mt5: 'MT5 OANDA XAUUSD (bid)', td: 'Twelve Data XAU/USD', oanda: 'OANDA XAU/USD', xau: BIN.xau.nm, paxg: BIN.paxg.nm };

// Эх үүсвэрийн дараалал: OANDA_TOKEN байвал OANDA (TradingView-тэй ижил), үгүй бол Binance.
// MT5 feed шинэ бол үргэлж эхэнд (TradingView OANDA-тай яг ижил bid); MT5 унтарсан үед Twelve Data нөөц.
function order(src, hasTok, ok, hasTd, hasMt5) {
  src = (src || 'auto').trim().toLowerCase();
  if (src === 'mt5') return hasTd ? ['mt5', 'td'] : ['mt5'];
  if (src !== 'auto') return [src];
  const base = [...(hasTd ? ['td'] : []), ...(hasTok ? ['oanda'] : []), 'xau', 'paxg'];
  const b = ok && ok !== 'mt5' ? [ok, ...base.filter(x => x !== ok)] : base;
  return hasMt5 ? ['mt5', ...b] : b;
}

// limit лаа (хамгийн сүүлийн хаагдсан лаа хүртэл) буцаана. { d, src }
async function load(tf, limit, o = {}) {
  let err; const fails = [];
  for (const key of order(o.source, !!cleanTok(o.token), o.ok, !!o.td, !!o.mt5)) {
    try {
      if (key === 'td' && !o.td) throw new Error('TWELVEDATA_KEY алга');
      if (key === 'mt5' && !o.mt5) throw new Error('MT5 feed алга эсвэл хуучирсан');
      let d = key === 'mt5' ? mt5Bars(o.mt5, tf) : key === 'td' ? tdBars(o.td, tf) : key === 'oanda' ? await oandaKlines(tf, limit + 1, o) : await binanceKlines(key, tf, limit + 1, o.endTime);
      if (o.closedOnly !== false) d = d.filter(b => b.x && b.t + TFMS[tf] <= Date.now());
      const seen = new Set(); d = d.filter(b => !seen.has(b.t) && seen.add(b.t)).sort((a, b) => a.t - b.t);
      d = d.slice(-limit).map(({ x, ...b }) => b);
      if (d.length < (o.min || 300)) throw new Error('өгөгдөл хангалтгүй (' + d.length + ')');
      return { d, src: key, fails };
    } catch (e) { err = new Error(`${NAMES[key] || key}: ${e.message}`); fails.push(err.message) }
  }
  throw err;
}

module.exports = { mt5Ingest, mt5Fresh, mt5Bars, goldClosed, tdSync, tdFetch, aggregate, load, oandaKlines, binanceKlines, NAMES, GRAN, order, cleanTok };
