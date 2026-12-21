// S Trader — SL дүн шинжилгээ (autopsy) ба сургамж.
// SL авсан арилжаа бүрийн ДАРАА үнэ хаашаа явсныг лаа лаагаар ажиглана:
//   • hunt  — SL авсны дараа үнэ буцаж анхны TP1 (цаашлаад TP3) хүрсэн → чиглэл зөв байсан, SL хэт ойр / оролт эрт.
//   • rev   — SL-ээс цааш эсрэг чиглэлд 1R+ үргэлжилсэн (TP1-д хүрэлгүй) → чиглэл буруу байсан.
//   • chop  — ажиглах хугацаанд аль нь ч болоогүй → хажуу зах, чиглэлгүй.
// Entry үеийн нөхцөл (хүрээ, сешн, EMA50/EMA200 чиг хандлага, чиглэл) -ийг хадгалж, дараагийн арилжаа нээгдэхэд
// ижил нөхцөлтэй өмнөх арилжаануудын үр дүнгээс сургамж (advise) гаргана.
// Бүх үнэ чиглэлд нормчилсон ("BUY" хэлбэр, SELL бол negD) лаан дээр тооцогдоно.
'use strict';

const REV_R = 1;            // SL-ээс цааш ийм R явбал "эсрэг чиглэл" гэж үзнэ
const HOLD = 120;           // SL-ийн дараа ажиглах лааны тоо
const KIND = { hunt: '🎯 Stop hunt — SL-ийн дараа TP хүрсэн', rev: '🔁 Эсрэг чиглэл — үнэ SL-ээс цааш үргэлжилсэн', chop: '〰️ Хажуу зах — тодорхой чиглэлгүй' };
const SES = { Asia: 'Ази', London: 'Лондон', 'NY AM': 'NY өглөө', 'NY PM': 'NY орой', 'Бусад': 'бусад' };
const TFL = { '1m': '1м', '5m': '5м', '15m': '15м', '30m': '30м', '1h': '1ц', '4h': '4ц' };
const pct = x => Math.round(x * 100) + '%';
const sg = x => x > 0 ? 1 : x < 0 ? -1 : 0;

// Entry үеийн нөхцөл. f = нормчилсон лаа, ti = trigger лааны индекс (зөвхөн түүнээс ӨМНӨХ хаагдсан лаа ашиглана).
// ema = {e50, e200} урьдчилан тооцсон бол дамжуулна (backtest-д хурдан).
function ctx(C, f, ti, t, tf, ema) {
  const i = ti - 1;
  if (i < 1) return { tf, ses: C.btSes(t), tr: 0, big: 0 };
  const cl = ema ? null : f.slice(0, ti).map(b => b.c);
  const e50 = ema ? ema.e50 : C.ema(cl, 50), e200 = ema ? ema.e200 : C.ema(cl, 200);
  const sl = (e, k) => e[i] != null && e[i - k] != null ? sg(e[i] - e[i - k]) : 0;
  return { tf, ses: C.btSes(t), tr: sl(e50, 10), big: sl(e200, 20) };
}

// SL-ийн өмнөх хөдөлгөөн: TP1 рүү хэр ойртсон бэ (0 = шууд унасан, 1 = TP1-д бараг хүрсэн)
function pre(f, ti, xi, L) {
  let h = L.en; for (let j = ti + 1; j <= xi && j < f.length; j++) h = Math.max(h, f[j].h);
  return Math.max(0, Math.min(1, (h - L.en) / Math.max(1e-9, L.tp1 - L.en)));
}

