// S Trader — Paper trading (хуурамч мөнгөөр автомат арилжаа).
// OT entry идэвхжмэгц виртуал арилжаа нээж, SL / TP1 / TP2 / TP3-ыг лаа лаагаар (backtest-тэй ижил дүрмээр) удирдана.
//   • Lot: бүх TP хүрвэл $100 ашиг гарахаар (PAPER_PROFIT_USD), гэхдээ SL-ийн эрсдэл данс × 10%-аас хэтрэхгүй (1 lot = 100 oz)
//   • Оролт (PAPER_ENTRY): two = үндсэн 2 оролт (анхдагч: 1-ийн цэг + Entry Zone, SL нийт ≤ $50, TP $100, TP1 → BE +$1, TP2 → 70%, TP3 → үлдсэн,
//     том цагийн лаа хаагдахад дуусгана; lib/scale.js simTwo) | scale = 3 хувааж оролт (эргэлт · Entry Zone · 1-ийн цэг, lib/scale.js) | single = зөвхөн 1-ийн цэгт
//   • Мэдээний шүүлтүүр: USD High impact мэдээний ±30 минутад шинэ арилжаа нээхгүй
//   • scale удирдлага: оролт бүр өөрийн TP-тэй (Zone → TP3, Эргэлт → TP2, 1-ийн цэг → TP2; PAPER_LEG_TP), өөрийн BE-тэй (PAPER_BE)
//   • single удирдлага (PAPER_MODE): part = ⅓ TP1 · ⅓ TP2 · ⅓ TP3, TP1 дээр SL → entry (BE), TP2 дээр SL → TP1 | be = мөн SL зөөнө, хэсэгчлэхгүй | full = TP3 хүртэл
//   • Өдрийн алдагдлын хязгаар, нэг дор нээлттэй арилжааны дээд тоо, амралтын өдөр шинэ арилжаа нээхгүй
// Төлөв нь paper.json-д (GitHub Actions дээр `paper-data` branch-д commit хийгдэнэ) хадгалагдана.
'use strict';
const fs = require('fs');
const SC = require('./scale');
const AU = require('./autopsy');
const HT = require('./htf');
const SH = require('./shift');
const FL = require('./filter');
const PB = require('./pullback');
const isOT = x => !x.se && !x.pb;   // OT Setup арилжаа (A+ Setup, Pullback Setup биш)

const UBTZ = 'Asia/Ulaanbaatar', NYTZ = 'America/New_York';
const TFL = { '1m': '1м', '5m': '5м', '15m': '15м', '30m': '30м', '1h': '1ц', '4h': '4ц' };
const RES = { tp: '🏆 TP', sl: '⛔ SL', be: '↩️ BE', tr: '🔒 TP1', to: '⌛ Хугацаа', mx: '✂️ Холимог', pt: '✅ TP2 (хэсэг)', ht: '⏰ Том цаг' };
const TPN = { tp1: 'TP1', tp2: 'TP2', tp: 'TP3' };

function legsOf(v) {
  const A = { f1: 'f1', turn: 'f1', 'эргэлт': 'f1', f2: 'f2', zone: 'f2', f3: 'f3', one: 'f3', '1': 'f3' };
  const o = [...new Set(String(v || '').toLowerCase().split(',').map(x => A[x.trim()]).filter(Boolean))].sort();
  return o.length ? o : ['f1', 'f2', 'f3'];
}
// Том цагийн лаа хаагдахад дуусгах хүрээнүүд: хоосон = анхдагч (30м-ээс бусад — хэрэглэгч 2026-12-22), on = бүгд, off = аль нь ч биш, эсвэл "15m,1h"
const HTF_ALL = ['1m', '5m', '15m', '30m', '1h', '4h'];
function htfExitOf(v) {
  const x = String(v || '').trim().toLowerCase();
  if (!x) return HTF_ALL.filter(k => k !== '30m');
  if (/^(0|off|false|no)$/.test(x)) return [];
  if (/^(1|on|true|yes|all)$/.test(x)) return [...HTF_ALL];
  return x.split(',').map(s => s.trim()).filter(k => HTF_ALL.includes(k));
}
function cfgFrom(env) {
  return {
    on: !/^(0|off|false|no)$/i.test(env.PAPER_ENABLED || ''),
    start: +env.PAPER_BALANCE || 2000,             // эхлэх данс ($); өөрчлөгдвөл данс шинээр эхэлнэ
    risk: +env.PAPER_RISK_PCT || 10,              // нэг арилжааны дээд эрсдэл (% данс)
    profit: +env.PAPER_PROFIT_USD || 100,         // бүх TP хүрвэл олох ашиг ($) — lot үүгээр тооцогдоно
    newsMin: env.PAPER_NEWS_MIN != null && env.PAPER_NEWS_MIN !== '' ? +env.PAPER_NEWS_MIN : 30, // мэдээний өмнө/хойно (мин), 0 = унтраах            // нэг арилжаанд эрсдэл (% данс)
    daily: +env.PAPER_DAILY_LOSS_PCT || 30,     // өдрийн алдагдлын хязгаар (% өдрийн эхний данс)
    maxOpen: +env.PAPER_MAX_OPEN || 3,
    se: !/^(0|off|false|no)$/i.test(env.PAPER_SE || ''),       // ⚡ шилжүүлэгчийн эхэнд entry-г (1м) paper дансаар арилжаалах
    seMax: +env.PAPER_SE_MAX_OPEN || 3,                       // түүний нэг дор нээлттэй тоо (OT-ийн maxOpen-оос тусдаа)
    // ↩ Pullback Setup (хэрэглэгч 2026-12-23, lib/pullback.js): энэ дансанд, өөрийн нээлттэй тоотой. rr = 1-ийн цэг хүртэлх зай ÷ SL-ийн зай, minSl = SL-ийн хамгийн бага зай ($ үнэ)
    pb: { on: !/^(0|off|false|no)$/i.test(env.PAPER_PB || ''), tfs: ((env.PAPER_PB_TFS || '').trim() || '1m,5m').split(',').map(s => s.trim()).filter(Boolean),
      rr: +env.PAPER_PB_RR || 2, minSl: +env.PAPER_PB_MIN_SL || 1.5, max: +env.PAPER_PB_MAX_OPEN || 3, shift: env.FILTER_SHIFT != null && env.FILTER_SHIFT !== '' && !isNaN(+env.FILTER_SHIFT) ? +env.FILTER_SHIFT : 1.2 },
    entry: (x => ['single', 'scale'].includes(x) ? x : 'two')(String(env.PAPER_ENTRY || '').trim().toLowerCase()), // two = үндсэн 2 оролт, scale = 3 хэсэгчилсэн
    // two (хэрэглэгч 2026-12-21): арилжааны алдагдлын дээд хязгаар $, TP2 дээр авах ашгийн хувь, BE зай $, том цагийн лаанд дуусгах
    loss: +env.PAPER_MAX_LOSS_USD || 50,
    part2: Math.min(100, Math.max(1, +env.PAPER_TP2_PCT || 70)),
    twoBe: env.PAPER_BE_OFF != null && env.PAPER_BE_OFF !== '' ? +env.PAPER_BE_OFF : 1,
    htfExit: htfExitOf(env.PAPER_HTF_EXIT),       // аль хүрээнд том цагийн лаанд дуусгах
    htfHold: !/^(0|off|false|no)$/i.test(env.PAPER_HTF_HOLD || ''),   // 1м: 15м лаа хаагдахад 30м, 1ц лаа арилжааны талд бол барих (хэрэглэгч 2026-12-23)
    // scale горимын аль оролтыг ашиглах: f1 = эргэлт (pullback эргэхэд), f2 = Entry Zone, f3 = 1-ийн цэг. Хоосон = бүгд
    legs: legsOf(env.PAPER_LEGS),
    // scale: оролт бүрийн TP (анхдагч Zone → TP3, Эргэлт → TP2, 1-ийн цэг → TP2), жишээ PAPER_LEG_TP=f1:tp2,f2:tp3,f3:tp2
    legTp: SC.legTpOf(env.PAPER_LEG_TP),
    // scale: BE — лаа оролтоос TP чиглэлд энэ зайнаас цааш хаагдахад тэр оролтын SL → entry ± PAPER_BE_OFF.
    // "3" (анхдагч, хэрэглэгч 2026-12-21) = $3 үнийн зай, "50%" = TP хүртэлх замын хагас, "off" = BE хийхгүй
    be: SC.beOf(env.PAPER_BE),
    beTp1: !/^(0|off|false|no)$/i.test(env.PAPER_BE_TP1 || ''),            // scale: аль нэг оролт TP1 хүрвэл бүх оролт BE (анхдагч on)
    beOff: env.PAPER_BE_OFF != null && env.PAPER_BE_OFF !== '' ? +env.PAPER_BE_OFF : null, // хоосон = шимтгэл (PAPER_COST)
    mode: ['part', 'be', 'full'].includes(env.PAPER_MODE) ? env.PAPER_MODE : 'part',
    cost: env.PAPER_COST != null && env.PAPER_COST !== '' ? +env.PAPER_COST : 0.3, // spread+шимтгэл ($ үнэ)
    maxBars: +env.PAPER_MAX_BARS || 400,        // ийм олон лааны дараа хаагдаагүй бол зах зээлийн үнээр хаана
    tfs: ((env.PAPER_TFS || '').trim() || '1m,5m,15m').split(',').map(s => s.trim()).filter(Boolean), // шинэ арилжаа нээх хүрээ (хэрэглэгч 2026-12-22: зөвхөн 1м, 5м, 15м)
    weekend: !/^(1|on|true|yes)$/i.test(env.PAPER_WEEKEND || ''),            // true = амралтын өдөр нээхгүй
    // SL-ийн дараа 1-ийн цэгт буцаж ирэхэд дахин орох: off (анхдагч — хэрэглэгч 2026-12-21: SL цохисон арилжааны араас орохгүй),
    // on = paper дансаар бодитоор орно, shadow = зөвхөн "орсон бол" гэж тооцож тайлагнана, 1h / 30m,1h = зөвхөн эдгээр хүрээнд бодитоор
    re: /^(1|on|true|yes)$/i.test(env.PAPER_REENTRY || '') || /\d+[mhd]/.test(env.PAPER_REENTRY || ''),
    reShadow: /^(1|on|true|yes|shadow)$/i.test(env.PAPER_REENTRY || '') || /\d+[mhd]/.test(env.PAPER_REENTRY || ''),
    reMinRR: env.PAPER_RE_MINRR != null && env.PAPER_RE_MINRR !== '' ? +env.PAPER_RE_MINRR : 0.5,
    reTfs: (env.PAPER_REENTRY || '').split(',').map(s => s.trim()).filter(s => /^\d+[mhd]$/.test(s)),
    reBars: +env.PAPER_RE_BARS || 60,                                         // SL-ээс хойш хэдэн лааны дотор
    learn: /^(off|0|false|no)$/i.test(env.PAPER_LEARN || '') ? 'off' : /^adapt$/i.test(env.PAPER_LEARN || '') ? 'adapt' : 'note', // SL сургамж: note = зөвхөн тэмдэглэл, adapt = алгасах/эрсдэл ½
  };
}

