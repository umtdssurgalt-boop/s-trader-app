#!/usr/bin/env node
// S Trader — OT Telegram дохио бот (24/7).
// Аппын (index.html) OT / шилжүүлэгч илрүүлэлтийг яг тэр чигээр нь ашиглаж, шинэ дохиог Telegram руу илгээнэ.
//   node bot/bot.js            — нэг удаа шалгана (GitHub Actions cron 5 мин тутам)
//   node bot/bot.js --loop     — VPS / компьютер дээр тасралтгүй (60 сек тутам)
//   node bot/bot.js --chatid   — ботод бичсэн чатуудын ID-г харуулна
//   node bot/bot.js --test     — туршилтын мессеж илгээнэ
'use strict';
const fs = require('fs');
const path = require('path');
const { loadCore } = require('./lib/core');
const C = loadCore();
const SH = require('./lib/shift');
const PAPER = require('./lib/paper');
const HT = require('./lib/htf');
const MT5 = require('./lib/mt5');
const FT = require('./lib/filter');

const ENV = process.env;
const TOKEN = (ENV.TELEGRAM_BOT_TOKEN || '').trim().replace(/^['"]|['"]$/g, '').replace(/^bot(?=\d)/i, '').replace(/^.*api\.telegram\.org\/bot/i, '').split('/')[0].trim();
let CHAT = (ENV.TELEGRAM_CHAT_ID || '').trim();
const TFS = (ENV.BOT_TFS || '1m,5m,15m,30m,1h').split(',').map(s => s.trim()).filter(Boolean);
const EVENTS = new Set((ENV.BOT_EVENTS || 'start,signal,setup,entry,result').split(',').map(s => s.trim()));
const USD = +ENV.BOT_PROFIT_USD || 100;            // TP3 хүрэхэд олох ашиг ($)
const MAXL = +ENV.BOT_MAX_LOSS_USD || 50;          // SL хүрэхэд алдах дээд хязгаар ($) — lot үүнээс хэтрэхгүй
const SRC = (ENV.BOT_SOURCE || 'auto').trim();      // auto | mt5 | td | oanda | xau | paxg
const DATA = require('./lib/data');
const OANDA = { token: ENV.OANDA_TOKEN || '', env: ENV.OANDA_ENV || '' };
// Хүмүүс ихэвчлэн бүтэн URL эсвэл "apikey=..." хуулдаг тул зөвхөн key-г нь салгаж авна.
const TDKEY = (() => { let k = String(ENV.TWELVEDATA_KEY || '').trim(); const m = k.match(/apikey=([^&\s'"]+)/i); if (m) k = m[1]; return k.replace(/['"\s]/g, '') })();
const tdShape = k => `key ${k.length} тэмдэгт${/^[0-9a-f]{32}$/i.test(k) ? ', хэлбэр зөв (32 hex)' : ', 32 hex тэмдэгт байх ёстой'}`;
let TDC = null;   // Twelve Data лааны кэш (state.td) — энэ run-д амжилттай шинэчлэгдсэн бол л ашиглана
// MT5 EA (mt5/OT_Feed.mq5) workflow-ийг дуудахдаа өөрийн bid лааг MT5_FEED-ээр дамжуулна → state.mt5 кэшид нэгтгэнэ.
let MT5C = null;  // энэ run-д ашиглах MT5 кэш (шинэ байвал)
function syncMt5(S, tfs) {
  MT5C = null;
  if (!['auto', 'mt5'].includes(SRC.toLowerCase())) return null;
  const raw = ENV.MT5_FEED || (ENV.MT5_FEED_FILE && fs.existsSync(ENV.MT5_FEED_FILE) ? fs.readFileSync(ENV.MT5_FEED_FILE, 'utf8') : '');
  if (raw.trim()) {
    S.mt5 = S.mt5 || {};
    try { const n = DATA.mt5Ingest(S.mt5, raw); log(`MT5 feed: ${n} лаа ирлээ (${S.mt5.srv || '?'} ${S.mt5.sym || ''}, bid ${S.mt5.bid}, ${Math.round((Date.now() - S.mt5.at) / 1000)} сек өмнө)`) }
    catch (e) { log('⚠️ MT5 feed:', e.message) }
  }
  const f = DATA.mt5Fresh(S.mt5, tfs);
  if (!f.ok) { if (S.mt5) log('MT5:', f.why, '→ нөөц эх үүсвэр'); return f }
  MT5C = S.mt5;
  if (f.short.length) log(`MT5: ${f.short.join(',')} хүрээнд түүх дутуу (EA ачаалж байна) → тэдгээрт нөөц эх үүсвэр`);
  return f;
}
async function syncTd(S, need = true) {
  TDC = null;
  if (!need) { if (S.td && S.td.at) log('Twelve Data: MT5 ажиллаж байгаа тул хүсэлт хэмнэв'); return }
  if (!TDKEY || !['auto', 'td'].includes(SRC.toLowerCase())) return;
  S.td = S.td || {};
  if (S.td.at && Date.now() - S.td.at < 110e3) { TDC = S.td; return }   // --loop горимд хүсэлт хэмнэнэ (≤ 1 хүсэлт / 2 мин)
  try { await DATA.tdSync(S.td, [...new Set([...RUN_TFS, ...(PCFG.tfs || []), ...APP_TFS, ...(FCFG.on ? FT.VTFS : [])])], TDKEY, Date.now(), log); TDC = S.td }
  catch (e) { log('⚠️ Twelve Data:', e.message + (/401|apikey/i.test(e.message) ? ` [${tdShape(TDKEY)}]` : '')); if (S.td.at && Date.now() - S.td.at < 15 * 6e4) TDC = S.td }
}
const APP = ENV.BOT_APP_URL || 'https://umtdssurgalt-boop.github.io/s-trader-app/';
const STATE_FILE = ENV.STATE_FILE || path.join(__dirname, 'state.json');
const PCFG = PAPER.cfgFrom(ENV);
const PAPER_FILE = ENV.PAPER_FILE || path.join(__dirname, 'paper.json');
const PAPER_SE_FILE = ENV.PAPER_SE_FILE || path.join(path.dirname(PAPER_FILE), 'paper-se.json');   // ⚡ entry-ийн тусдаа данс
// ⚡ Шилжүүлэгчийн эхэнд entry (аппын seOf) — зөвхөн 1m. Тусдаа $500 paper данс арилжаална (PAPER_SE); paper нээгээгүй дохионы үр дүнг ажиглалтаар бүртгэнэ.
const numEnv = (k, def) => ENV[k] !== undefined && ENV[k] !== '' && !isNaN(+ENV[k]) ? +ENV[k] : def;
const SE = {
  on: !/^(0|false|off|no)$/i.test(ENV.BOT_SE || ''), tf: '1m',
  o: { seUsd: numEnv('BOT_SE_USD', 90), seSl: numEnv('BOT_SE_SL', 30), seM: numEnv('BOT_SE_M', 0), seRR: numEnv('BOT_SE_RR', 0.5), seBe: numEnv('BOT_SE_BE', -33.33), seHold: !/^(0|false|off|no)$/i.test(ENV.BOT_SE_HOLD || '') }   // BE: ашиг ≈ $30 (TP $90-ийн ⅓) хүрэхэд
};
const SECFG = PAPER.seCfg(PCFG, ENV, SE.o);
const MCFG = MT5.cfgFrom(ENV);                                   // MT5 EA-д зориулсан signals.csv (MT5_FILE заасан үед)
PCFG.se = false;   // OT данс ⚡ entry нээхгүй (хуучин нээлттэйг нь дуустал удирдана)
const RUN_TFS = SE.on && !TFS.includes(SE.tf) ? [...TFS, SE.tf] : TFS;
// Entry шүүлтүүр: богино шилжүүлэгч, 5 нөхцөл ≥ 75%, олон цаг / scalp чиглэл — signal, paper хоёуланд (lib/filter.js)
const FCFG = FT.cfgFrom(ENV);
if (FCFG.on) Object.assign(SECFG.seO, { shift: FCFG.se ? FCFG.shift : 0, day: FCFG.day, kz: FCFG.kz, htf: FCFG.htf, sweep: FCFG.sweep });   // апп, dashboard дүрмээ эндээс уншина
let VB = {};
// Нэг бүтэц дээр 3 оролт: A+ нээгдсэн шилжүүлэгч дээр Pullback, OT Setup-ын шалгуурыг сулруулна (SEQ_ENTRY=off → унтраана)
const SEQ = !/^(0|off|false|no)$/i.test(String(ENV.SEQ_ENTRY || '').trim());
let seq = null;
const flt0 = FCFG.on ? FT.make(FCFG, () => VB) : null;
const flt = flt0 && (q => flt0(!q.start && seq && seq(q.tf, q.s, q.tC) ? { ...q, seq: 1 } : q));
const TFL = { '1m': '1м', '5m': '5м', '15m': '15м', '30m': '30м', '1h': '1ц', '4h': '4ц' };

const SOURCES = Object.fromEntries(Object.entries(DATA.NAMES).map(([k, nm]) => [k, { nm }]));

const f2 = x => x == null || isNaN(x) ? '—' : x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(0, 19), ...a);

// ---------- state ----------
function loadState() { try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) } catch (e) { return { sent: {} } } }
function saveState(S) {
  const cut = Date.now() - 5 * 864e5;
  for (const k in S.sent) if (S.sent[k] < cut) { delete S.sent[k]; if (S.lots) delete S.lots[k.replace(/\|entry$/, '')] }
  fs.writeFileSync(STATE_FILE, JSON.stringify(S));
}

// ---------- Telegram ----------
async function tg(method, body) {
  const r = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) {
    if (r.status === 404 || r.status === 401) throw new Error(`Telegram token буруу байна (${j.description || r.status}). BotFather-ийн өгсөн token-ыг бүтнээр нь (жишээ: 123456789:AAH...) TELEGRAM_BOT_TOKEN secret-д дахин хадгална уу. Урд/хойно нь зай, "bot" үг, хашилт бүү оруул.`);
    throw new Error(`Telegram ${method}: ${j.description || r.status}`);
  }
  return j.result;
}
async function send(text) {
  if (!CHAT) throw new Error('TELEGRAM_CHAT_ID алга');
  for (let a = 0; a < 3; a++) {
    try { return await tg('sendMessage', { chat_id: CHAT, text, parse_mode: 'HTML', disable_web_page_preview: true }) }
    catch (e) { if (a === 2) throw e; await sleep(1500 * (a + 1)) }
  }
}
async function findChat(S) {
  if (CHAT) return CHAT;
  if (S.chat) return (CHAT = S.chat);
  const up = await tg('getUpdates', { limit: 50 });
  const m = up.map(u => u.message || u.channel_post || u.my_chat_member).filter(Boolean).pop();
  if (!m) return null;
  CHAT = S.chat = String(m.chat.id);
  await send(`✅ <b>S Trader OT бот холбогдлоо</b>\nЭнэ чатын ID: <code>${CHAT}</code>\nХүрээ: ${TFS.map(k => TFL[k] || k).join(', ')} · TP3 = $${USD}`);
  return CHAT;
}

// ---------- өгөгдөл ----------
let SRC_OK = null, FAIL_LOGGED = 0;
async function klines(tf, limit = 1000) {
  const r = await DATA.load(tf, limit, { source: SRC, ok: SRC_OK, ...OANDA, td: TDC, mt5: MT5C });
  if (r.fails.length && !FAIL_LOGGED) { FAIL_LOGGED = 1; log('⚠️ үнийн эх үүсвэр алдаа:', r.fails.join(' | ')) }
  if (SRC_OK && SRC_OK !== r.src) log('⚠️ эх үүсвэр солигдлоо:', SRC_OK, '→', r.src);
  SRC_OK = r.src;
  return r.d;
}

// ---------- мэдээ (ForexFactory + аппын суурилуулсан FOMC/CPI/NFP хуваарь) ----------
async function loadNews(S) {
  const now = Date.now();
  if (!S.news || now - (S.news.at || 0) > 3 * 36e5) {
    try {
      const r = await fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json', { signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      const ev = j.filter(e => e.impact === 'High' && e.country === 'USD').map(e => ({ t: new Date(e.date).getTime(), title: e.title }));
      S.news = { at: now, ev };
    } catch (e) { log('⚠️ мэдээний календарь:', e.message); if (S.news) S.news.at = now - 2 * 36e5 } // 1 цагийн дараа дахин оролдоно
  }
  const live = (S.news && S.news.ev) || [];
  const fixed = (C.NEWS_FIXED || []).filter(e => e.imp === 'High' && !live.some(x => Math.abs(x.t - e.t) < 6e4)).map(e => ({ t: e.t, title: e.title }));
  return [...live, ...fixed].filter(e => e.t > now - 864e5 && e.t < now + 8 * 864e5).sort((a, b) => a.t - b.t);
}
let NEWS = [];
const NEWS_MIN = PCFG.newsMin || 30;
function newsNear(t) { return NEWS.find(x => Math.abs(x.t - t) <= NEWS_MIN * 6e4) }
const hmUB = t => new Date(t).toLocaleTimeString('mn-MN', { timeZone: 'Asia/Ulaanbaatar', hour: '2-digit', minute: '2-digit', hour12: false });

// ---------- шинжилгээ ----------
const lotOf = (e, tp, sl) => Math.max(0.01, Math.min(Math.round(USD / (Math.abs(tp - e) * 100) * 100) / 100, Math.floor(MAXL / (Math.abs(e - sl) * 100) * 100) / 100));
const FL = { trend: 'Трендийн дагуу', span: 'Том лаа дамнасан', kz: 'Killzone', run: '≥3 лаа', disp: 'Хүчтэй шилж.', zone: 'Zone-д хүрсэн', fib: 'PB 38–62%' };
function checks(f) { return f ? Object.keys(FL).map(k => `${f[k] ? '✓' : '✗'} ${FL[k]}`).join(' · ') : '' }

function analyse(d, tf) {
  const n = d.length, atr = C.atrAdx(d).atr[n - 1], ev = [];
  const tOf = i => d[Math.min(n - 1, Math.max(0, i))].t, end = d[n - 1].t + C.TFMS[tf];
  // q = шүүлтүүрийн асуулга: T агшинд (limit entry — хүрэх лаа нээгдэхээс өмнө) харагдаж байсан мэдээллээр шалгана
  for (const s of [1, -1]) {
    const dd = s > 0 ? d : C.negD(d), F = v => v == null ? v : s * v, side = s > 0 ? 'BUY' : 'SELL', arrow = s > 0 ? '🟢▲' : '🔴▼';
    // 1) Шилжүүлэгч (үндсэн хөдөлгөөн дуусах үе)
    const S = C.shCore0(dd, atr, 1.0) || C.shCore0(dd, atr, 0.65);
    if (S) {
      const id = `${tf}|${s}|${tOf(S.C.i)}`, q = { tf, s, T: end, tC: tOf(S.C.i), tD: tOf(S.hi.i), tr: S.tr, main: S.main };
      if (S.s1i != null) ev.push({ type: 'start', key: id + '|start', q: { ...q, pre: 1 }, t: tOf(S.s1i), text:
        `⚡ <b>OT эхэлж байна — ${side} шилжүүлэгч</b> · ${TFL[tf]}\nҮндсэн хөдөлгөөний дараах pullback-аас ${s > 0 ? 'өсөх' : 'буурах'} шилжүүлэгч эхэлсэн (${S.run} лаа дараалан).\nҮ0 ${f2(F(S.A.p))} · Ш0 ${f2(F(S.C.p))} · одоо ${f2(d[n - 1].c)}` });
      if (S.s2i != null) {
        const T1 = F(S.T1), sl = F(S.sl), tp = F(S.tS), rr = Math.abs(tp - T1) / Math.abs(T1 - sl);
        ev.push({ type: 'signal', key: id + '|signal', q, t: tOf(S.s2i), text:
          `📣 <b>OT Setup — арилжааны дохио · ${side}</b> ${arrow} · ${TFL[tf]}\nҮндсэн хөдөлгөөний ${s > 0 ? 'оргил' : 'ёроол'} (B ${f2(F(S.B.p))}) эвдэрлээ. Pullback-ийг хүлээ:\n` +
          `• ${side} limit (1): <b>${f2(T1)}</b> <i>(урьдчилсан)</i>\n• SL (Ш0): ${f2(sl)}\n• TP3 (Ү2): ${f2(tp)} · RR 1:${rr.toFixed(2)} · lot ≈ ${lotOf(T1, tp, sl).toFixed(2)}\n${HT.text(HT.info(C, d, tf, s, tOf(S.C.i), tOf(S.s2i), null), s)}` });
      }
    }
    // 2) OT setup (1-ийн цэгийн limit) → entry → TP/SL
    const R = C.otCore(dd, atr);
    if (!R || R.inv || R.missed) continue;
    const id = `${tf}|${s}|${tOf(R.C.i)}|${tOf(R.D.i)}`, en = F(R.entry), sl = F(R.sl), tp = F(R.tp), tp1 = F(R.tp1), tp2 = F(R.tp2);
    const q = { tf, s, T: R.trig != null ? tOf(R.trig) : end, tC: tOf(R.C.i), tD: tOf(R.D.i), tr: R.tr, main: R.main };
    const lot = lotOf(en, tp, sl), risk$ = lot * Math.abs(en - sl) * 100, rr = Math.abs(tp - en) / Math.abs(en - sl);
    let f = null; try { f = C.otFeat(dd, R, atr, n, tf) } catch (e) { }
    const htfLine = R => { const I = HT.info(C, d, tf, s, tOf(R.C.i), tOf(R.D.i), R.trig != null ? tOf(R.trig) : null); return I ? HT.text(I, s) + (PCFG.htfExit.includes(tf) ? `\n${HT.endText(I, Date.now())}` : '') : '' };
    const lv = `• Entry (1): <b>${f2(en)}</b>\n• SL (Ш0): ${f2(sl)}  <i>(−$${risk$.toFixed(0)})</i>\n• TP1 ${f2(tp1)} · TP2 ${f2(tp2)} · TP3 <b>${f2(tp)}</b>\n• RR 1:${rr.toFixed(2)} · lot <b>${lot.toFixed(2)}</b> (TP3 = +$${(lot * Math.abs(tp - en) * 100).toFixed(0)})\n` +
      htfLine(R);
    if (R.trig == null && !R.res) {
      ev.push({ type: 'setup', key: id + '|setup', id, q, htf: htfLine(R) + '\n' + checks(f), own: `📌 <b>OT Setup ${side} limit бэлэн</b> ${arrow} · ${TFL[tf]} · "${R.mdl}" загвар\n`, t: tOf(R.D.i), fresh: true, text:
        `📌 <b>OT Setup ${side} limit бэлэн</b> ${arrow} · ${TFL[tf]} · "${R.mdl}" загвар\n${lv}\n${checks(f)}` });
      continue;
    }
    if (R.trig != null) ev.push({ type: 'entry', key: id + '|entry', id, lot, q, side, t: tOf(R.trig), text:
      `🎯 <b>OT Setup ${side} — entry идэвхжлээ</b> ${arrow} · ${TFL[tf]} · "${R.mdl}" загвар\n${lv}\n${checks(f)}` });
    const res = (i, k, mk) => ev.push({ type: 'result', key: id + '|' + k, t: tOf(i), needs: id + '|entry', id, mk });
    const usd = (L, p) => `$${(L * Math.abs(p - en) * 100).toFixed(0)}`;
    if (R.h1i != null) res(R.h1i, 'tp1', L => `✅ <b>TP1 хүрлээ</b> · OT Setup ${side} ${TFL[tf]} · ${f2(tp1)} (+${usd(L, tp1)})\nЗөвлөмж: SL-ийг entry (${f2(en)}) рүү зөөж эрсдэлгүй болго.`);
    if (R.h2i != null) res(R.h2i, 'tp2', L => `✅✅ <b>TP2 хүрлээ</b> · OT Setup ${side} ${TFL[tf]} · ${f2(tp2)} (+${usd(L, tp2)})`);
    if (R.res === 'tp') res(R.tpi, 'tp3', L => `🏆 <b>TP HIT — үндсэн хэмжээ гүйцлээ!</b> · OT Setup ${side} ${TFL[tf]}\nTP3 ${f2(tp)} · ашиг ≈ <b>+${usd(L, tp)}</b> (lot ${L.toFixed(2)})`);
    if (R.res === 'sl' || R.res === 'be') res(R.sli, 'sl', L => R.res === 'be'
      ? `↩️ <b>Entry рүү буцлаа</b> · OT Setup ${side} ${TFL[tf]} — TP1-ийн дараа SL-ийг entry-д зөөсөн бол алдагдалгүй.`
      : `⛔ <b>Stop loss</b> · OT Setup ${side} ${TFL[tf]} · SL ${f2(sl)} (−${usd(L, sl)})`);
    ev.forEach(e => { if (e.id === id && !e.lot) e.lot = lot });
  }
  return ev;
}

function seEvents(d, tf, now = Date.now()) {
  const ms = C.TFMS[tf];
  return SH.scan(C, d, tf, SE.o, now - Math.max(3 * ms, 40 * 6e4) - ms).map(({ id, t, E, q }) => {
    const side = E.s > 0 ? 'BUY' : 'SELL', arrow = E.s > 0 ? '🟢▲' : '🔴▼';
    const beTxt = E.beT == null ? 'BE унтраалттай' : `лаа entry-ээс $${E.beT.toFixed(2)} цааш (ашиг ≈ $${(E.beT * E.lot * 100).toFixed(0)}) хаагдвал SL → ${f2(E.beP)} (BE)`;
    return { type: 'seentry', key: id + '|entry', id, t, q: { ...q, tf, s: E.s, T: t + ms, start: 1 }, tr: { id, tf, s: E.s, side, t, e: E.e, sl: E.sl, tp: E.tp, ...(E.hold ? { rew: E.s * (E.tp - E.e) } : {}), lot: E.lot, beT: E.beT, beP: E.beP, stop: E.sl, be: 0 }, text:
      `⚡ <b>A+ Setup — ${side}</b> ${arrow} · ${TFL[tf]}\nШилжүүлэгч үндсэн хөдөлгөөнийг эвдлээ. Breakout лааны хаалтаар:\n` +
      `• Entry: <b>${f2(E.e)}</b>\n• SL (Ш0): ${f2(E.sl)}  <i>(−$${E.loss.toFixed(0)})</i>\n${E.hold ? `• Барих түвшин: <b>${f2(E.tp)}</b>  <i>(+$${E.usd})</i>. Үүнээс цааш 5м лаа эсрэг өнгөөр хаагдахад гарна, тогтсон TP байхгүй` : `• TP${E.m > 0 ? ' (шилж. төгсгөл)' : ''}: <b>${f2(E.tp)}</b>  <i>(+$${E.profit.toFixed(0)})</i>`}\n` +
      `• RR 1:${E.rr.toFixed(2)} · lot <b>${E.lot.toFixed(2)}</b> (SL ≤ $${E.slUsd})\n• ${beTxt}` };
  });
}
// Илгээсэн entry-г (state.seOpen) лаа бүрээр хянаж TP / SL / BE-г тогтооно — аппын seOf-ийн дүрэмтэй ижил,
// гэхдээ шинэ шилжүүлэгч гарсан ч хуучин арилжааны үр дүн алдагдахгүй.
function seResolve(S, d, tf) {
  const out = [];
  S.seOpen = (S.seOpen || []).filter(T => {
    if (T.tf !== tf) return true;
    const q = SH.advance(T, d, C.seTurn), st = q && q.st, xt = q && q.xt;
    if (!st) return Date.now() - T.t < 3 * 864e5;   // 3 хоногоос удаан нээлттэй бол бүртгэлээс хасна
    const pl = st === 'tp' ? T.lot * Math.abs(q.px - T.e) * 100 : st === 'be' ? T.lot * 0.3 * 100 : -T.lot * Math.abs(T.e - T.sl) * 100;
    const rec = { t: T.t, xt, tf, side: T.side, e: T.e, sl: T.sl, tp: T.tp, lot: T.lot, st, pl: Math.round(pl * 100) / 100 };
    (S.seLog = S.seLog || []).push(rec); if (S.seLog.length > 500) S.seLog.shift();
    out.push((st === 'tp' ? `✅ <b>⚡ A+ Setup — ${T.rew != null ? '5м лаа эргэхэд ашигтай гарлаа' : 'TP хүрлээ'}</b> · ${T.side} ${TFL[tf]}\n${f2(T.e)} → ${f2(q.px)} · <b>+$${pl.toFixed(0)}</b>`
      : st === 'be' ? `⚪ <b>⚡ A+ Setup — BE-д хаагдлаа</b> · ${T.side} ${TFL[tf]}\n${f2(T.e)} → ${f2(T.beP)} · ≈ +$${pl.toFixed(0)}`
      : `❌ <b>⚡ A+ Setup — SL цохилоо</b> · ${T.side} ${TFL[tf]}\n${f2(T.e)} → ${f2(T.sl)} · <b>−$${(-pl).toFixed(0)}</b>`) + '\n' + seTally(S));
    return false;
  });
  return out;
}
// Бүртгэлийн нийт дүн (state.seLog) — үр дүнгийн мессеж бүрт хавсарна
function seTally(S) {
  const L = S.seLog || [], c = k => L.filter(r => r.st === k).length, P = L.reduce((a, r) => a + r.pl, 0);
  return L.length ? `📒 A+ Setup бүртгэл (1м): ${L.length} арилжаа · TP ${c('tp')} · BE ${c('be')} · SL ${c('sl')} · win ${(c('tp') / L.length * 100).toFixed(0)}% · нийт <b>${P >= 0 ? '+' : '−'}$${Math.abs(P).toFixed(0)}</b>` : '';
}

async function btLine(d, tf) {
  try {
    const r = await C.btScan(d, tf, { mode: 'full', cost: 0.3, sync: true }, null), s = C.btStats(r.trades, USD);
    return s.N ? `📊 Сүүлийн ${d.length} лааны backtest (${TFL[tf]}): ${s.N} арилжаа · win ${(s.wr * 100).toFixed(0)}% · ${s.totR >= 0 ? '+' : ''}${s.totR.toFixed(1)}R` : '';
  } catch (e) { return '' }
}

// Dashboard-ын chart ботын яг ижил лааг харуулахын тулд (BARS_FILE → workflow `price-data` branch руу түлхэнэ)
let BARS = {};
// Аппын бүх хүрээ (апп нь bars.json-оос уншина) — ботын шинжилгээнд ороогүй хүрээг зөвхөн нийтэлнэ
const APP_TFS = ENV.BARS_FILE ? ['1m', '5m', '15m', '30m', '1h', '4h', '1d'] : [];
function saveBars() {
  if (!ENV.BARS_FILE || !Object.keys(BARS).length) return;
  try { fs.writeFileSync(ENV.BARS_FILE, JSON.stringify({ at: Date.now(), src: SOURCES[SRC_OK] ? SOURCES[SRC_OK].nm : '', key: SRC_OK, bars: BARS })) } catch (e) { log('bars.json:', e.message) }
}
async function once(S, first) {
  let sent = 0; BARS = {};
  const P = PCFG.on ? PAPER.load(PAPER_FILE, PCFG) : null, pmsg = [];
  const PS = PCFG.on && (SECFG.se || fs.existsSync(PAPER_SE_FILE)) ? PAPER.load(PAPER_SE_FILE, SECFG) : null;
  seq = SEQ ? PAPER.seqOf([P, PS]) : null;
  let lastPx = null;
  const mRows = []; let mOk = 0, mPx = null;
  NEWS = await loadNews(S).catch(() => []);
  for (const A of [P, PS]) if (A && A._reset) pmsg.push(A._reset);
  const mf = syncMt5(S, [...new Set([...RUN_TFS, ...APP_TFS, ...(FCFG.on ? FT.VTFS : [])])]);
  // MT5 бүх хүрээгээр бүрэн бол Twelve Data-гийн өдрийн хүсэлтийг хэмнэнэ
  await syncTd(S, !(mf && mf.ok && !mf.short.length));
  // Бүх хүрээг эхэлж татна — шүүлтүүр нь 7 хүрээний чиглэлийг нэг дор хардаг. DS = хүрээ бүрийн бодит эх үүсвэр
  const DD = {}, DS = {}; VB = {};
  for (const tf of RUN_TFS) try { DD[tf] = VB[tf] = await klines(tf); DS[tf] = SRC_OK } catch (e) { log('⚠️', tf, e.message) }
  if (FCFG.on && SRC_OK) for (const k of FT.VTFS) if (!VB[k]) try { VB[k] = (await DATA.load(k, 1000, { source: SRC_OK, ...OANDA, td: TDC, mt5: MT5C, min: 80 })).d } catch (e) { log('⚠️ чиглэлийн өгөгдөл', k, e.message) }
  const m1Of = tf => DD['1m'] && DS['1m'] === DS[tf] ? DD['1m'] : null;   // 5м, 15м paper арилжааг 1м лаагаар дагана (ижил эх үүсвэрээс л)
  for (const tf of RUN_TFS) {
    const main = TFS.includes(tf);   // BOT_TFS-д ороогүй 1м-ийг зөвхөн ⚡ shift entry-д ашиглана
    const d = DD[tf]; if (!d) continue;
    SRC_OK = DS[tf];
    if (main) BARS[tf] = d.slice(-500).map(b => [b.t, b.o, b.h, b.l, b.c]);
    // OANDA түр унаад Binance руу шилжсэн бол paper-ийг энэ удаа алгасна (нээлттэй арилжааг худал үнээр хаахгүй).
    // Эх үүсвэрийг OANDA руу (эсвэл BOT_SOURCE-оор тодорхой) сольсон үед л хуучин арилжааг хааж шилжинэ.
    const seP = P && SE.on && tf === SE.tf;
    const pk = P && (main || seP) && PAPER.srcKey(P.src), hold = P && ['oanda', 'td', 'mt5'].includes(pk) && (SRC_OK === 'xau' || SRC_OK === 'paxg') && SRC === 'auto';
    if (hold) log(`⚠️ ${pk} татаж чадсангүй — paper энэ удаа алгасав`);
    if ((main || seP) && P && !hold && !P._sw) { P._sw = 1; for (const A of [P, PS]) if (A) pmsg.push(...PAPER.switchSource(A, SOURCES[SRC_OK].nm, Date.now())) }
    if (main && P && !hold) try { pmsg.push(...PAPER.step(C, P, PCFG, d, tf, Date.now(), { news: NEWS, flt, m1: m1Of(tf) })); lastPx = d[d.length - 1].c } catch (e) { log('paper алдаа:', tf, e.message) }
    // ↩ Pullback Setup: OT Setup-ийн дансанд. Нээсэн, TP, SL мессеж нь paper-ээс шууд гарна (тусдаа дохио байхгүй)
    if (main && P && !hold) try { pmsg.push(...PAPER.stepPb(C, P, PCFG, d, tf, Date.now(), { news: NEWS, m1: m1Of(tf), seq })) } catch (e) { log('paper ↩ алдаа:', tf, e.message) }
    // MT5-ийн дохио: paper энэ хүрээг шинэчилсний дараа (хаагдсан, алгассан setup орохгүй)
    // own = paper, MT5 энэ хүрээг арилжаална → Telegram-ийн OT Setup мессеж яг тэдний түвшин, lot-оор гарна
    const own = !!(P && !hold && main && P.cfg.entry === 'two' && PCFG.tfs.includes(tf)); let plan = null;
    if (P && !hold) {
      const e = d[d.length - 1], t = e.t + C.TFMS[tf]; if (!mPx || t > mPx.t) mPx = { c: e.c, t };
      try { if (main) { plan = MT5.setups(C, P, PCFG, MCFG, d, tf, Date.now(), { news: NEWS, flt, m1: m1Of(tf) }); if (!MCFG.tfs.length || MCFG.tfs.includes(tf)) mRows.push(...plan) } mOk++ } catch (x) { log('MT5 дохио алдаа:', tf, x.message) }
    }
    let seN = {};
    if (P && !hold && tf === SE.tf) try {   // дохио унтарсан ч нээлттэй ⚡ арилжааг дуустал нь удирдана
      pmsg.push(...PAPER.stepSe(C, P, PCFG, d, tf, Date.now()).msgs);
      if (PS) { const r = PAPER.stepSe(C, PS, SECFG, d, tf, Date.now(), { news: NEWS, flt, se: SE.on ? SE.o : null, has: id => [...P.open, ...P.closed].some(x => x.id === id) }); pmsg.push(...r.msgs); seN = r.notes }
      lastPx = d[d.length - 1].c;
    } catch (e) { log('paper ⚡ алдаа:', e.message) }
    const ms = C.TFMS[tf], win = Math.max(3 * ms, 40 * 6e4), now = Date.now();
    const evs = TOKEN && main ? analyse(d, tf).filter(e => EVENTS.has(e.type)) : [];
    if (TOKEN && SE.on && tf === SE.tf) try {
      const pid = new Set([P, PS].flatMap(A => A ? [...A.open, ...A.closed] : []).map(x => x.id));
      for (const e of seEvents(d, tf, now)) {
        if (pid.has(e.id)) delete e.tr;      // paper данс өөрөө үр дүнг мэдэгдэнэ
        e.text += '\n' + (seN[e.id] || (pid.has(e.id) ? '🧪 Paper данс энэ entry-г нээсэн.' : '<i>Ажиглалт: paper нээгээгүй, үр дүнг бүртгэнэ.</i>'));
        evs.push(e);
      }
      for (const m of seResolve(S, d, tf)) try { await send(`${m}\n<i>Ажиглалт (бодит арилжаа биш) · ${esc(SOURCES[SRC_OK] ? SOURCES[SRC_OK].nm : '')}</i>`); sent++; log('➜ se result') } catch (er) { log('Telegram алдаа:', er.message) }
    } catch (e) { log('⚡ shift entry алдаа:', e.message) }
    let bt = null;
    for (const e of evs) {
      if (S.sent[e.key]) continue;
      // Шинэ үйл явдал л: сүүлийн хэдэн лаанд болсон (анх асаахад хуучныг цацахгүй)
      const recent = e.fresh ? now - (e.t + ms) < 6 * ms + win : now - (e.t + ms) < win;
      if (!recent || (e.needs && !S.sent[e.needs] && e.type === 'result')) { if (first) S.sent[e.key] = now; continue }
      if (own && e.type === 'setup') {
        const r = (plan || []).find(x => x.pid === e.id && !x.fill); if (!r) continue;   // MT5-д limit илгээгээгүй бол Telegram-д ч илгээхгүй
        e.text = e.own + MT5.rowText(r) + '\n' + e.htf;
      }
      if (own && e.type === 'signal') e.text = e.text.replace(/ · lot ≈ [\d.]+/, '');   // бодит lot нь "limit бэлэн" мессежид гарна
      if (P && !hold && !own && ['signal', 'setup', 'entry'].includes(e.type)) e.text += '\nℹ️ <i>Зөвхөн дохио: paper, MT5 энэ хүрээнд арилжаа хийхгүй.</i>';
      if (flt && e.q) {                                            // шүүлтүүр хангаагүй бол илгээхгүй (дараагийн ажиллалтад дахин шалгана)
        const F = flt(e.q);
        if (!F.ok) {
          // Limit-ийг өмнө нь илгээсэн ч entry-ийн үед нөхцөл алдагдсан бол нэг удаа анхааруулна (paper нээсэн бол тэр өөрөө мэдэгдэнэ)
          if (e.type === 'entry' && !F.wait && S.sent[e.id + '|setup'] && !S.sent[e.id + '|cancel'] && !(P && [...P.open, ...P.closed].some(x => x.id === e.id)))
            try { await send(`🚫 <b>OT Setup ${e.side} limit-ийг цуцал</b> · ${TFL[tf]}\nҮнэ 1-ийн цэгт хүрсэн ч шүүлтүүр хангахаа больсон: ${esc(F.why.join(' · '))}.`); S.sent[e.id + '|cancel'] = now; sent++ } catch (er) { log('Telegram алдаа:', er.message) }
          log('⏭', e.key, F.why.join(' · ')); continue;
        }
        e.text += '\n' + FT.text(F);
      }
      if (own && ['entry', 'result'].includes(e.type)) continue;     // entry, TP, SL-ийг paper данс өөрөө бодит үнэ, lot-оор мэдэгдэнэ
      if (bt == null && (e.type === 'setup' || e.type === 'entry' || e.type === 'signal')) bt = await btLine(d, tf);
      if (e.mk) e.text = e.mk((S.lots || {})[e.id] || e.lot);
      const src = SOURCES[SRC_OK] ? SOURCES[SRC_OK].nm : '';
      const nw = ['setup', 'entry', 'signal', 'start', 'seentry'].includes(e.type) && newsNear(now);
      const text = `${e.text}\n${nw ? `📰 <b>Анхаар: ${esc(nw.title)}</b> мэдээ ${hmUB(nw.t)} УБ (±${NEWS_MIN} мин) — paper бот энэ үед арилжаа нээхгүй.\n` : ''}${['setup', 'entry', 'signal'].includes(e.type) && bt ? bt + '\n' : ''}<i>${esc(src)} · одоо ${f2(d[d.length - 1].c)}</i> · <a href="${APP}">S Trader</a>`;
      try { await send(text); S.sent[e.key] = now; sent++; log('➜', e.key); if (e.type === 'entry') (S.lots = S.lots || {})[e.id] = e.lot; if (e.tr) (S.seOpen = S.seOpen || []).push(e.tr) } catch (er) { log('Telegram алдаа:', er.message) }
    }
  }
  if (TDC || MT5C) for (const tf of APP_TFS) if (!BARS[tf]) try { BARS[tf] = (await klines(tf, 500)).map(b => [b.t, b.o, b.h, b.l, b.c]) } catch (e) { }
  saveBars();
  // Нэг ч хүрээ амжилтгүй бол бичихгүй — хуучин файл хугацаагаараа хүчингүй болж EA limit-ээ цуцална. Унтраасан үед ч KILL дамжина
  if (MCFG.file && (mOk || !MCFG.on || MCFG.kill)) try {
    const rows = MCFG.on ? [...mRows, ...(mOk ? [...MT5.starts(C, PS, MCFG, Date.now()), ...MT5.pulls(C, P, MCFG, Date.now())] : [])] : [];
    MT5.write(MCFG, rows, { now: Date.now(), src: SOURCES[SRC_OK] ? SOURCES[SRC_OK].nm : '', px: mPx }); log(`MT5 дохио: ${rows.length}${MCFG.kill ? ' · KILL' : ''}`);
  } catch (e) { log('signals.csv:', e.message) }
  if (P) {
    const now = Date.now(); delete P._sw;
    for (const A of [P, PS]) if (A) {
      const sum = PAPER.dailySummary(A, now); if (sum) pmsg.push(sum);
      PAPER.prune(A, now);
      if (!A.hb || now - A.hb > 36e5) { A.hb = now; if (lastPx) A.px = lastPx } // цагт нэг удаа "амьд" тэмдэг
    }
    for (const m of pmsg) {
      const text = `${m}\n<i>Хуурамч мөнгө · ${esc(SOURCES[SRC_OK] ? SOURCES[SRC_OK].nm : '')}</i> · <a href="${APP}#ppSec">Paper данс</a>`;
      if (!TOKEN || !CHAT) { log('[paper]', m.replace(/<[^>]+>/g, '')); continue }
      try { await send(text); sent++ } catch (er) { log('Telegram алдаа (paper):', er.message) }
    }
    try { if (PAPER.save(PAPER_FILE, P)) log('paper.json шинэчлэгдлээ · данс $' + P.bal) } catch (e) { log('paper.json хадгалж чадсангүй:', e.message) }
    if (PS) try { if (PAPER.save(PAPER_SE_FILE, PS)) log('paper-se.json шинэчлэгдлээ · ⚡ данс $' + PS.bal) } catch (e) { log('paper-se.json хадгалж чадсангүй:', e.message) }
  }
  return sent;
}

async function main() {
  const arg = process.argv[2] || '';
  const S = loadState();
  if (!TOKEN) {
    log('TELEGRAM_BOT_TOKEN тохируулаагүй — bot/README.md-г үзнэ үү.');
    if (PCFG.on && !arg) { await once({ sent: {}, lastRun: 1 }, false); log('Зөвхөн paper trading ажиллалаа (Telegram-гүй).') }
    return;
  }
  if (arg === '--chatid') {
    const up = await tg('getUpdates', { limit: 50 });
    const seen = new Map();
    up.forEach(u => { const m = u.message || u.channel_post; if (m) seen.set(m.chat.id, m.chat.title || m.chat.username || m.chat.first_name) });
    if (!seen.size) console.log('Мессеж алга. Telegram-д ботдоо /start гэж бичээд дахин ажиллуул.');
    seen.forEach((nm, id) => console.log(`TELEGRAM_CHAT_ID=${id}   (${nm})`));
    return;
  }
  if (!(await findChat(S))) { log('Chat ID олдсонгүй: Telegram-д ботдоо /start гэж бичээрэй.'); saveState(S); return }
  if (arg === '--test') {
    await syncTd(S);
    const d = await klines(TFS[0]).catch(() => null);
    await send(`🧪 <b>S Trader OT бот ажиллаж байна</b>\nХүрээ: ${TFS.map(k => TFL[k] || k).join(', ')}\nДохио: ${[...EVENTS].join(', ')}\nTP3 ашиг: $${USD}${d ? `\nXAU одоо: ${f2(d[d.length - 1].c)} (${SOURCES[SRC_OK].nm})\n${await btLine(d, TFS[0])}` : '\n⚠️ Үнийн өгөгдөл татаж чадсангүй'}`);
    saveState(S); return;
  }
  const first = !S.lastRun;
  if (arg === '--loop') {
    log(`Тасралтгүй горим · ${TFS.join(',')} · 60 сек тутам`);
    for (let k = 0; ; k++) {
      try { await once(S, first && k === 0); S.lastRun = Date.now(); saveState(S) } catch (e) { log('алдаа:', e.message) }
      await sleep(60e3);
    }
  }
  const n = await once(S, first);
  S.lastRun = Date.now(); saveState(S);
  log(`Дууслаа · ${n} мессеж · эх үүсвэр ${SRC_OK || '—'}`);
}
if (require.main === module) main().catch(e => { console.error(e); process.exitCode = 1 });
module.exports = { analyse, once, btLine, main, seEvents, seResolve, seTally };