// SL-ийн дараах хөдөлгөөн. L = {en, sl, tp1, tp} (нормчилсон, sl = анхны Ш0).
// Үр дүн шийдэгдээгүй ба лаа хүрэлцэхгүй бол null (дараагийн удаа дахин шалгана).
function post(f, xi, L, H = HOLD) {
  const risk = L.en - L.sl, rv = L.sl - REV_R * risk;
  if (!(risk > 0) || xi == null || xi < 0) return null;
  let k = null, at = null, back = null, t3 = null, ad = 0, fv = 0, end = null;
  for (let j = xi + 1; j < f.length && j <= xi + H; j++) {
    const b = f[j]; end = j;
    if (k === 'hunt') {                                   // TP1-ийн дараа TP3 хүрэх эсэх, эсвэл буцаж унах
      fv = Math.max(fv, (b.h - L.en) / risk);
      if (b.l <= rv) break;
      if (b.h >= L.tp) { t3 = j - xi; break }
      continue;
    }
    if (b.l <= rv) { k = 'rev'; at = j - xi; ad = Math.max(ad, (L.sl - b.l) / risk); break }
    ad = Math.max(ad, (L.sl - b.l) / risk);
    fv = Math.max(fv, (b.h - L.en) / risk);
    if (back == null && b.h >= L.en) back = j - xi;
    if (b.h >= L.tp1) { k = 'hunt'; at = j - xi; if (b.h >= L.tp) { t3 = at; break } }
  }
  if (!k) { if (end == null || end - xi < H) return null; k = 'chop' }
  if (k === 'hunt' && t3 == null && (end == null || end - xi < H) && !(f[end] && f[end].l <= rv)) return null; // TP3 хүлээж байна
  return { k, at, back, t3, ad: Math.round(ad * 100) / 100, fv: Math.round(fv * 100) / 100 };
}

// Нэг SL арилжааны дүгнэлт (Telegram-д)
function verdict(a, cx) {
  const why = [], todo = [];
  if (a.k === 'hunt') {
    why.push(`SL авсны дараа ${a.at} лаанд үнэ буцаж анхны TP1 хүрсэн${a.t3 != null ? `, TP3 хүртэл (${a.t3} лаа) явсан` : ''}.`);
    why.push(`Чиглэл зөв байсан — SL-ээс цааш ердөө ${a.ad.toFixed(2)}R доош орж байгаад эргэсэн.`);
    todo.push(`SL-ийг Ш0-оос ~${Math.max(0.1, Math.ceil(a.ad * 10) / 10).toFixed(1)}R доош тавих эсвэл 1-ийн цэг дээр эргэлтийн (баталгаажсан) лаа хүлээж орох.`);
  } else if (a.k === 'rev') {
    why.push(`SL авсны дараа үнэ эсрэг чиглэлд ${REV_R}R+ үргэлжилсэн (${a.at} лаа), TP1-д хүрээгүй — чиглэл буруу байсан.`);
    if (cx) {
      if (cx.tr < 0) why.push('Entry үед EMA50 эсрэг чиглэлтэй байсан (урсгалын эсрэг арилжаа).');
      if (cx.big < 0) why.push('Том чиг хандлага (EMA200) ч эсрэг байсан.');
      if (cx.tr > 0 && cx.big > 0) why.push('Чиг хандлага талдаа байсан ч эргэлт болсон — дээд хүрээний бүтцийг шалгах.');
    }
    todo.push(cx && (cx.tr < 0 || cx.big < 0) ? 'Чиг хандлагын эсрэг OT setup-ыг алгасах эсвэл эрсдэлийг хагаслах.' : 'Дээд хүрээ (1ц/4ц) -ний чиглэлийг давхар шалгаж орох.');
  } else {
    why.push(`SL-ийн дараа ${HOLD} лааны турш TP1 ч, ${REV_R}R эсрэг хөдөлгөөн ч болоогүй — зах хажуу тийш, хүч сул байсан.`);
    todo.push('Хажуу (range) зах дээр OT entry-ийн оронд хүлээх — сешн нээгдэх үед л арилжих.');
  }
  return { why, todo };
}

// ===== Сургамж: өмнөх арилжаанаас дараагийн арилжаанд =====
// T[] = хаагдсан арилжаа (x.cx = нөхцөл, x.R, x.res, x.au = autopsy). cx = шинэ арилжааны нөхцөл.
const DIMS = [
  ['tf', 'ses', 'tr'], ['tf', 'tr'], ['tf', 'ses'], ['ses', 'tr'], ['tf', 'big'], ['tr'], ['tf'], ['ses'],
];
const dimTxt = (d, cx) => d.map(k => k === 'tf' ? (TFL[cx.tf] || cx.tf) : k === 'ses' ? SES[cx.ses] || cx.ses
  : k === 'tr' ? (cx.tr > 0 ? 'EMA50 талдаа' : cx.tr < 0 ? 'EMA50 эсрэг' : 'EMA50 хавтгай') : k === 'big' ? (cx.big > 0 ? 'EMA200 талдаа' : cx.big < 0 ? 'EMA200 эсрэг' : 'EMA200 хавтгай') : k).join(' · ');