// ⚡ Шилжүүлэгчийн эхэнд entry-ийн тусдаа данс (хэрэглэгч 2026-12-22: $500, зөвхөн энэ entry). OT данс энэ entry-г нээхгүй.
const seCfg = (cfg, env, o) => ({ ...cfg, acc: 'se', nm: '⚡ A+ Setup данс', start: +env.PAPER_SE_BALANCE || 500, maxOpen: cfg.seMax, profit: o.seUsd, loss: o.seSl, seO: { usd: o.seUsd, sl: o.seSl, m: o.seM, be: o.seBe, hold: !!o.seHold && !(o.seM > 0) } });

const dayOf = (t, tz = UBTZ) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
function nyClosed(t) { // Алтны зах: Баасан 17:00 NY → Ням 18:00 NY хаалттай
  const p = {}; new Intl.DateTimeFormat('en-US', { timeZone: NYTZ, weekday: 'short', hour: '2-digit', hourCycle: 'h23' }).formatToParts(t).forEach(x => p[x.type] = x.value);
  const h = +p.hour; return p.weekday === 'Sat' || (p.weekday === 'Fri' && h >= 17) || (p.weekday === 'Sun' && h < 18);
}
const isW = x => x.R > 0.1, isL = x => !isW(x) && (x.res === 'sl' || x.R < -0.1); // backtest-тэй ижил тодорхойлолт
const r2 = x => Math.round(x * 100) / 100;
const f2 = x => x == null || isNaN(x) ? '—' : x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd = x => (x >= 0 ? '+$' : '−$') + Math.abs(x).toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 });

