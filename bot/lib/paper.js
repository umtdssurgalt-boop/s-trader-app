// S Trader — Paper trading (хуурамч мөнгөөр автомат арилжаа).
// OT entry идэвхжмэгц виртуал арилжаа нээж, SL / TP1 / TP2 / TP3-ыг лаа лаагаар (backtest-тэй ижил дүрмээр) удирдана.
//   • Lot: бүх TP хүрвэл $150 ашиг гарахаар (PAPER_PROFIT_USD), гэхдээ SL-ийн эрсдэл данс × 5%-аас хэтрэхгүй (1 lot = 100 oz)
//   • Мэдээний шүүлтүүр: USD High impact мэдээний ±30 минутад шинэ арилжаа нээхгүй
//   • Удирдлага: part = ⅓ TP1 · ⅓ TP2 · ⅓ TP3, TP1 дээр SL → entry (BE), TP2 дээр SL → TP1 | be = мөн SL зөөнө, хэсэгчлэхгүй | full = TP3 хүртэл
//   • Өдрийн алдагдлын хязгаар, нэг дор нээлттэй арилжааны дээд тоо, амралтын өдөр шинэ арилжаа нээхгүй
// Төлөв нь paper.json-д (GitHub Actions дээр `paper-data` branch-д commit хийгдэнэ) хадгалагдана.
'use strict';
const fs = require('fs');

const UBTZ = 'Asia/Ulaanbaatar', NYTZ = 'America/New_York';
const TFL = { '1m': '1м', '5m': '5м', '15m': '15м', '30m': '30м', '1h': '1ц', '4h': '4ц' };
const RES = { tp: '🏆 TP3', sl: '⛔ SL', be: '↩️ BE', tr: '🔒 TP1', to: '⌛ Хугацаа' };

function cfgFrom(env) {
  return {
    on: !/^(0|off|false|no)$/i.test(env.PAPER_ENABLED || ''),
    start: +env.PAPER_BALANCE || 10000,
    risk: +env.PAPER_RISK_PCT || 5,              // нэг арилжааны дээд эрсдэл (% данс)
    profit: +env.PAPER_PROFIT_USD || 150,         // бүх TP хүрвэл олох ашиг ($) — lot үүгээр тооцогдоно
    newsMin: env.PAPER_NEWS_MIN != null && env.PAPER_NEWS_MIN !== '' ? +env.PAPER_NEWS_MIN : 30, // мэдээний өмнө/хойно (мин), 0 = унтраах            // нэг арилжаанд эрсдэл (% данс)
    daily: +env.PAPER_DAILY_LOSS_PCT || 10,     // өдрийн алдагдлын хязгаар (% өдрийн эхний данс)
    maxOpen: +env.PAPER_MAX_OPEN || 3,
    mode: ['part', 'be', 'full'].includes(env.PAPER_MODE) ? env.PAPER_MODE : 'part',
    cost: env.PAPER_COST != null && env.PAPER_COST !== '' ? +env.PAPER_COST : 0.3, // spread+шимтгэл ($ үнэ)
    maxBars: +env.PAPER_MAX_BARS || 400,        // ийм олон лааны дараа хаагдаагүй бол зах зээлийн үнээр хаана
    tfs: (env.PAPER_TFS || '').split(',').map(s => s.trim()).filter(Boolean), // хоосон = ботын бүх хүрээ
    weekend: !/^(1|on|true|yes)$/i.test(env.PAPER_WEEKEND || ''),            // true = амралтын өдөр нээхгүй
    // Нэмэлт шүүлтүүр (заавал биш, backtest судалгаагаар win rate өсгөсөн): htf = 1ц ба 4ц EMA50-ийн налуу арилжааны чиглэлтэй,
    // kz = killzone (Лондон 02–05, NY 07–11 NY цагаар), break = өдөр тутмын завсарлага (17–18 NY) үед нээхгүй
    filters: (env.PAPER_FILTERS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
  };
}

const dayOf = (t, tz = UBTZ) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
function nyClosed(t) { // Алтны зах: Баасан 17:00 NY → Ням 18:00 NY хаалттай
  const p = {}; new Intl.DateTimeFormat('en-US', { timeZone: NYTZ, weekday: 'short', hour: '2-digit', hourCycle: 'h23' }).formatToParts(t).forEach(x => p[x.type] = x.value);
  const h = +p.hour; return p.weekday === 'Sat' || (p.weekday === 'Fri' && h >= 17) || (p.weekday === 'Sun' && h < 18);
}
function nyHour(t) { return +new Intl.DateTimeFormat('en-US', { timeZone: NYTZ, hour: '2-digit', hourCycle: 'h23' }).format(t) }
const inKz = t => { const h = nyHour(t); return (h >= 2 && h < 5) || (h >= 7 && h < 11) };
// 1ц, 4ц лааны EMA50 налуу (сүүлийн 5 хаагдсан лаа) чиглэлтэй эсэх. Өгөгдөлгүй бол null (шүүхгүй).
function htfOk(C, htf, t, dir) {
  if (!htf) return null;
  for (const [tf, a] of Object.entries(htf)) {
    if (!a || !a.length) return null;
    const ms = C.TFMS[tf]; let i = -1; for (let j = a.length - 1; j >= 0; j--) if (a[j].t + ms <= t) { i = j; break }
    if (i < 55) return null;
    const e = C.ema(a.slice(0, i + 1).map(x => x.c), 50), sl = e[i] - e[i - 5];
    if (!(dir * sl > 0)) return false;
  }
  return true;
}
const isW = x => x.R > 0.1, isL = x => !isW(x) && (x.res === 'sl' || x.R < -0.1); // backtest-тэй ижил тодорхойлолт
const r2 = x => Math.round(x * 100) / 100;
const f2 = x => x == null || isNaN(x) ? '—' : x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd = x => (x >= 0 ? '+$' : '−$') + Math.abs(x).toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 });

