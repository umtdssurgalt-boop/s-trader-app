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

const NAMES = { oanda: 'OANDA XAU/USD', xau: BIN.xau.nm, paxg: BIN.paxg.nm };

// Эх үүсвэрийн дараалал: OANDA_TOKEN байвал OANDA (TradingView-тэй ижил), үгүй бол Binance.
function order(src, hasTok, ok) {
  src = (src || 'auto').trim().toLowerCase();
  if (src !== 'auto') return [src];
  const base = hasTok ? ['oanda', 'xau', 'paxg'] : ['xau', 'paxg'];
  return ok ? [ok, ...base.filter(x => x !== ok)] : base;
}

// limit лаа (хамгийн сүүлийн хаагдсан лаа хүртэл) буцаана. { d, src }
async function load(tf, limit, o = {}) {
  let err; const fails = [];
  for (const key of order(o.source, !!cleanTok(o.token), o.ok)) {
    try {
      let d = key === 'oanda' ? await oandaKlines(tf, limit + 1, o) : await binanceKlines(key, tf, limit + 1, o.endTime);
      if (o.closedOnly !== false) d = d.filter(b => b.x && b.t + TFMS[tf] <= Date.now());
      const seen = new Set(); d = d.filter(b => !seen.has(b.t) && seen.add(b.t)).sort((a, b) => a.t - b.t);
      d = d.slice(-limit).map(({ x, ...b }) => b);
      if (d.length < (o.min || 300)) throw new Error('өгөгдөл хангалтгүй (' + d.length + ')');
      return { d, src: key, fails };
    } catch (e) { err = new Error(`${NAMES[key] || key}: ${e.message}`); fails.push(err.message) }
  }
  throw err;
}

module.exports = { load, oandaKlines, binanceKlines, NAMES, GRAN, order, cleanTok };