function load(file, cfg) {
  let P = null; try { P = JSON.parse(fs.readFileSync(file, 'utf8')) } catch (e) { }
  // Эхлэх дансны тохиргоо өөрчлөгдвөл хуучин дансыг хураангуйлж хадгалаад шинэ данс нээнэ (нээлттэй виртуал арилжаа хаагдана)
  let reset = null;
  if (P && P.v && P.start !== cfg.start) {
    const st = stats(P.closed);
    reset = { at: Date.now(), start: P.start, bal: P.bal, n: st.N, wr: r2(st.wr), net: r2(st.net), open: P.open.length };
    P = { v: 1, prev: [...(P.prev || []), reset].slice(-10), sumDay: P.sumDay, hb: P.hb, px: P.px, src: P.src };
  }
  if (!P || !P.v) P = { v: 1 };
  if (!P.open) Object.assign(P, { start: cfg.start, bal: cfg.start, open: [], closed: [], days: {}, eq: [], created: Date.now() });
  if (reset) P._reset = `🧪🔄 <b>Paper данс шинээр эхэллээ</b>${` · ${cfg.nm || '⭐ OT Setup данс'}`} — эхлэх данс $${f2(reset.start)} → <b>$${f2(cfg.start)}</b>, бүх TP = $${f2(cfg.profit)}\n` +
    `Хуучин данс: $${f2(reset.bal)} (${usd(reset.bal - reset.start)}) · ${reset.n} арилжаа · win ${Math.round(reset.wr * 100)}%${reset.open ? ` · ${reset.open} нээлттэй арилжаа хаагдсан` : ''}`;
  P.cfg = { loss: cfg.loss, part2: cfg.part2, twoBe: cfg.twoBe, htfExit: cfg.htfExit, htfHold: cfg.htfHold, legs: cfg.legs.join(','), legTp: cfg.legTp, be: cfg.be, beTp1: cfg.beTp1, beOff: cfg.beOff, re: cfg.re ? (cfg.reTfs.length ? cfg.reTfs.join(',') : 'on') : cfg.reShadow ? 'shadow' : 'off', reMinRR: cfg.reMinRR, reBars: cfg.reBars, learn: cfg.learn, entry: cfg.entry, risk: cfg.risk, profit: cfg.profit, newsMin: cfg.newsMin, daily: cfg.daily, maxOpen: cfg.maxOpen, se: cfg.se, seMax: cfg.seMax, mode: cfg.mode, cost: cfg.cost, maxBars: cfg.maxBars };
  if (!cfg.acc && cfg.pb) P.cfg.pb = { ...cfg.pb };
  if (cfg.acc) Object.assign(P.cfg, { acc: cfg.acc, seO: cfg.seO });
  return P;
}
function save(file, P) {
  P._reset = undefined;
  // Олон гардаг ⚡ арилжаа OT-ийн түүхийг шахахгүйн тулд тус тусад нь 500-г хадгална
  const kp = new Set([...P.closed.filter(x => x.se).slice(-500), ...P.closed.filter(x => x.pb).slice(-500), ...P.closed.filter(isOT).slice(-500)]);
  P.closed = P.closed.filter(x => kp.has(x)); P.eq = P.eq.slice(-2000);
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

// Entry шүүлтүүр (lib/filter.js): хангаагүй бол чимээгүй алгасаж, өдрийн тайланд тоог нь харуулна
function passes(P, opt, q) {
  if (!opt.flt) return true;
  const F = opt.flt(q); if (F.ok) return F;
  if (F.wait) return undefined;                                  // чиглэлийн өгөгдөл түр дутуу — дараагийн ажиллалтад дахин шалгана
  const D = day(P, q.T); D.flt = (D.flt || 0) + 1; return null;
}
// Үндсэн 2 оролтыг 1м лаагаар дагах боломжтой эсэх. Том цагийн лаанд дуусдаг (≤ 4ц) хүрээнд л: 1м-ийн түүх арилжааны туршид хүрэлцэнэ.
const canFine = (T, d, m1) => !!(T.ru && T.ms > 6e4 && T.hms > 0 && T.hms <= 144e5 && m1 && m1.length && m1[m1.length - 1].t + 6e4 >= d[d.length - 1].t + T.ms);
// Нэг бүтэц дээр 3 оролт (хэрэглэгч 2026-12-23): A+ Setup → Pullback Setup → OT Setup. Энэ шилжүүлэгч дээр (Ш0-ийн лаагаар танина) A+ нээгдсэн эсэх
const seqOf = Ps => (tf, s, tC) => { const id = `se|${tf}|${s}|${tC}`; return Ps.some(P => P && [...P.open, ...P.closed].some(x => x.se && x.id === id)) };
// Setup-ыг симуляц хийх лаанууд (f = чиглэлд нормчилсон d). Нээлттэй арилжаа нээгдсэн горимоороо (T.fine) үргэлжилнэ.
// null = 1м түр дутуу, энэ удаа алгасна (том лаагаар дахин тооцвол бүртгэгдсэн үйл явдалтай зөрнө); хугацаа нь өнгөрсөн бол том лаагаар дуусгана
function series(C, T, d, f, m1) {
  const ok = canFine(T, d, m1);
  if (T.fine && !(ok && m1[0].t <= T.t)) return d[d.length - 1].t + T.ms > (T.dl || 0) + 36e5 ? f : null;
  return ok && (T.fine || !T.ev.length) ? SC.fine(f, T.dir > 0 ? m1 : C.negD(m1), T.ms, T.vT) : f;
}
const barOf = (T, t) => T.fine ? Math.floor(t / T.ms) * T.ms : t;   // 1м-ийн цаг → өөрийн хүрээний лаа
const otQ = (d, R, tf, s, T) => ({ tf, s, T, tC: d[R.C.i].t, tD: d[R.D.i].t, tr: R.tr, main: R.main });

// Нэг хүрээний лаан дээр paper данс шинэчилнэ. Telegram-д илгээх мессежүүдийг буцаана.
function step(C, P, cfg, d, tf, now, opt = {}) {
  const msgs = [], ms = C.TFMS[tf], n = d.length, AT = C.atrAdx(d).atr, W = 300;
  const win = Math.max(3 * ms, 40 * 6e4), dirNm = s => s > 0 ? 'BUY 🟢▲' : 'SELL 🔴▼';
  const px = (T, p) => T.dir * p, money = (T, dp, part) => dp * T.lot * part * 100;

  // 1) Нээлттэй арилжаануудыг удирдах
  for (const T of P.open.filter(x => x.tf === tf && isOT(x))) {
    const f0 = T.dir > 0 ? d : C.negD(d), f = T.ru && !T.re ? series(C, T, d, f0, opt.m1) : f0; if (!f) continue;
    const r = T.re ? AU.simFixed(f, T, P.cfg.mode, P.cfg.maxBars) : T.ru ? SC.simTwo(f, T, P.cfg) : T.sc ? SC.simScale(f, T, { ...P.cfg, risk: T.riskPct || P.cfg.risk, profit: T.profit || P.cfg.profit }) : simulate(f, T, P.cfg.mode, P.cfg.maxBars);
    if (!r) continue;
    T.tp = r2(px(T, r.tp)); T.tp1 = r2(px(T, r.tp1)); T.tp2 = r2(px(T, r.tp2)); T.sl = r2(px(T, r.stop));
    if (T.sc) { msgs.push(...scaleEv(P, cfg, T, r, tf)); if (T.res) { P.open = P.open.filter(x => x !== T); P.closed.push(T) } continue }
    for (const e of r.ev) {
      if (T.ev.some(x => x.k === e.k)) continue;
      const part = P.cfg.mode === 'part' && (e.k === 'tp1' || e.k === 'tp2') ? 1 / 3 : 0;
      const fin = ['sl', 'be', 'tr', 'tp', 'to'].includes(e.k);
      const share = fin ? T.rem : part, pl = r2(money(T, e.p - (T.sc ? e.avg : T.e), share)); // хэсэгчилсэн бол дундаж entry-ээс
      T.rem = r2(T.rem - share); T.pnl = r2((T.pnl || 0) + pl); P.bal = r2(P.bal + pl);
      const D = day(P, e.t); D.pnl = r2(D.pnl + pl);
      T.ev.push({ k: e.k, t: e.t, p: r2(px(T, e.p)), usd: pl });
      const head = `${dirNm(T.dir)} · ${TFL[tf] || tf} · "${T.mdl || '—'}"`;
      if (e.k === 'tp1') msgs.push(`🧪✅ <b>Paper: TP1 хүрлээ</b> · ${head}\nTP1 ${f2(px(T, e.p))}${part ? ` · ⅓ хаалаа <b>${usd(pl)}</b>` : ''}\nSL → entry (${f2(T.en)}) — арилжаа эрсдэлгүй боллоо.\n💼 Данс: <b>$${f2(P.bal)}</b>`);
      if (e.k === 'tp2') msgs.push(`🧪✅✅ <b>Paper: TP2 хүрлээ</b> · ${head}\nTP2 ${f2(px(T, e.p))}${part ? ` · ⅓ хаалаа <b>${usd(pl)}</b>` : ''}${P.cfg.mode !== 'full' ? `\nSL → TP1 (${f2(T.tp1)}) — үлдсэн ⅓ ашигтай хамгаалагдлаа.` : ''}\n💼 Данс: <b>$${f2(P.bal)}</b>`);
      if (fin) {
        T.res = e.k; T.tx = e.t; T.xp = r2(px(T, e.p)); T.R = r2(T.pnl / T.risk$);
        if (e.k === 'sl') { T.auW = 1; if (cfg.reShadow && !T.re) T.reW = 1 }       // SL-ийн дараах ажиглалт (дүн шинжилгээ, дахин оролт)
        if (isW(T)) D.w++; else if (isL(T)) D.l++; else D.be++;
        P.eq.push([e.t, P.bal]);
        const ttl = { tp: '🏆 Paper: TP3 — үндсэн хэмжээ гүйцлээ!', sl: '⛔ Paper: Stop loss', be: '↩️ Paper: Entry дээр хаагдлаа (BE)', tr: '🔒 Paper: TP1 дээр хамгаалсан SL-ээр хаагдлаа', to: '⌛ Paper: Хугацаа дууссан тул хаалаа' }[e.k];
        msgs.push(`🧪 <b>${ttl}</b> · ${head}\n${T.sc ? `${T.legs.length}/${(T.lg || Object.keys(SC.LEGS)).length} оролт (${T.legs.map(x => SC.LEGS[x.k]).join(', ')}) · дундаж ` : ''}Entry ${f2(T.en)} → ${f2(T.xp)} · lot ${T.lot.toFixed(2)}\nҮр дүн: <b>${usd(T.pnl)}</b> (${T.R >= 0 ? '+' : ''}${T.R.toFixed(2)}R)\n💼 Данс: <b>$${f2(P.bal)}</b> (${usd(P.bal - P.start)} нийт)`);
        break;
      }
    }
    if (T.res) { P.open = P.open.filter(x => x !== T); P.closed.push(T) }
  }

  // 1b) SL авсан арилжааны дараах хөдөлгөөн: дүн шинжилгээ + 1-ийн цэгт буцаж ирэхэд дахин оролт
  if (!opt.noPost) msgs.push(...afterSL(C, P, cfg, d, tf, now, opt));

  // 2) Шинэ entry → виртуал арилжаа нээх
  if (cfg.tfs.length && !cfg.tfs.includes(tf)) return msgs;
  const atr = AT[n - 1];
  if (P.cfg.entry !== 'single') { msgs.push(...openScale(C, P, cfg, d, tf, now, opt, AT, f2s => step(C, P, { ...cfg, tfs: ['__none__'] }, d, tf, now, opt))); return msgs }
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
    const F = passes(P, opt, otQ(d, R, tf, s, tT)); if (!F) { if (F === null) skip(); continue }
    const nw = cfg.newsMin > 0 && (opt.news || []).find(x => Math.abs(x.t - tT) <= cfg.newsMin * 6e4);
    if (nw) { skip(`📰 Paper: ${TFL[tf]} OT Setup ${s > 0 ? 'BUY' : 'SELL'} entry алгаслаа — мэдээний шүүлтүүр: <b>${nw.title}</b> (${new Date(nw.t).toLocaleTimeString('mn-MN', { timeZone: UBTZ, hour: '2-digit', minute: '2-digit', hour12: false })} УБ, ±${cfg.newsMin} мин).`); continue }
    const D = day(P, tT);
    if (D.pnl <= -cfg.daily / 100 * D.start) {
      skip(P.limDay === dayOf(tT) ? '' : `🛑 <b>Paper: өдрийн алдагдлын хязгаар</b> (−${cfg.daily}%) хүрсэн тул өнөөдөр шинэ арилжаа нээхгүй.\nӨнөөдөр: ${usd(D.pnl)} · Данс $${f2(P.bal)}`);
      P.limDay = dayOf(tT); continue;
    }
    if (P.open.filter(isOT).length >= cfg.maxOpen) { skip(`⏸ Paper: ${TFL[tf]} OT Setup ${s > 0 ? 'BUY' : 'SELL'} entry алгаслаа — нэг дор ${cfg.maxOpen} арилжаа нээлттэй байна.`); continue }
    const cx = AU.ctx(C, f, R.trig, tT, tf), lz = lesson(P, cfg, cx);
    if (lz.skip) { skip(`🧠 Paper: ${TFL[tf]} OT Setup ${s > 0 ? 'BUY' : 'SELL'} entry алгаслаа — өмнөх SL-ийн сургамж:\n${lz.text}`); continue }
    // Lot: бүх TP хүрвэл cfg.profit ($). part горимд ⅓·⅓·⅓ тул TP3 зайн ⅔-ыг л авна.
    const D3 = R.tp - en, k = P.cfg.mode === 'part' ? 2 / 3 : 1;
    let lot = Math.round(cfg.profit / (D3 * k * 100) * 100) / 100, capped = false;
    const maxLot = Math.floor(P.bal * cfg.risk / 100 / (dist * 100) * 100) / 100;
    if (lot > maxLot) { lot = maxLot; capped = true }
    if (lz.half) lot = Math.floor(lot / 2 * 100) / 100;
    lot = Math.max(0.01, lot);
    const cost = r2(lot * cfg.cost * 100);
    const T = {
      id, tf, dir: s, mdl: R.mdl, cx, t: tT, dT: d[R.D.i].t, a: R.A.p, e: en, s0: sl,
      en: r2(s * en), sl0: r2(s * sl), sl: r2(s * sl), tp: r2(s * R.tp), tp1: r2(s * R.tp1), tp2: r2(s * R.tp2),
      lot, risk$: r2(lot * dist * 100), rem: 1, pnl: -cost, ev: [{ k: 'open', t: tT, p: r2(s * en), usd: -cost }],
    };
    P.bal = r2(P.bal - cost); D.n++; D.pnl = r2(D.pnl - cost);
    P.open.push(T);
    const rr = (R.tp - en) / dist;
    msgs.push(`🧪📥 <b>Paper арилжаа нээлээ — OT Setup ${dirNm(s)}</b> · ${TFL[tf] || tf} · "${R.mdl || '—'}" загвар\n` +
      `• Entry (1): <b>${f2(T.en)}</b>\n• SL (Ш0): ${f2(T.sl0)}\n• TP1 ${f2(T.tp1)} · TP2 ${f2(T.tp2)} · TP3 <b>${f2(T.tp)}</b> · RR 1:${rr.toFixed(2)}\n` +
      `• Lot <b>${lot.toFixed(2)}</b> · бүх TP = <b>+$${f2(lot * D3 * k * 100)}</b>${capped ? ` <i>(${cfg.risk}% эрсдэлээр хязгаарласан)</i>` : ''}\n• Эрсдэл (SL): $${f2(T.risk$)} (${(T.risk$ / P.bal * 100).toFixed(1)}%) · шимтгэл $${f2(cost)}\n` +
      `• Удирдлага: ${{ part: '⅓ TP1 · ⅓ TP2 · ⅓ TP3 · TP1 дээр SL→entry, TP2 дээр SL→TP1', be: 'TP1 дээр SL→entry, TP2 дээр SL→TP1, TP3 хүртэл', full: 'TP3 эсвэл SL хүртэл' }[P.cfg.mode]}\n` +
      (lz.text ? `🧠 <b>Өмнөх SL-ийн сургамж</b>${lz.half ? ' — эрсдэлийг хагаслав' : ''}:\n${lz.text}\n` : '') + `💼 Данс: <b>$${f2(P.bal)}</b>` + (F.c ? '\n' + FL.text(F) : ''));
    if (F.c) T.flt = { ok: F.c.ok, tot: F.c.tot, len: r2(F.len) };
    // Нээгдсэн лаанаас хойш аль хэдийн болсон TP/SL-ийг шууд тусгана
    msgs.push(...step(C, P, { ...cfg, tfs: ['__none__'] }, d, tf, now, opt));
  }
  return msgs;
}