function load(file, cfg) {
  let P = null; try { P = JSON.parse(fs.readFileSync(file, 'utf8')) } catch (e) { }
  if (!P || !P.v) P = { v: 1, start: cfg.start, bal: cfg.start, open: [], closed: [], days: {}, eq: [], created: Date.now() };
  P.cfg = { filters: cfg.filters, risk: cfg.risk, profit: cfg.profit, newsMin: cfg.newsMin, daily: cfg.daily, maxOpen: cfg.maxOpen, mode: cfg.mode, cost: cfg.cost, maxBars: cfg.maxBars };
  return P;
}
function save(file, P) {
  P.closed = P.closed.slice(-500); P.eq = P.eq.slice(-2000);
  const ks = Object.keys(P.days).sort(); ks.slice(0, Math.max(0, ks.length - 120)).forEach(k => delete P.days[k]);
  const s = JSON.stringify(P, null, 1);
  let old = ''; try { old = fs.readFileSync(file, 'utf8') } catch (e) { }
  if (s !== old) fs.writeFileSync(file, s);
  return s !== old;
}
const day = (P, t) => { const k = dayOf(t); return P.days[k] || (P.days[k] = { start: P.bal, pnl: 0, n: 0, w: 0, l: 0, be: 0 }) };

// Арилжааг trigger лаанаас эхлэн дахин гүйлгэж, болсон үйл явдлуудыг (tp1/tp2/sl/be/tp/to) буцаана.
// f = чиглэлд нормчилсон лаа (SELL бол negD), бүх үнэ "BUY" хэлбэрээр.
function simulate(f, T, mode, maxBars) {
  const ti = f.findIndex(b => b.t === T.t), di = f.findIndex(b => b.t === T.dT);
  if (ti < 0) return null;
  const n = f.length, en = T.e, sl0 = T.s0, A = T.a, out = [];
  let E = Infinity; for (let j = Math.max(0, di + 1); j <= ti; j++) E = Math.min(E, f[j].l);
  let tp, tp1, tp2; const th = () => { tp = Math.min(E, en) + (en - A); tp1 = en + (tp - en) / 3; tp2 = en + 2 * (tp - en) / 3 }; th();
  let hit = 0, stop = sl0;
  const lv = () => ({ tp, tp1, tp2, stop });
  if (f[ti].l <= sl0) { out.push({ k: 'sl', t: f[ti].t, p: sl0, ...lv() }); return { ev: out, ...lv() } }
  for (let j = ti + 1; j < n && j <= ti + maxBars; j++) {
    const b = f[j];
    if (b.l <= stop) { out.push({ k: hit && stop > en ? 'tr' : hit && stop >= en ? 'be' : 'sl', t: b.t, p: stop, ...lv() }); return { ev: out, ...lv() } }
    if (!hit && b.l < E) { E = b.l; th() }
    if (!hit && b.h >= tp1) { hit = 1; if (mode !== 'full') stop = en; out.push({ k: 'tp1', t: b.t, p: tp1, ...lv() }) }
    if (hit === 1 && b.h >= tp2) { hit = 2; if (mode !== 'full') stop = tp1; out.push({ k: 'tp2', t: b.t, p: tp2, ...lv() }) }
    if (b.h >= tp) { out.push({ k: 'tp', t: b.t, p: tp, ...lv() }); return { ev: out, ...lv() } }
  }
  if (n - 1 - ti >= maxBars) { const j = ti + maxBars; out.push({ k: 'to', t: f[j].t, p: f[j].c, ...lv() }) }
  return { ev: out, ...lv() };
}