function group(T) {
  const N = T.length, sl = T.filter(x => x.au), R = T.reduce((s, x) => s + (x.R || 0), 0);
  const c = k => sl.filter(x => x.au.k === k).length;
  return { N, w: T.filter(x => x.R > 0.1).length, sl: sl.length, hunt: c('hunt'), rev: c('rev'), chop: c('chop'), R, avgR: N ? R / N : 0,
    ad: sl.filter(x => x.au.k === 'hunt').map(x => x.au.ad).sort((a, b) => a - b) };
}
// o.min = хамгийн бага жишээ, o.lim = сүүлийн хэдэн арилжаа
function advise(T, cx, o = {}) {
  const min = o.min || 6, lim = o.lim || 300;
  const H = T.filter(x => x.cx && x.R != null).slice(-lim);
  if (!cx || !H.length) return null;
  for (const d of DIMS) {
    const g = group(H.filter(x => d.every(k => x.cx[k] === cx[k])));
    if (g.N < min) continue;
    const revS = g.sl ? g.rev / g.sl : 0, huntS = g.sl ? g.hunt / g.sl : 0;
    let act = 'ok';
    if (g.avgR <= -0.25 && revS >= 0.6) act = 'skip';
    else if (g.avgR < 0 && revS >= 0.5) act = 'half';
    const lines = [`Ижил нөхцөл (${dimTxt(d, cx)}): ${g.N} арилжаа · win ${pct(g.w / g.N)} · ${g.avgR >= 0 ? '+' : ''}${g.avgR.toFixed(2)}R/арилжаа`];
    if (g.sl) lines.push(`Тэдний ${g.sl} SL: 🔁 эсрэг ${g.rev} · 🎯 hunt ${g.hunt} · 〰️ хажуу ${g.chop}`);
    const hunt = huntS >= 0.5 && g.hunt >= 2;
    if (hunt) { const m = g.ad[Math.floor(g.ad.length * 0.7)] || 0; lines.push(`→ SL-ийн ${pct(huntS)} нь stop hunt — SL-ийг ~${Math.max(0.1, Math.ceil(m * 10) / 10).toFixed(1)}R доош тавьвал ихэнх нь TP авах байсан.`) }
    if (act === 'skip') lines.push(`→ SL-ийн ${pct(revS)} нь эсрэг чиглэл, дундаж алдагдалтай — энэ нөхцөлд арилжаа алгасах нь зүйтэй.`);
    else if (act === 'half') lines.push(`→ SL-ийн ${pct(revS)} нь эсрэг чиглэл — эрсдэлийг хагаслах.`);
    else if (g.avgR > 0.1) lines.push('→ Энэ нөхцөлд арилжаа өмнө нь ашигтай байсан ✅');
    return { act, hunt, dims: d, g, lines };
  }
  return null;
}

// Хаагдсан арилжаануудын SL дүн шинжилгээний ерөнхий тайлан (өдрийн тайланд)
function report(T) {
  const sl = T.filter(x => x.au);
  if (!sl.length) return '';
  const g = group(T);
  const by = {};
  sl.forEach(x => { const k = x.cx ? `${TFL[x.cx.tf] || x.cx.tf} ${SES[x.cx.ses] || x.cx.ses} ${x.cx.tr > 0 ? '↗' : x.cx.tr < 0 ? '↘' : '→'}` : '—'; (by[k] = by[k] || []).push(x) });
  const worst = Object.entries(by).filter(([, a]) => a.length >= 2).sort((a, b) => b[1].filter(x => x.au.k === 'rev').length - a[1].filter(x => x.au.k === 'rev').length).slice(0, 3);
  return `<b>🔬 SL дүн шинжилгээ</b> (${g.sl} SL): 🎯 hunt ${g.hunt} (${pct(g.hunt / g.sl)}) · 🔁 эсрэг ${g.rev} (${pct(g.rev / g.sl)}) · 〰️ хажуу ${g.chop}\n` +
    (worst.length ? 'Хамгийн их эсрэг явсан нөхцөл: ' + worst.map(([k, a]) => `${k} (${a.filter(x => x.au.k === 'rev').length}/${a.length})`).join(', ') + '\n' : '');
}