// ⚡ Шилжүүлэгчийн эхэнд entry (1м): нэг оролт, нэг TP, SL = Ш0, BE — дүн нь seOf-ийн тохиргооноос (ашиг $90 давсны дараа 5м лаа эргэтэл барина · SL ≤ $30 · BE ашиг ≈ $30).
// Өөрийн тусдаа данстай (paper-se.json, seCfg); өдрийн алдагдлын хязгаар, мэдээ/амралтын шүүлтүүр нь OT-той ижил дүрэмтэй.
// notes[id] = нээсэн / алгассан тухай мөр — ботын ⚡ дохионы мессежид хавсарна (давхар мессеж илгээхгүй).
function stepSe(C, P, cfg, d, tf, now, opt = {}) {
  const msgs = [], notes = {}, ms = C.TFMS[tf], win = Math.max(3 * ms, 40 * 6e4);
  const manage = () => {
    for (const T of P.open.filter(x => x.se && x.tf === tf)) {
      const A = { s: T.dir, t: T.t, last: T.last, e: T.e, tp: T.tpE, stop: T.stop, be: T.beOn, beT: T.beT, beP: T.beP, rew: T.hold ? T.dir * (T.tpE - T.e) : null };
      let q = SH.advance(A, d, C.seTurn);
      if (A.be && !T.beOn) T.ev.push({ k: 'b:se', t: A.beAt, p: r2(A.stop) });
      T.last = A.last; T.stop = A.stop; T.beOn = A.be; T.sl = r2(A.stop);
      if (!q && now - T.t > 3 * 864e5) q = { st: 'to', xt: d[d.length - 1].t, px: d[d.length - 1].c };
      if (!q) continue;
      const pl = r2(T.dir * (q.px - T.e) * T.lot * 100), D = day(P, q.xt);
      T.res = q.st; T.tx = q.xt; T.xp = r2(q.px); T.rem = 0; T.pnl = r2(T.pnl + pl); T.R = r2(T.pnl / (T.risk$ || 1));
      T.ev.push({ k: q.st, t: q.xt, p: T.xp, usd: pl });
      P.bal = r2(P.bal + pl); D.pnl = r2(D.pnl + pl);
      if (isW(T)) D.w++; else if (isL(T)) D.l++; else D.be++;
      P.eq.push([q.xt, P.bal]);
      P.open = P.open.filter(x => x !== T); P.closed.push(T);
      const ttl = { tp: T.hold ? '✅ 5м лаа эргэхэд ашигтай гарлаа' : '✅ TP хүрлээ', sl: '⛔ Stop loss', be: '↩️ BE дээр хаагдлаа', to: '⌛ Хугацаа дууссан тул хаалаа' }[q.st];
      msgs.push(`🧪⚡ <b>Paper: A+ Setup — ${ttl}</b> · ${T.dir > 0 ? 'BUY 🟢▲' : 'SELL 🔴▼'} · ${TFL[tf] || tf}\n` +
        `${f2(T.en)} → ${f2(T.xp)} · lot ${T.lot.toFixed(2)} · шимтгэл хассан дүн <b>${usd(T.pnl)}</b>\n${seLine(P)}💼 ${P.cfg.acc ? 'A+ Setup данс' : 'Данс'}: <b>$${f2(P.bal)}</b> (${usd(P.bal - P.start)} нийт)`);
    }
  };
  manage();
  if (!cfg.se || !opt.se) return { msgs, notes };
  for (const { id, t, E, q } of SH.scan(C, d, tf, opt.se, now - win - ms)) {
    if (opt.has && opt.has(id)) continue;                          // OT данс урьд нь нээсэн entry-г давхар нээхгүй
    if (P.open.some(x => x.id === id) || P.closed.some(x => x.id === id) || (P.skip || {})[id]) continue;
    if (now - (t + ms) >= win) continue;
    const skip = why => { (P.skip = P.skip || {})[id] = now; notes[id] = `🧪 Paper алгаслаа: ${why}` };
    if (cfg.weekend && nyClosed(t)) { skip('зах хаалттай'); continue }
    const F = passes(P, opt, { ...q, tf, s: E.s, T: t + ms, start: 1 }); if (!F) { if (F === null) skip('шүүлтүүр'); continue }
    const nw = cfg.newsMin > 0 && (opt.news || []).find(x => Math.abs(x.t - t) <= cfg.newsMin * 6e4);
    if (nw) { skip(`мэдээний шүүлтүүр (${nw.title}, ±${cfg.newsMin} мин)`); continue }
    const D = day(P, t);
    if (D.pnl <= -cfg.daily / 100 * D.start) { skip(`өдрийн алдагдлын хязгаар −${cfg.daily}% хүрсэн`); continue }
    if (P.open.filter(x => x.se).length >= cfg.seMax) { skip(`${cfg.seMax} A+ Setup зэрэг нээлттэй байна`); continue }
    const dist = Math.abs(E.e - E.sl), maxLot = Math.floor(P.bal * cfg.risk / (dist * 100) + 1e-6) / 100, lot = Math.min(E.lot, maxLot);
    if (!(lot >= 0.01)) { skip(`данс хүрэлцэхгүй (эрсдэл ≤ ${cfg.risk}%)`); continue }
    const cost = r2(lot * cfg.cost * 100);
    P.open.push({
      id, se: 1, ...(E.hold ? { hold: 1 } : {}), tf, dir: E.s, mdl: 'A+ Setup', t, e: E.e, tpE: E.tp, s0: E.s * E.sl, stop: E.sl, beT: E.beT, beP: E.beP, beOn: 0,
      en: r2(E.e), sl0: r2(E.sl), sl: r2(E.sl), tp: r2(E.tp), lot, risk$: r2(lot * dist * 100), rem: 1, pnl: -cost,
      ev: [{ k: 'open', t, p: r2(E.e), usd: -cost }],
    });
    if (F.sw) P.open[P.open.length - 1].sw = { k: F.sw.k, p: r2(F.sw.p), t: F.sw.t };
    if (F.c) P.open[P.open.length - 1].flt = { ok: F.c.ok, tot: F.c.tot, len: r2(F.len) };
    P.bal = r2(P.bal - cost); D.n++; D.pnl = r2(D.pnl - cost);
    notes[id] = `🧪📥 <b>Paper данс энэ entry-г нээлээ</b> · lot ${lot.toFixed(2)}${lot < E.lot ? ` (${cfg.risk}% эрсдэлээр багасгасан)` : ''} · шимтгэл $${f2(cost)} · ${P.cfg.acc ? 'A+ Setup ' : ''}данс $${f2(P.bal)}`;
    manage();                                                      // нээгдсэнээс хойш аль хэдийн болсон TP / SL / BE
  }
  return { msgs, notes };
}
function seLine(P) {
  const T = P.closed.filter(x => x.se); if (!T.length) return '';
  const st = stats(T), c = k => T.filter(x => x.res === k).length;
  return `⚡ A+ Setup: ${st.N} арилжаа · TP ${c('tp')} · BE ${c('be')} · SL ${c('sl')} · нийт ${usd(st.net)}\n`;
}

function pbLine(P) {
  const T = P.closed.filter(x => x.pb); if (!T.length) return '';
  const st = stats(T), hit = T.filter(x => x.h1).length;
  return `↩ Pullback Setup: ${st.N} арилжаа · 1-ийн цэг хүрсэн ${hit} · SL ${T.filter(x => x.res === 'sl').length} · нийт ${usd(st.net)}\n`;
}

// ↩ Pullback Setup: шилжүүлэгч дуусахад эсрэг чиглэлд нэг оролт, 3 TP (lib/pullback.js). OT Setup-ийн дансанд, өдрийн хязгаар / мэдээ / амралтын дүрэм нь ижил.
// Чиглэлийн шүүлтүүр хамаарахгүй: энэ нь шилжүүлэгчийн эсрэг богино хөдөлгөөн.
function stepPb(C, P, cfg, d, tf, now, opt = {}) {
  const msgs = [], ms = C.TFMS[tf], win = Math.max(3 * ms, 40 * 6e4), c = cfg.pb;
  const bal = () => `💼 Данс: <b>$${f2(P.bal)}</b>`;
  const manage = () => {
    for (const T of P.open.filter(x => x.pb && x.tf === tf)) {
      const evs = PB.advance(T, d, ms, opt.m1, T.beOff), head = `${T.dir > 0 ? 'BUY 🟢▲' : 'SELL 🔴▼'} · ${TFL[tf] || tf}`;
      if (T.left > 0 && now - T.t > P.cfg.maxBars * ms) { const b = d[d.length - 1]; evs.push({ k: 'to', t: b.t, p: b.c, lot: T.left }); T.left = 0 }
      evs.forEach((e, i) => {
        const pl = r2(T.dir * (e.p - T.e) * e.lot * 100), D = day(P, e.t), fin = i === evs.length - 1 && T.left <= 0;
        T.pnl = r2(T.pnl + pl); P.bal = r2(P.bal + pl); D.pnl = r2(D.pnl + pl);
        T.ev.push({ k: e.k, t: e.t, p: r2(e.p), usd: pl });
        if (!fin) {
          if (e.lot > 0 || e.k === 'tp1') msgs.push(`🧪✅ <b>Paper: ↩ Pullback Setup — ${e.k === 'tp1' ? 'TP1 (1-ийн цэг) хүрлээ' : 'TP2 (Entry Zone) хүрлээ'}</b> · ${head}\n${f2(T.en)} → ${f2(e.p)} · ${e.lot.toFixed(2)} lot · <b>${usd(pl)}</b>${e.k === 'tp1' ? `\n🛡 Үлдсэн lot-ын SL → ${f2(T.e + T.dir * T.beOff)} (BE)` : ''}\n${bal()}`);
          return;
        }
        T.res = e.k === 'tp1' || e.k === 'tp2' ? 'tp' : e.k; T.tx = e.t; T.xp = r2(e.p); T.R = r2(T.pnl / (T.risk$ || 1));
        if (isW(T)) D.w++; else if (isL(T)) D.l++; else D.be++;
        P.eq.push([e.t, P.bal]); P.open = P.open.filter(x => x !== T); P.closed.push(T);
        const ttl = { tp: '🏆 TP3: pullback дууслаа', tr: '🔒 TP1 авсан, үлдсэн нь BE дээр хаагдлаа', sl: '⛔ Stop loss', to: '⌛ Хугацаа дууссан тул хаалаа' }[T.res];
        msgs.push(`🧪↩ <b>Paper: Pullback Setup — ${ttl}</b> · ${head}\n${f2(T.en)} → ${f2(T.xp)}\nҮр дүн: <b>${usd(T.pnl)}</b> (${T.R >= 0 ? '+' : ''}${T.R.toFixed(2)}R)\n${pbLine(P)}${bal()} (${usd(P.bal - P.start)} нийт)`);
      });
      T.rem = T.left / T.lot; T.sl = r2(T.stop);
    }
  };
  manage();
  if (!c || !c.on || !c.tfs.includes(tf)) return msgs;
  const o = { shift: c.shift, rr: c.rr, minSl: c.minSl, profit: cfg.profit, loss: Math.min(cfg.loss, P.bal * cfg.risk / 100), cost: cfg.cost, seq: opt.seq };
  for (const E of PB.scan(C, d, tf, o, now - win - ms)) {
    if (P.open.some(x => x.id === E.id) || P.closed.some(x => x.id === E.id) || (P.skip || {})[E.id] || now - (E.t + ms) >= win) continue;
    const skip = why => { (P.skip = P.skip || {})[E.id] = now; if (why) msgs.push(`⏸ Paper: ${TFL[tf]} ↩ Pullback Setup ${E.dir > 0 ? 'BUY' : 'SELL'} алгаслаа — ${why}`) };
    if (cfg.weekend && nyClosed(E.t)) { skip(); continue }
    const nw = cfg.newsMin > 0 && (opt.news || []).find(x => Math.abs(x.t - E.t) <= cfg.newsMin * 6e4);
    if (nw) { skip(`мэдээний шүүлтүүр: <b>${nw.title}</b> (±${cfg.newsMin} мин).`); continue }
    const D = day(P, E.t);
    if (D.pnl <= -cfg.daily / 100 * D.start) { skip(P.limDay === dayOf(E.t) ? '' : `өдрийн алдагдлын хязгаар −${cfg.daily}% хүрсэн.`); P.limDay = dayOf(E.t); continue }
    if (P.open.filter(x => x.pb).length >= c.max) { skip(`нэг дор ${c.max} Pullback Setup нээлттэй байна.`); continue }
    const dist = Math.abs(E.e - E.sl), cost = r2(E.lot * cfg.cost * 100), gain = [E.tp1, E.tp2, null].reduce((a, p, i) => a + (p == null ? 0 : E.q[i] * Math.abs(E.e - p) * 100), 0);
    P.open.push({ id: E.id, pb: 1, tf, dir: E.dir, mdl: 'Pullback Setup', t: E.t, e: E.e, stop: E.sl, beOff: cfg.twoBe, last: E.t + ms, left: E.lot, q: E.q, be: 0,
      en: r2(E.e), sl0: E.sl, sl: E.sl, tp1: E.tp1, tp2: E.tp2, tp: E.tp, lot: E.lot, risk$: r2(E.lot * dist * 100), rem: 1, pnl: -cost, ...(E.seq ? { seq: 1 } : {}), len: r2(E.len), ev: [{ k: 'open', t: E.t, p: r2(E.e), usd: -cost }] });
    P.bal = r2(P.bal - cost); D.n++; D.pnl = r2(D.pnl - cost);
    const part = i => `${E.q[i].toFixed(2)} lot`;
    msgs.push(`🧪📥 <b>Paper арилжаа нээлээ — ↩ Pullback Setup ${E.dir > 0 ? 'BUY 🟢▲' : 'SELL 🔴▼'}</b> · ${TFL[tf] || tf}\nШилжүүлэгч (${E.len.toFixed(2)}×) дуусаж, pullback эхэллээ.\n${E.seq ? '🔗 Нэг бүтцийн 2 дахь оролт (A+ Setup-ын дараа)\n' : ''}` +
      `🎯 Entry: <b>${f2(E.e)}</b> · lot <b>${E.lot.toFixed(2)}</b>${E.capped ? ' <i>(SL хязгаараар багассан)</i>' : ''}\n⛔ SL (шилжүүлэгчийн төгсгөл): <b>${f2(E.sl)}</b> <i>(−$${f2(E.lot * (dist + cfg.cost) * 100)})</i>\n` +
      `✅ TP1 · 1-ийн цэг ${f2(E.tp1)} (${part(0)}, SL → BE ${f2(E.e + E.dir * cfg.twoBe)})\n${E.tp2 != null ? `✅ TP2 · Entry Zone ${f2(E.tp2)} (${part(1)})\n` : ''}` +
      (E.q[2] > 0 ? `✅ TP3 · pullback дуустал (${part(2)}), хамгийн ихдээ Ш0 ${f2(E.tp)}\n` : '') + `📐 TP1 хүртэл RR 1:${E.rr.toFixed(1)}${gain ? ` · TP1${E.tp2 != null ? ' + TP2' : ''} = +$${f2(gain)}` : ''}\n${bal()}`);
    manage();
  }
  return msgs;
}