// Нэг хүрээний лаан дээр paper данс шинэчилнэ. Telegram-д илгээх мессежүүдийг буцаана.
function step(C, P, cfg, d, tf, now, opt = {}) {
  const msgs = [], ms = C.TFMS[tf], n = d.length, AT = C.atrAdx(d).atr, W = 300;
  const win = Math.max(3 * ms, 40 * 6e4), dirNm = s => s > 0 ? 'BUY 🟢▲' : 'SELL 🔴▼';
  const px = (T, p) => T.dir * p, money = (T, dp, part) => dp * T.lot * part * 100;

  // 1) Нээлттэй арилжаануудыг удирдах
  for (const T of P.open.filter(x => x.tf === tf)) {
    const f = T.dir > 0 ? d : C.negD(d), r = simulate(f, T, P.cfg.mode, P.cfg.maxBars);
    if (!r) continue;
    T.tp = r2(px(T, r.tp)); T.tp1 = r2(px(T, r.tp1)); T.tp2 = r2(px(T, r.tp2)); T.sl = r2(px(T, r.stop));
    for (const e of r.ev) {
      if (T.ev.some(x => x.k === e.k)) continue;
      const part = P.cfg.mode === 'part' && (e.k === 'tp1' || e.k === 'tp2') ? 1 / 3 : 0;
      const fin = ['sl', 'be', 'tr', 'tp', 'to'].includes(e.k);
      const share = fin ? T.rem : part, pl = r2(money(T, e.p - T.e, share));
      T.rem = r2(T.rem - share); T.pnl = r2((T.pnl || 0) + pl); P.bal = r2(P.bal + pl);
      const D = day(P, e.t); D.pnl = r2(D.pnl + pl);
      T.ev.push({ k: e.k, t: e.t, p: r2(px(T, e.p)), usd: pl });
      const head = `${dirNm(T.dir)} · ${TFL[tf] || tf} · "${T.mdl || '—'}"`;
      if (e.k === 'tp1') msgs.push(`🧪✅ <b>Paper: TP1 хүрлээ</b> · ${head}\nTP1 ${f2(px(T, e.p))}${part ? ` · ⅓ хаалаа <b>${usd(pl)}</b>` : ''}\nSL → entry (${f2(T.en)}) — арилжаа эрсдэлгүй боллоо.\n💼 Данс: <b>$${f2(P.bal)}</b>`);
      if (e.k === 'tp2') msgs.push(`🧪✅✅ <b>Paper: TP2 хүрлээ</b> · ${head}\nTP2 ${f2(px(T, e.p))}${part ? ` · ⅓ хаалаа <b>${usd(pl)}</b>` : ''}${P.cfg.mode !== 'full' ? `\nSL → TP1 (${f2(T.tp1)}) — үлдсэн ⅓ ашигтай хамгаалагдлаа.` : ''}\n💼 Данс: <b>$${f2(P.bal)}</b>`);
      if (fin) {
        T.res = e.k; T.tx = e.t; T.xp = r2(px(T, e.p)); T.R = r2(T.pnl / T.risk$);
        if (isW(T)) D.w++; else if (isL(T)) D.l++; else D.be++;
        P.eq.push([e.t, P.bal]);
        const ttl = { tp: '🏆 Paper: TP3 — үндсэн хэмжээ гүйцлээ!', sl: '⛔ Paper: Stop loss', be: '↩️ Paper: Entry дээр хаагдлаа (BE)', tr: '🔒 Paper: TP1 дээр хамгаалсан SL-ээр хаагдлаа', to: '⌛ Paper: Хугацаа дууссан тул хаалаа' }[e.k];
        msgs.push(`🧪 <b>${ttl}</b> · ${head}\nEntry ${f2(T.en)} → ${f2(T.xp)} · lot ${T.lot.toFixed(2)}\nҮр дүн: <b>${usd(T.pnl)}</b> (${T.R >= 0 ? '+' : ''}${T.R.toFixed(2)}R)\n💼 Данс: <b>$${f2(P.bal)}</b> (${usd(P.bal - P.start)} нийт)`);
        break;
      }
    }
    if (T.res) { P.open = P.open.filter(x => x !== T); P.closed.push(T) }
  }

  // 2) Шинэ entry → виртуал арилжаа нээх
  if (cfg.tfs.length && !cfg.tfs.includes(tf)) return msgs;
  const atr = AT[n - 1];
  for (const s of [1, -1]) {
    const f = s > 0 ? d : C.negD(d), R = C.otCore(f, atr);
    if (!R || R.trig == null || R.inv || R.missed) continue;
    const id = `${tf}|${s}|${d[R.C.i].t}|${d[R.D.i].t}`;
    if (P.open.some(x => x.id === id) || P.closed.some(x => x.id === id) || (P.skip || {})[id]) continue;
    const tT = d[R.trig].t;
    if (now - (tT + ms) >= win) continue;                       // зөвхөн шинэ entry (хуучныг нөхөж нээхгүй)
    const skip = why => { (P.skip = P.skip || {})[id] = now; if (why) msgs.push(why) };
    // Look-ahead-гүй: entry-ээс өмнө limit харагдаж байсан эсэх (backtest-ийн дүрэм)
    const o2 = R.trig - W;
    if (o2 >= 0) {
      const Q = C.otCore(f.slice(o2, R.trig), AT[R.trig - 1]);
      if (!Q || Q.trig != null || Q.inv || Q.missed || Q.C.i + o2 !== R.C.i || Q.D.i + o2 !== R.D.i) { skip(); continue }
    }
    const en = R.T1, sl = R.sl, dist = en - sl;
    if (!(dist > 0)) { skip(); continue }
    if (cfg.weekend && nyClosed(tT)) { skip(); continue }
    if (cfg.filters.includes('break') && nyHour(tT) === 17) { skip(); continue }
    if (cfg.filters.includes('kz') && !inKz(tT)) { skip(); continue }
    if (cfg.filters.includes('htf') && htfOk(C, opt.htf, tT, s) === false) { skip(); continue }
    const nw = cfg.newsMin > 0 && (opt.news || []).find(x => Math.abs(x.t - tT) <= cfg.newsMin * 6e4);
    if (nw) { skip(`📰 Paper: ${TFL[tf]} OT ${s > 0 ? 'BUY' : 'SELL'} entry алгаслаа — мэдээний шүүлтүүр: <b>${nw.title}</b> (${new Date(nw.t).toLocaleTimeString('mn-MN', { timeZone: UBTZ, hour: '2-digit', minute: '2-digit', hour12: false })} УБ, ±${cfg.newsMin} мин).`); continue }
    const D = day(P, tT);
    if (D.pnl <= -cfg.daily / 100 * D.start) {
      skip(P.limDay === dayOf(tT) ? '' : `🛑 <b>Paper: өдрийн алдагдлын хязгаар</b> (−${cfg.daily}%) хүрсэн тул өнөөдөр шинэ арилжаа нээхгүй.\nӨнөөдөр: ${usd(D.pnl)} · Данс $${f2(P.bal)}`);
      P.limDay = dayOf(tT); continue;
    }
    if (P.open.length >= cfg.maxOpen) { skip(`⏸ Paper: ${TFL[tf]} OT ${s > 0 ? 'BUY' : 'SELL'} entry алгаслаа — нэг дор ${cfg.maxOpen} арилжаа нээлттэй байна.`); continue }
    // Lot: бүх TP хүрвэл cfg.profit ($). part горимд ⅓·⅓·⅓ тул TP3 зайн ⅔-ыг л авна.
    const D3 = R.tp - en, k = P.cfg.mode === 'part' ? 2 / 3 : 1;
    let lot = Math.round(cfg.profit / (D3 * k * 100) * 100) / 100, capped = false;
    const maxLot = Math.floor(P.bal * cfg.risk / 100 / (dist * 100) * 100) / 100;
    if (lot > maxLot) { lot = maxLot; capped = true }
    lot = Math.max(0.01, lot);
    const cost = r2(lot * cfg.cost * 100);
    const T = {
      id, tf, dir: s, mdl: R.mdl, t: tT, dT: d[R.D.i].t, a: R.A.p, e: en, s0: sl,
      en: r2(s * en), sl0: r2(s * sl), sl: r2(s * sl), tp: r2(s * R.tp), tp1: r2(s * R.tp1), tp2: r2(s * R.tp2),
      lot, risk$: r2(lot * dist * 100), rem: 1, pnl: -cost, ev: [{ k: 'open', t: tT, p: r2(s * en), usd: -cost }],
    };
    P.bal = r2(P.bal - cost); D.n++; D.pnl = r2(D.pnl - cost);
    P.open.push(T);
    const rr = (R.tp - en) / dist;
    msgs.push(`🧪📥 <b>Paper арилжаа нээлээ — OT ${dirNm(s)}</b> · ${TFL[tf] || tf} · "${R.mdl || '—'}" загвар\n` +
      `• Entry (1): <b>${f2(T.en)}</b>\n• SL (Ш0): ${f2(T.sl0)}\n• TP1 ${f2(T.tp1)} · TP2 ${f2(T.tp2)} · TP3 <b>${f2(T.tp)}</b> · RR 1:${rr.toFixed(2)}\n` +
      `• Lot <b>${lot.toFixed(2)}</b> · бүх TP = <b>+$${f2(lot * D3 * k * 100)}</b>${capped ? ` <i>(${cfg.risk}% эрсдэлээр хязгаарласан)</i>` : ''}\n• Эрсдэл (SL): $${f2(T.risk$)} (${(T.risk$ / P.bal * 100).toFixed(1)}%) · шимтгэл $${f2(cost)}\n` +
      `• Удирдлага: ${{ part: '⅓ TP1 · ⅓ TP2 · ⅓ TP3 · TP1 дээр SL→entry, TP2 дээр SL→TP1', be: 'TP1 дээр SL→entry, TP2 дээр SL→TP1, TP3 хүртэл', full: 'TP3 эсвэл SL хүртэл' }[P.cfg.mode]}\n💼 Данс: <b>$${f2(P.bal)}</b>`);
    // Нээгдсэн лаанаас хойш аль хэдийн болсон TP/SL-ийг шууд тусгана
    msgs.push(...step(C, P, { ...cfg, tfs: ['__none__'] }, d, tf, now, opt));
  }
  return msgs;
}