// ===== SL-ийн дараах дахин оролт (re-entry) =====
// SL авсны дараа үнэ TP чиглэл рүү буцаж 1-ийн цэгт (L.l1) ирэхэд дахин орно. SL = SL-ийн дараах хамгийн нам цэг (sweep) − buf×анхны эрсдэл.
// Үнэ эхлээд SL-ээс цааш REV_R R явбал (эсрэг чиглэл) цуцлагдана. bars лааны дотор ирэхгүй бол хугацаа дуусна.
// Буцаана: null (лаа хүрэлцэхгүй, хүлээнэ) | {k:'cancel'|'exp', j} | {k:'fill', j, p, stop}
function reFind(f, xi, L, o = {}) {
  const bars = o.bars || 60, buf = o.buf != null ? o.buf : 0.1, r0 = L.l1 - L.sl0, rv = L.sl0 - (o.rv || REV_R) * r0;
  if (!(r0 > 0) || xi == null || xi < 0) return { k: 'cancel', j: xi };
  let m = f[xi].l;
  for (let j = xi + 1; j < f.length && j <= xi + bars; j++) {
    const b = f[j];
    m = Math.min(m, b.l);
    if (m <= rv) return { k: 'cancel', j };
    // o.close: лаа 1-ийн цэгээс дээш ХААГДАХАД (баталгаажсан) close-оор; эс бөгөөс 1-ийн цэгт хүрмэгц
    const ok = o.close ? b.c >= L.l1 : b.h >= L.l1;
    if (ok) {
      if (b.o >= L.l1 + r0) return { k: 'cancel', j };          // gap-аар хэт дээш нээгдсэн
      const p = o.close ? b.c : Math.max(L.l1, b.o), stop = m - buf * r0;
      return p > stop ? { k: 'fill', j, p, stop } : { k: 'cancel', j };
    }
  }
  return f.length - 1 - xi >= bars ? { k: 'exp', j: xi + bars } : null;
}
// Тогтмол TP түвшинтэй арилжаа (дахин оролт). T = {t (оролтын лаа), e, s0, tpF, tp1F, tp2F} нормчилсон.
function simFixed(f, T, mode, maxBars) {
  const ti = f.findIndex(b => b.t === T.t);
  if (ti < 0) return null;
  const en = T.e, tp = T.tpF, tp1 = T.tp1F, tp2 = T.tp2F, out = [];
  let hit = 0, stop = T.s0;
  const lv = () => ({ tp, tp1, tp2, stop });
  for (let j = ti + 1; j < f.length && j <= ti + maxBars; j++) {
    const b = f[j];
    if (b.l <= stop) { out.push({ k: hit && stop > en ? 'tr' : hit && stop >= en ? 'be' : 'sl', t: b.t, p: stop, ...lv() }); return { ev: out, ...lv() } }
    if (!hit && b.h >= tp1) { hit = 1; if (mode !== 'full') stop = en; out.push({ k: 'tp1', t: b.t, p: tp1, ...lv() }) }
    if (hit === 1 && b.h >= tp2) { hit = 2; if (mode !== 'full') stop = tp1; out.push({ k: 'tp2', t: b.t, p: tp2, ...lv() }) }
    if (b.h >= tp) { out.push({ k: 'tp', t: b.t, p: tp, ...lv() }); return { ev: out, ...lv() } }
  }
  if (f.length - 1 - ti >= maxBars) { const j = ti + maxBars; out.push({ k: 'to', t: f[j].t, p: f[j].c, ...lv() }) }
  return { ev: out, ...lv() };
}
// Үр дүнг R-ээр (⅓·⅓·⅓ part горим, cost = $ үнэ)
function rOf(ev, en, s0, mode, cost) {
  const risk = en - s0; let rem = 1, pnl = 0, res = null;
  for (const e of ev) {
    if ((e.k === 'tp1' || e.k === 'tp2') && mode === 'part') { pnl += (e.p - en) / 3; rem -= 1 / 3 }
    if (['sl', 'be', 'tr', 'tp', 'to'].includes(e.k)) { pnl += rem * (e.p - en); rem = 0; res = e.k }
  }
  return res ? { R: (pnl - (cost || 0)) / risk, res } : null;
}

module.exports = { REV_R, HOLD, KIND, ctx, pre, post, verdict, advise, group, report, dimTxt, reFind, simFixed, rOf };