// 3 хэсэгчилсэн оролтын үйл явдлууд: оролт бөглөгдөх, оролт бүрийн BE, оролт бүрийн TP/SL/BE гаралт, арилжааны төгсгөл
const LT = (P, k) => ((P.cfg.legTp || SC.LEG_TP)[k]) || 'tp';
function legsTxt(T) {
  if (T.ru) return T.legs.map(L => `   ${{ tp: '✅', sl: '⛔', be: '🛡', to: '⌛', ht: '⏰' }[L.x] || '•'} Entry ${legNo(T, L.k)} ${f2(L.p)} × ${L.lot.toFixed(2)}${L.pt ? ` · TP2 ${f2(L.pt.p)} × ${L.pt.lot.toFixed(2)}` : ''} → ${f2(L.xp)} · <b>${usd(L.pnl || 0)}</b>`).join('\n');
  return (T.legs || []).map(L => `   ${L.x ? { tp: '✅', sl: '⛔', be: '↩️', to: '⌛', ht: '⏰' }[L.x] || '•' : L.be ? '🛡' : '⏳'} ${SC.LEGS[L.k]} ${f2(L.p)} × ${L.lot.toFixed(2)} → ${TPN[L.tpK] || 'TP'} ${f2(L.tp)} · SL ${f2(L.sl)}${L.be ? ' (BE)' : ''}${L.x ? ` · <b>${usd(L.pnl || 0)}</b>` : ''}`).join('\n');
}
function beTxt(P) {
  const B = P.cfg.be; if (!B) return 'BE унтраалттай';
  return `үнэ оролтоос TP чиглэлд ${B.usd != null ? '$' + f2(B.usd) : Math.round(B.pct * 100) + '%'} явж лаа хаагдвал SL → entry ${P.cfg.beOff != null ? '±$' + f2(P.cfg.beOff) : '+шимтгэл'}`;
}
// Үндсэн 2 оролтын удирдлагын товч
function twoTxt(T) {
  const u = T.ru, a = Math.round(u.part * 100);
  return `TP1 → 2 оролтын SL entry ${T.dir > 0 ? '+' : '−'}$${f2(u.beOff)} (BE) · TP2 → ашгийн ${a}%-ийг авна · TP3 → үлдсэн lot`;
}
const legNo = (T, k) => T.ru ? { f3: 1, f2: 2 }[k] : 0;
// Нэг оролтын TP2 + TP3 нийт ашиг ($)
const legGain = (T, L) => (L.cut * Math.abs(T.tp2 - L.p) + (L.lot - L.cut) * Math.abs(T.tp - L.p)) * 100;
function scaleEv(P, cfg, T, r, tf) {
  const msgs = [], s = T.dir, px = p => r2(s * p), dirNm = s > 0 ? 'BUY 🟢▲' : 'SELL 🔴▼', head = `${dirNm} · ${TFL[tf] || tf} · "${T.mdl || '—'}"`;
  const on = T.lg || Object.keys(SC.LEGS);
  (T.legs || []).forEach(L => { if (!L.tpK) L.tpK = LT(P, L.k) });   // хуучин (дундаж entry-тэй) нээлттэй арилжааг шинэ дүрэмд шилжүүлнэ
  const sync = lg => (T.legs || []).forEach(L => { const q = (lg || []).find(x => x.k === L.k); if (q) { L.tp = px(q.tp); L.sl = px(q.stop); L.be = q.be } });
  for (const e of r.ev) {
    if (T.ev.some(x => x.k === e.k)) continue;
    sync(e.lg);
    if (SC.LEGS[e.k]) {                                           // хэсэгчилсэн оролт бөглөгдлөө
      const cost = r2(e.lot * P.cfg.cost * 100), D = day(P, e.t), first = !T.legs.length;
      T.legs.push({ k: e.k, t: e.t, p: px(e.p), lot: e.lot, ...(T.ru ? { cut: e.cut, left: e.lot } : {}), tpK: T.ru ? 'tp' : LT(P, e.k), tp: px((e.lg.find(x => x.k === e.k) || {}).tp), sl: T.sl0, be: false });
      T.lot = r2(T.legs.reduce((a, x) => a + x.lot, 0)); T.e = e.avg; T.en = px(e.avg);
      T.risk$ = r2(T.legs.reduce((a, x) => a + x.lot * Math.abs(x.p - T.sl0), 0) * 100);
      T.pnl = r2((T.pnl || 0) - cost); P.bal = r2(P.bal - cost); D.pnl = r2(D.pnl - cost); if (first) { D.n++; T.t = e.t }
      T.ev.push({ k: e.k, t: e.t, p: px(e.p), usd: -cost });
      const L = T.legs[T.legs.length - 1], left = on.filter(k => !T.legs.some(x => x.k === k) && (k !== 'f2' || T.z != null));
      if (T.ru) {
        const gain = T.legs.reduce((a, x) => a + legGain(T, x), 0), loss = r2(T.risk$ + T.legs.reduce((a, x) => a + x.lot, 0) * P.cfg.cost * 100);
        msgs.push(`🧪📥 <b>Paper: Entry ${legNo(T, e.k)} — ${SC.LEGS[e.k]}</b> · OT Setup ${head}\n` +
          `🎯 Entry: <b>${f2(L.p)}</b> · lot ${e.lot.toFixed(2)}${e.cap ? ' <i>(SL хязгаараар багассан)</i>' : ''}\n` +
          `⛔ SL (Ш0): <b>${f2(T.sl0)}</b> · 🛡 BE (TP1-д): ${f2(px(s * L.p + T.ru.beOff))}\n` +
          `✅ TP1 ${f2(T.tp1)} · TP2 ${f2(T.tp2)} · TP3 <b>${f2(T.tp)}</b>\n` +
          (T.htf ? HT.text(T.htf, s) + '\n' : '') +
          (r.dl ? `⏰ ${HT.hm(r.dl)} УБ хүртэл дуусгана (том цагийн лаа хаагдана)${T.ru.hold ? ', 30м, 1ц лаа арилжааны талд бол барина' : ''}\n` : '') +
          `📋 ${twoTxt(T)}\n` +
          `💰 Нийт ${T.legs.length}/${on.length} оролт · бүх TP <b>+$${f2(gain)}</b> · SL <b>−$${f2(loss)}</b> (хязгаар $${f2(T.ru.loss)})\n` +
          (left.length ? `⏳ Хүлээж буй: ${left.map(k => `Entry ${legNo(T, k)} · ${SC.LEGS[k]} ${f2(px(k === 'f2' ? T.z : T.t1))}`).join(' · ')}\n` : '') +
          `💼 Данс: <b>$${f2(P.bal)}</b>`);
        continue;
      }
      msgs.push(`🧪📥 <b>Paper: ${T.legs.length}-р оролт — ${SC.LEGS[e.k]}</b> · OT Setup ${head}\n` +
        `• Үнэ: <b>${f2(L.p)}</b> · lot ${e.lot.toFixed(2)}${e.cap ? ` <i>(эрсдэлээр хязгаарласан)</i>` : ''} · шимтгэл $${f2(cost)}\n` +
        `• Энэ оролтын TP: <b>${TPN[L.tpK]} ${f2(L.tp)}</b> (+$${f2(Math.abs(L.tp - L.p) * L.lot * 100)}) · SL (Ш0) ${f2(T.sl0)}\n` +
        `• BE: ${beTxt(P)}\n` +
        `• Нийт: ${T.legs.length}/${on.length} оролт · lot <b>${T.lot.toFixed(2)}</b> · эрсдэл −$${f2(T.risk$)} (${(T.risk$ / P.bal * 100).toFixed(1)}%)\n` +
        (left.length ? `• Хүлээж буй: ${left.map(k => k === 'f2' ? `Entry Zone ${f2(px(T.z))} → ${TPN[LT(P, k)]}` : k === 'f3' ? `1-ийн цэг ${f2(px(T.t1))} → ${TPN[LT(P, k)]}` : `эргэлтийн лаа → ${TPN[LT(P, k)]}`).join(' · ')} (TP1 хүрвэл цуцлагдана)\n` : '') +
        `💼 Данс: <b>$${f2(P.bal)}</b>`);
      continue;
    }
    if (e.k.startsWith('b:')) {                                     // оролтын SL → BE
      const L = T.legs.find(x => x.k === e.leg); if (!L) continue;
      L.be = true; L.sl = px(e.p);
      T.ev.push({ k: e.k, t: e.t, p: L.sl });
      if (e.tp1) continue;                                          // TP1-ийн нийт BE — нэг мессежээр (доор 'tp1')
      msgs.push(`🧪🛡 <b>Paper: ${SC.LEGS[e.leg]} оролт BE боллоо</b> · ${head}\nEntry ${f2(L.p)} → SL <b>${f2(L.sl)}</b> (entry-ийн дэргэд) — энэ хэсэг эрсдэлгүй. TP ${TPN[L.tpK]} ${f2(L.tp)} хэвээр.`);
      continue;
    }
    if (e.k.startsWith('p:')) {                                     // TP2: оролтыг хэсэгчлэн хаана (мессеж доор 'tp2'-ийн нэгдсэн)
      const L = T.legs.find(x => x.k === e.leg); if (!L) continue;
      const pl = r2((e.p - e.e) * e.lot * 100), D = day(P, e.t);
      L.left = r2(L.left - e.lot); L.pt = { t: e.t, p: px(e.p), lot: e.lot, pnl: pl }; L.pnl = r2((L.pnl || 0) + pl);
      T.pnl = r2((T.pnl || 0) + pl); P.bal = r2(P.bal + pl); D.pnl = r2(D.pnl + pl);
      T.ev.push({ k: e.k, t: e.t, p: px(e.p), usd: pl });
      msgs.push(`🧪✂️ <b>Paper: TP2 — Entry ${legNo(T, L.k)} хэсэгчлэн хаалаа</b> · ${head}\n${f2(L.p)} → ${f2(px(e.p))} · ${e.lot.toFixed(2)} lot · <b>${usd(pl)}</b>\nҮлдсэн ${L.left.toFixed(2)} lot → TP3 ${f2(T.tp)}\n💼 Данс: <b>$${f2(P.bal)}</b>`);
      continue;
    }
    if (e.k.startsWith('x:')) {                                     // оролт өөрийн TP / SL / BE / хугацаагаар хаагдлаа
      const L = T.legs.find(x => x.k === e.leg); if (!L) continue;
      const q = T.ru ? L.left : L.lot, pl = r2((e.p - e.e) * q * 100), D = day(P, e.t);   // бүртгэгдсэн (үлдсэн) lot-оор
      L.x = e.why; L.xp = px(e.p); L.xt = e.t; L.pnl = r2((L.pnl || 0) + pl); if (T.ru) L.left = 0;
      T.pnl = r2((T.pnl || 0) + pl); P.bal = r2(P.bal + pl); D.pnl = r2(D.pnl + pl);
      T.ev.push({ k: e.k, t: e.t, p: L.xp, usd: pl });
      const ttl = { tp: `✅ ${T.ru && Math.abs(L.xp - T.tp2) < 0.006 ? 'TP2' : TPN[L.tpK]} авлаа`, ht: '⏰ том цагийн лаа хаагдсан', sl: '⛔ SL', be: '↩️ BE-ээр хаагдлаа', to: '⌛ Хугацаа' }[e.why] || e.why;
      const rest = T.legs.filter(x => !x.x).length;
      if (rest || !['to', 'ht'].includes(e.why)) msgs.push(`🧪 <b>Paper: ${T.ru ? `Entry ${legNo(T, L.k)} · ` : ''}${SC.LEGS[e.leg]} — ${ttl}</b> · ${head}\n${f2(L.p)} → ${f2(L.xp)} · lot ${q.toFixed(2)} · <b>${usd(pl)}</b>${rest ? `\nҮлдсэн ${rest} оролт нээлттэй.` : ''}\n💼 Данс: <b>$${f2(P.bal)}</b>`);
      continue;
    }
    if (e.k === 'tp1' && e.be) {                                    // TP1 хүрлээ → бүх нээлттэй оролт BE
      T.ev.push({ k: e.k, t: e.t, p: px(e.p) });
      const op = T.legs.filter(x => !x.x); if (T.ru && !op.length) continue;
      msgs.push(`🧪✅🛡 <b>Paper: TP1 хүрлээ — бүх оролт BE</b> · ${head}\nTP1 ${f2(px(e.p))}\n` +
        (op.length ? op.map(L => `   🛡 ${SC.LEGS[L.k]} ${f2(L.p)} → SL <b>${f2(L.sl)}</b> · TP ${T.ru ? `TP2 ${f2(T.tp2)} / ` : ''}${TPN[L.tpK]} ${f2(L.tp)}`).join('\n') + '\nАрилжаа эрсдэлгүй боллоо.' : 'Нээлттэй оролт үлдээгүй.') +
        `\n💼 Данс: <b>$${f2(P.bal)}</b>`);
      continue;
    }
    if (e.k.startsWith('h:')) {                                     // 15м лаа хаагдсан ч 30м, 1ц талд тул барина (мессежийг эхнийх дээр л)
      const first = !T.ev.some(x => x.k.startsWith('h:'));
      T.ev.push({ k: e.k, t: e.t, p: px(e.p) }); T.dl = e.dl;
      if (first) msgs.push(`🧪⏳ <b>Paper: арилжааг үргэлжлүүлэн барина</b> · ${head}\n15м лаа хаагдсан ч 30м, 1ц лаа ${s > 0 ? 'ногоон 🟢' : 'улаан 🔴'}. ${e.dl ? '15м лаа бүр хаагдахад дахин шалгана.' : 'Шилжүүлэгч бүтэн цаг дамнасан тул TP / SL хүртэл барина.'}\nSL ${f2(px(e.stop))} хэвээр.`);
      continue;
    }
    if (e.k === 'tp1' || e.k === 'tp2') { T.ev.push({ k: e.k, t: e.t, p: px(e.p) }); continue }   // түвшинд хүрсэн тэмдэглэл (мөнгө оролтын гаралтаар)
    if (['sl', 'be', 'tp', 'to', 'mx', 'pt', 'ht'].includes(e.k)) {             // арилжаа бүхэлдээ дууслаа
      const D = day(P, e.t);
      T.res = e.k; T.tx = e.t; T.xp = px(e.p); T.rem = 0; T.R = r2(T.pnl / (T.risk$ || 1));
      T.ev.push({ k: e.k, t: e.t, p: T.xp, usd: 0 });
      if (e.k === 'sl') { T.auW = 1; if (cfg.reShadow && !T.re) T.reW = 1 }
      if (isW(T)) D.w++; else if (isL(T)) D.l++; else D.be++;
      P.eq.push([e.t, P.bal]);
      const ttl = { tp: '🏆 Paper: бүх оролт TP-даа хүрлээ!', sl: '⛔ Paper: Stop loss', be: '↩️ Paper: бүх оролт BE-ээр хаагдлаа', to: '⌛ Paper: Хугацаа дууссан тул хаалаа', mx: '✂️ Paper: Арилжаа дууслаа', pt: '✅ Paper: TP2 ашиг авсан, үлдсэн нь BE-ээр хаагдлаа', ht: '⏰ Paper: Том цагийн лаа хаагдсан тул арилжааг дуусгалаа' }[e.k];
      msgs.push(`🧪 <b>${ttl}</b> · ${head}\n${legsTxt(T)}\nҮр дүн: <b>${usd(T.pnl)}</b> (${T.R >= 0 ? '+' : ''}${T.R.toFixed(2)}R)\n💼 Данс: <b>$${f2(P.bal)}</b> (${usd(P.bal - P.start)} нийт)`);
      break;
    }
  }
  sync(r.lg);
  if (!T.res) { T.sl = r2(px(r.stop)); const tl = T.legs.reduce((a, x) => a + x.lot, 0); T.rem = tl ? T.legs.filter(x => !x.x).reduce((a, x) => a + (T.ru ? x.left : x.lot), 0) / tl : 1; if (!T.ru) T.rem = r2(T.rem) }
  return msgs;
}