function stats(T) {
  const N = T.length, w = T.filter(isW), l = T.filter(isL);
  const pos = T.filter(x => x.pnl > 0), neg = T.filter(x => x.pnl < 0);
  const gw = pos.reduce((s, x) => s + x.pnl, 0), gl = -neg.reduce((s, x) => s + x.pnl, 0);
  return { N, w: w.length, l: l.length, be: N - w.length - l.length, wr: N ? w.length / N : 0, pf: gl ? gw / gl : (gw ? Infinity : 0), net: gw - gl };
}
function maxDD(P) {
  let pk = P.start, dd = 0; for (const [, b] of P.eq) { pk = Math.max(pk, b); dd = Math.max(dd, (pk - b) / pk) } return dd;
}

// УБ-ын шинэ өдөр эхлэхэд өмнөх өдрийн тайланг нэг удаа илгээнэ.
function dailySummary(P, now) {
  const today = dayOf(now);
  if (!P.sumDay) { P.sumDay = today; return null }
  if (P.sumDay === today) return null;
  const yd = P.sumDay; P.sumDay = today;
  const D = P.days[yd] || { start: P.bal, pnl: 0, n: 0, w: 0, l: 0, be: 0 };
  const closedY = P.closed.filter(x => dayOf(x.tx) === yd), all = stats(P.closed);
  const wkFrom = now - 7 * 864e5, wk = stats(P.closed.filter(x => x.tx >= wkFrom));
  const rows = closedY.slice(-12).map(x => `${RES[x.res] || x.res} ${x.dir > 0 ? 'BUY' : 'SELL'} ${TFL[x.tf] || x.tf} ${usd(x.pnl)}`).join('\n');
  return `🧪📊 <b>Paper trading — өдрийн тайлан</b> (${yd})\n` +
    `Нээсэн: ${D.n} · хаасан: ${closedY.length} (✅${closedY.filter(isW).length} ⛔${closedY.filter(isL).length} ↩️${closedY.filter(x => !isW(x) && !isL(x)).length})\n` +
    `Өдрийн үр дүн: <b>${usd(D.pnl)}</b> (${(D.pnl / (D.start || P.start) * 100).toFixed(2)}%)\n` +
    (rows ? rows + '\n' : '') +
    `7 хоног: ${wk.N} арилжаа · win ${(wk.wr * 100).toFixed(0)}% · ${usd(wk.net)}\n` +
    `Бүх үе: ${all.N} арилжаа · win ${(all.wr * 100).toFixed(0)}% · PF ${all.pf === Infinity ? '∞' : all.pf.toFixed(2)} · max DD ${(maxDD(P) * 100).toFixed(1)}%\n` +
    tfLines(P, wkFrom) +
    `Нээлттэй: ${P.open.length}${P.open.length ? ' (' + P.open.map(x => `${x.dir > 0 ? 'BUY' : 'SELL'} ${TFL[x.tf] || x.tf}`).join(', ') + ')' : ''}\n` +
    `💼 Данс: <b>$${f2(P.bal)}</b> · эхлэл $${f2(P.start)} · нийт ${usd(P.bal - P.start)} (${((P.bal / P.start - 1) * 100).toFixed(2)}%)`;
}