// Хэсэгчилсэн оролт: setup харагдсанаас хойшхи эхний оролт бөглөгдмөгц арилжааг бүртгэнэ.
function gate(P, cfg, tf, s, tT, opt, skip) {
  if (cfg.weekend && nyClosed(tT)) { skip(); return false }
  const nw = cfg.newsMin > 0 && (opt.news || []).find(x => Math.abs(x.t - tT) <= cfg.newsMin * 6e4);
  if (nw) { skip(`📰 Paper: ${TFL[tf]} OT Setup ${s > 0 ? 'BUY' : 'SELL'} entry алгаслаа — мэдээний шүүлтүүр: <b>${nw.title}</b> (${new Date(nw.t).toLocaleTimeString('mn-MN', { timeZone: UBTZ, hour: '2-digit', minute: '2-digit', hour12: false })} УБ, ±${cfg.newsMin} мин).`); return false }
  const D = day(P, tT);
  if (D.pnl <= -cfg.daily / 100 * D.start) {
    skip(P.limDay === dayOf(tT) ? '' : `🛑 <b>Paper: өдрийн алдагдлын хязгаар</b> (−${cfg.daily}%) хүрсэн тул өнөөдөр шинэ арилжаа нээхгүй.\nӨнөөдөр: ${usd(D.pnl)} · Данс $${f2(P.bal)}`);
    P.limDay = dayOf(tT); return false;
  }
  if (P.open.filter(isOT).length >= cfg.maxOpen) { skip(`⏸ Paper: ${TFL[tf]} OT Setup ${s > 0 ? 'BUY' : 'SELL'} entry алгаслаа — нэг дор ${cfg.maxOpen} арилжаа нээлттэй байна.`); return false }
  return true;
}
// Look-ahead-гүй: setup анх харагдсан лаа (түүнээс өмнөх лаан дээр оролт тооцохгүй). to хүртэл олдоогүй бол to + 1
function firstSeen(C, f, R, AT, to, W = 300) {
  for (let j = R.D.i + 1; j <= to; j++) {
    if (j - W < 0) return j;
    const Q = C.otCore(f.slice(j - W, j), AT[j - 1]);
    if (Q && !Q.inv && !Q.missed && Q.C.i + j - W === R.C.i && Q.D.i + j - W === R.D.i) return j;
  }
  return to + 1;
}
// Setup-ын арилжааны төлөвлөгөө (paper болон MT5-ийн дохио нэг ижил)
const otId = (d, R, tf, s) => `${tf}|${s}|${d[R.C.i].t}|${d[R.D.i].t}`;
function setupOf(C, P, cfg, d, tf, s, f, R, AT, vT) {
  const plan = SC.planOf(C, f, R, AT[d.length - 1]);
  const T = { id: otId(d, R, tf, s), tf, dir: s, sc: 1, lg: cfg.legs, mdl: R.mdl, dT: d[R.D.i].t, vT, ...plan, bal0: P.bal, riskPct: cfg.risk, profit: cfg.profit,
    sl0: r2(s * plan.s0), sl: r2(s * plan.s0), legs: [], lot: 0, risk$: 0, rem: 1, pnl: 0, ev: [] };
  if (P.cfg.entry === 'two') Object.assign(T, { lg: plan.z != null ? ['f3', 'f2'] : ['f3'], ms: C.TFMS[tf], hms: cfg.htfExit.includes(tf) ? HT.htfMs(C, tf) : 0,
    ru: { profit: cfg.profit, loss: Math.min(cfg.loss, P.bal * cfg.risk / 100), part: cfg.part2 / 100, beOff: cfg.twoBe, cost: cfg.cost, plan: 1 } });
  if (cfg.htfHold && tf === '1m' && T.ru && T.hms) T.ru.hold = Math.floor(d[R.C.i].t / 36e5) !== Math.floor(d[R.D.i].t / 36e5) ? 2 : 1;   // 2 = шилжүүлэгч бүтэн цаг дамнасан
  return T;
}
function openScale(C, P, cfg, d, tf, now, opt, AT, manage) {
  const msgs = [], ms = C.TFMS[tf], n = d.length, W = 300, win = Math.max(3 * ms, 40 * 6e4);
  for (const s of [1, -1]) {
    const f = s > 0 ? d : C.negD(d), R = C.otCore(f, AT[n - 1]);
    if (!R || R.inv || R.missed || R.ei == null) continue;
    const id = otId(d, R, tf, s);
    if (P.open.some(x => x.id === id) || P.closed.some(x => x.id === id) || (P.skip || {})[id]) continue;
    const vi = firstSeen(C, f, R, AT, n);
    if (vi > n) continue;
    const T = setupOf(C, P, cfg, d, tf, s, f, R, AT, vi < n ? d[vi].t : d[n - 1].t + ms);   // vi = n: дөнгөж харагдсан, дараагийн 1м-ээс орж болно
    if (canFine(T, d, opt.m1)) T.fine = 1; else if (vi >= n) continue;
    const r = T.ru ? SC.simTwo(T.fine ? SC.fine(f, s > 0 ? opt.m1 : C.negD(opt.m1), ms, T.vT) : f, T, P.cfg) : SC.simScale(f, T, { ...P.cfg, risk: cfg.risk, profit: cfg.profit });
    if (!r || !r.legs.length) continue;                          // оролт хараахан бөглөгдөөгүй
    const tF = r.legs[0].t, tB = barOf(T, tF);                   // tB = оролтын лааны эхлэл (шүүлтүүр түүнээс өмнөх мэдээллээр)
    const skip = why => { (P.skip = P.skip || {})[id] = now; if (why) msgs.push(why) };
    if (now - (tF + ms) >= win) { skip(); continue }              // хуучин setup-ыг нөхөж нээхгүй
    if (cfg.weekend && nyClosed(tF)) { skip(); continue }
    const F = passes(P, opt, otQ(d, R, tf, s, tB)); if (!F) { if (F === null) skip(); continue }
    if (!gate(P, cfg, tf, s, tF, opt, skip)) continue;
    const cx = AU.ctx(C, f, (i => i < 0 ? n : i)(f.findIndex(b => b.t >= tB)), tF, tf), lz = lesson(P, cfg, cx);
    if (lz.skip) { skip(`🧠 Paper: ${TFL[tf]} OT Setup ${s > 0 ? 'BUY' : 'SELL'} entry алгаслаа — өмнөх SL-ийн сургамж:\n${lz.text}`); continue }
    if (lz.half) { T.riskPct = cfg.risk / 2; T.profit = cfg.profit / 2; if (T.ru) { T.ru.loss /= 2; T.ru.profit /= 2 } }
    if (lz.text) msgs.push(`🧠 <b>Өмнөх SL-ийн сургамж</b> · OT Setup ${s > 0 ? 'BUY' : 'SELL'} ${TFL[tf] || tf}${lz.half ? ' — эрсдэлийг хагаслав' : ''}:\n${lz.text}`);
    T.cx = cx; T.t = tF; T.en = r2(s * r.legs[0].p); T.e = r.legs[0].p;
    if (T.ru) { const h = F.col || HT.info(C, d, tf, s, d[R.C.i].t, d[R.D.i].t, tF); T.htf = h && { H: h.H, cross: h.cross, ok: h.ok, L: h.L }; T.dl = r.dl }
    if (F.c) T.flt = { ok: F.c.ok, tot: F.c.tot, len: r2(F.len) };
    P.open.push(T);
    const m = manage(); if (m.length && F.c) m[0] += '\n' + FL.text(F);
    msgs.push(...m);
  }
  return msgs;
}

// Өмнөх арилжаануудын (SL дүн шинжилгээтэй) сургамж шинэ арилжааны нөхцөлд
function lesson(P, cfg, cx) {
  if (cfg.learn === 'off') return {};
  const a = AU.advise(P.closed.filter(isOT), cx);
  if (!a || (a.act === 'ok' && !a.hunt)) return {};               // хэлэх онцгой зүйлгүй бол чимээгүй
  const adapt = cfg.learn === 'adapt';
  const tail = !adapt && a.act !== 'ok' ? `\n<i>(PAPER_LEARN=adapt бол ${a.act === 'skip' ? 'энэ арилжааг алгасах' : 'эрсдэлийг хагаслах'} байсан)</i>` : '';
  return { text: a.lines.join('\n') + tail, skip: adapt && a.act === 'skip', half: adapt && a.act === 'half', act: a.act };
}

// SL авсан арилжаа бүрийн дараа: (1) үнэ TP хүрсэн / эсрэг явсан / хажуу эсэхийг дүгнэх, (2) 1-ийн цэгт буцаж ирэхэд дахин орох
function afterSL(C, P, cfg, d, tf, now, opt) {
  const msgs = [], ms = C.TFMS[tf], win = Math.max(3 * ms, 40 * 6e4), dirNm = s => s > 0 ? 'BUY 🟢▲' : 'SELL 🔴▼';
  for (const T of P.closed.filter(x => x.tf === tf && (x.auW || x.reW || (x.reS && !x.reV)))) {
    const f = T.dir > 0 ? d : C.negD(d), xi = d.findIndex(b => b.t === barOf(T, T.tx)), s = T.dir, px = p => r2(s * p);
    if (xi < 0) { if (T.tx < d[0].t || now - T.tx > 7 * 864e5) { delete T.auW; delete T.reW; if (T.reS && !T.reV) T.reV = { res: 'na' } } continue }  // лаа хүрэлцэхгүй болсон
    const l1 = T.sc ? T.t1 : T.e, L = { en: l1, sl: T.s0, tp1: s * T.tp1, tp: s * T.tp };
    const head = `${dirNm(s)} · ${TFL[tf] || tf} · "${T.mdl || '—'}"${T.re ? ' (дахин оролт)' : ''}`;
    if (T.reW) {
      const q = AU.reFind(f, xi, { l1, sl0: T.s0 }, { bars: P.cfg.reBars || cfg.reBars });
      if (q) {
        delete T.reW; T.reK = q.k;
        const rr = q.k === 'fill' ? (s * T.tp - q.p) / (q.p - q.stop) : 0;
        if (q.k === 'fill' && !(rr >= (cfg.reMinRR || 0))) T.reK = 'rr';
        else if (q.k === 'fill') {
          const tF = f[q.j].t, id = T.id + '|re', skip = why => { if (why) msgs.push(why) };
          const real = cfg.re && (!cfg.reTfs.length || cfg.reTfs.includes(tf));
          if (!real) { T.reK = 'shadow'; T.reS = { t: tF, p: r2(q.p), stop: r2(q.stop), rr: r2(rr) } }
          else if (now - (tF + ms) >= win || P.open.some(x => x.id === id) || P.closed.some(x => x.id === id)) { T.reK = 'late' }
          else if (gate(P, cfg, tf, s, tF, opt, skip)) msgs.push(...openRe(C, P, cfg, d, tf, now, opt, T, q, f));
          else T.reK = 'gate';
        }
      }
    }
    if (T.reS && !T.reV) {                                     // сүүдрийн дахин оролт: орсон бол ямар үр дүн гарах байсан
      const S = T.reS, r = AU.simFixed(f, { t: S.t, e: S.p, s0: S.stop, tpF: s * T.tp, tp1F: s * T.tp1, tp2F: s * T.tp2 }, P.cfg.mode, P.cfg.maxBars);
      const z = r && AU.rOf(r.ev, S.p, S.stop, P.cfg.mode, P.cfg.cost);
      if (z) {
        T.reV = { R: r2(z.R), res: z.res, t: r.ev[r.ev.length - 1].t };
        if (!T.auW) msgs.push(`🔁👻 <b>SL-ийн дараах дахин оролт (зөвхөн тооцоо)</b> · ${head}\n1-ийн цэг ${f2(s * S.p)} дээр орсон бол: SL ${f2(s * S.stop)} · TP3 ${f2(T.tp)} · RR 1:${S.rr.toFixed(2)} → <b>${RES[z.res] || z.res} ${z.R >= 0 ? '+' : ''}${z.R.toFixed(2)}R</b>\n${reLine(P)}<i>Бодитоор орохыг PAPER_REENTRY=on-оор асаана.</i>`);
      }
    }
    if (T.auW) {
      const a = AU.post(f, xi, L);
      if (!a) continue;
      delete T.auW; T.au = a;
      const ti = f.findIndex(b => b.t === barOf(T, T.t)); T.au.pre = ti >= 0 ? r2(AU.pre(f, ti, xi, { ...L, en: T.e })) : null;
      const v = AU.verdict(a, T.cx), ad = T.cx ? AU.advise(P.closed.filter(x => x !== T && isOT(x)), T.cx) : null;
      const cx = T.cx ? `${{ Asia: 'Ази', London: 'Лондон', 'NY AM': 'NY өглөө', 'NY PM': 'NY орой' }[T.cx.ses] || T.cx.ses} сешн · EMA50 ${T.cx.tr > 0 ? 'талдаа ✅' : T.cx.tr < 0 ? 'эсрэг ❌' : 'хавтгай'} · EMA200 ${T.cx.big > 0 ? 'талдаа ✅' : T.cx.big < 0 ? 'эсрэг ❌' : 'хавтгай'}` : '';
      const reTxt = { shadow: `👻 Үнэ 1-ийн цэгт буцаж ирсэн — дахин орсон бол${T.reV && T.reV.R != null ? `: ${RES[T.reV.res] || T.reV.res} ${T.reV.R >= 0 ? '+' : ''}${T.reV.R}R` : ' (үр дүнг хүлээж байна)'}.`, rr: 'Үнэ 1-ийн цэгт буцаж ирсэн ч SL-ийн дараах оргил хэт хол (RR бага) тул дахин орохгүй.', fill: '🔁 1-ийн цэгт буцаж ирэхэд дахин орсон.', cancel: 'Дахин оролт: үнэ 1-ийн цэгт буцаж ирэхээс өмнө эсрэг 1R явсан тул хийгээгүй.', exp: 'Дахин оролт: үнэ хугацаандаа 1-ийн цэгт буцаж ирээгүй.', gate: 'Дахин оролт: шүүлтүүр (мэдээ/өдрийн лимит/нээлттэй тоо) -ээр хийгээгүй.', late: '' }[T.reK] || '';
      msgs.push(`🔬 <b>SL дүн шинжилгээ</b> · ${head}\n<b>${AU.KIND[a.k]}</b>\n` +
        `Entry ${f2(T.en)} · SL ${f2(T.sl0)} · TP1 ${f2(T.tp1)} · TP3 ${f2(T.tp)}\n` +
        v.why.map(x => '• ' + x).join('\n') + '\n' +
        (T.au.pre != null ? `• SL авахаас өмнө TP1 рүү ${Math.round(T.au.pre * 100)}% явсан${T.au.pre < 0.2 ? ' — оролтын дараа шууд эсрэг явсан' : ''}.\n` : '') +
        (cx ? `• Entry үеийн нөхцөл: ${cx}\n` : '') + (reTxt ? `• ${reTxt}\n` : '') +
        `💡 <b>Дүгнэлт:</b> ${v.todo.join(' ')}` + (ad ? `\n🧠 <b>Дараагийн ижил арилжаанд:</b>\n${ad.lines.join('\n')}` : ''));
    }
  }
  return msgs;
}