// Хүрээ тус бүрийн статистик (бүх үе · 7 хоног)
function byTf(T) { const o = {}; T.forEach(x => (o[x.tf] = o[x.tf] || []).push(x)); return o }
function tfLines(P, wkFrom) {
  const all = byTf(P.closed), ord = Object.keys(TFL).filter(k => all[k]);
  if (!ord.length) return '';
  return '<b>Хүрээ тус бүрээр</b> (бүх үе · 7 хоног):\n' + ord.map(k => {
    const a = stats(all[k]), w = stats(all[k].filter(x => x.tx >= wkFrom)), R = all[k].reduce((s, x) => s + x.R, 0);
    return `${a.net >= 0 ? '🟢' : '🔴'} ${TFL[k]}: ${a.N} ар · win ${(a.wr * 100).toFixed(0)}% · PF ${a.pf === Infinity ? '∞' : a.pf.toFixed(2)} · ${R >= 0 ? '+' : ''}${R.toFixed(1)}R · ${usd(a.net)}${w.N ? ` | 7х: ${w.N} · ${usd(w.net)}` : ''}`;
  }).join('\n') + '\n';
}

function prune(P, now) { if (P.skip) for (const k in P.skip) if (P.skip[k] < now - 3 * 864e5) delete P.skip[k] }

module.exports = { htfOk, inKz, byTf, tfLines, cfgFrom, load, save, step, simulate, dailySummary, stats, maxDD, prune, dayOf, nyClosed };