// SL-ийн дараах дахин оролт: TP = анхны TP1/TP2/TP3, SL = SL-ийн дараах хамгийн нам цэг (sweep)
function openRe(C, P, cfg, d, tf, now, opt, T0, q, f) {
  const s = T0.dir, en = q.p, sl = q.stop, dist = en - sl, tp = s * T0.tp, tp1 = s * T0.tp1, tp2 = s * T0.tp2, tF = f[q.j].t;
  if (!(dist > 0) || !(tp > en)) { T0.reK = 'cancel'; return [] }
  const k = P.cfg.mode === 'part' ? 2 / 3 : 1, D3 = tp - en;
  let lot = Math.round(cfg.profit / (D3 * k * 100) * 100) / 100, capped = false;
  const maxLot = Math.floor(P.bal * cfg.risk / 100 / (dist * 100) * 100) / 100;
  if (lot > maxLot) { lot = maxLot; capped = true }
  const cx = AU.ctx(C, f, q.j, tF, tf), lz = lesson(P, cfg, cx);
  if (lz.half) lot = Math.floor(lot / 2 * 100) / 100;
  lot = Math.max(0.01, lot);
  if (lz.skip) { T0.reK = 'gate'; return [`🧠 Paper: дахин оролтыг алгаслаа — өмнөх SL-ийн сургамж:\n${lz.text}`] }
  const cost = r2(lot * cfg.cost * 100), D = day(P, tF);
  const T = {
    id: T0.id + '|re', re: 1, of: T0.id, tf, dir: s, mdl: T0.mdl, cx, t: tF, dT: T0.dT, e: en, s0: sl, tpF: tp, tp1F: tp1, tp2F: tp2, t1: T0.sc ? T0.t1 : T0.e,
    en: r2(s * en), sl0: r2(s * sl), sl: r2(s * sl), tp: r2(s * tp), tp1: r2(s * tp1), tp2: r2(s * tp2),
    lot, risk$: r2(lot * dist * 100), rem: 1, pnl: -cost, ev: [{ k: 'open', t: tF, p: r2(s * en), usd: -cost }],
  };
  P.bal = r2(P.bal - cost); D.n++; D.pnl = r2(D.pnl - cost);
  P.open.push(T);
  const out = [`🧪🔁 <b>Paper: SL-ийн дараах дахин оролт — OT ${s > 0 ? 'BUY 🟢▲' : 'SELL 🔴▼'}</b> · ${TFL[tf] || tf}\n` +
    `Үнэ SL (${f2(T0.sl0)}) авсны дараа TP чиглэл рүү буцаж 1-ийн цэг (${f2(s * T.t1)}) дээр ирлээ.\n` +
    `• Entry: <b>${f2(T.en)}</b>\n• SL (SL-ийн дараах оргил): ${f2(T.sl0)}\n• TP1 ${f2(T.tp1)} · TP2 ${f2(T.tp2)} · TP3 <b>${f2(T.tp)}</b> (анхны) · RR 1:${(D3 / dist).toFixed(2)}\n` +
    `• Lot <b>${lot.toFixed(2)}</b>${capped ? ` <i>(${cfg.risk}% эрсдэлээр хязгаарласан)</i>` : ''} · эрсдэл $${f2(T.risk$)} (${(T.risk$ / P.bal * 100).toFixed(1)}%)\n` +
    (lz.text ? `🧠 <b>Өмнөх SL-ийн сургамж</b>${lz.half ? ' — эрсдэлийг хагаслав' : ''}:\n${lz.text}\n` : '') + `💼 Данс: <b>$${f2(P.bal)}</b>`];
  out.push(...step(C, P, { ...cfg, tfs: ['__none__'] }, d, tf, now, { ...opt, noPost: 1 }));
  return out;
}

function reLine(P) {
  const R = P.closed.filter(x => x.re), V = P.closed.filter(x => x.reV && x.reV.R != null);
  let o = '';
  if (R.length) { const st = stats(R); o += `🔁 SL-ийн дараах дахин оролт: ${st.N} · win ${(st.wr * 100).toFixed(0)}% · ${usd(st.net)}\n` }
  if (V.length) { const sR = V.reduce((s, x) => s + x.reV.R, 0); o += `👻 Дахин оролт (тооцоо): ${V.length} · win ${Math.round(V.filter(x => x.reV.R > 0.1).length / V.length * 100)}% · ${sR >= 0 ? '+' : ''}${sR.toFixed(2)}R\n` }
  return o;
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
  return `🧪📊 <b>Paper trading — өдрийн тайлан</b>${P.cfg.acc ? ' · ⚡ A+ Setup данс' : ' · ⭐ OT Setup данс'} (${yd})\n` +
    `Нээсэн: ${D.n} · хаасан: ${closedY.length} (✅${closedY.filter(isW).length} ⛔${closedY.filter(isL).length} ↩️${closedY.filter(x => !isW(x) && !isL(x)).length})\n` +
    (D.flt ? `Шүүлтүүрээр алгассан: ${D.flt} (${P.cfg.acc ? 'богино шилжүүлэгч / чиглэл' : 'богино шилжүүлэгч / нөхцөл / чиглэл'})\n` : '') +
    `Өдрийн үр дүн: <b>${usd(D.pnl)}</b> (${(D.pnl / (D.start || P.start) * 100).toFixed(2)}%)\n` +
    (rows ? rows + '\n' : '') +
    `7 хоног: ${wk.N} арилжаа · win ${(wk.wr * 100).toFixed(0)}% · ${usd(wk.net)}\n` +
    `Бүх үе: ${all.N} арилжаа · win ${(all.wr * 100).toFixed(0)}% · PF ${all.pf === Infinity ? '∞' : all.pf.toFixed(2)} · max DD ${(maxDD(P) * 100).toFixed(1)}%\n` +
    tfLines(P, wkFrom) + seLine(P) + pbLine(P) + AU.report(P.closed.filter(isOT)) + reLine(P) +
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

// Үнийн эх үүсвэр солигдоход (жишээ нь PAXG → Twelve Data) хуучин эх үүсвэрийн түвшинтэй нээлттэй арилжааг
// шинэ үнээр дахин тооцвол худал үр дүн гарна → entry үнээр (үлдсэн хэсэг 0 P/L) хааж, тэмдэглэнэ.
const srcKey = s => /mt5/i.test(s || '') ? 'mt5' : /twelve/i.test(s || '') ? 'td' : /oanda/i.test(s || '') ? 'oanda' : /xau\/usdt/i.test(s || '') ? 'xau' : s ? 'paxg' : '';
function switchSource(P, name, now) {
  const msgs = [], was = srcKey(P.src), nw = srcKey(name);
  // MT5 OANDA ↔ Twelve Data ↔ OANDA бол бүгд XAU/USD spot (зөрүү ихэвчлэн < $1) → арилжааг хаахгүй
  const SPOT = ['mt5', 'td', 'oanda'];
  if (was && nw && was !== nw && !(SPOT.includes(was) && SPOT.includes(nw))) for (const T of P.open.splice(0)) {
    T.res = 'to'; T.tx = now; T.xp = T.en; T.rem = 0; T.R = r2((T.pnl || 0) / T.risk$); T.why = 'src';
    T.ev.push({ k: 'to', t: now, p: T.en, usd: 0 });
    const D = day(P, now); if (isW(T)) D.w++; else if (isL(T)) D.l++; else D.be++;
    P.closed.push(T); P.eq.push([now, P.bal]);
    msgs.push(`🧪🔄 <b>Paper: үнийн эх үүсвэр солигдсон</b> (${P.src} → ${name}) тул ${T.dir > 0 ? 'BUY' : 'SELL'} ${TFL[T.tf] || T.tf} арилжааг entry (${f2(T.en)}) дээр хаалаа · үр дүн ${usd(T.pnl || 0)}`);
  }
  if (name) P.src = name;
  return msgs;
}

module.exports = { seqOf, series, firstSeen, setupOf, otId, otQ, day, switchSource, srcKey, byTf, tfLines, cfgFrom, seCfg, load, save, step, stepSe, stepPb, isOT, simulate, dailySummary, stats, maxDD, prune, dayOf, nyClosed };
