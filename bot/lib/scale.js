// S Trader — OT хэсэгчилсэн (3 хувааж) оролт. Paper trading болон харьцуулсан backtest-д ашиглана.
//   f1 · Эргэлт      — шилжүүлэгчийн дараах pullback ≥25% болоод эргэх үед: арилжааны чиглэлийн лаа өмнөх лааны high-ыг
//                      давж хаагдана → тэр лааны close-оор
//   f2 · Entry Zone  — pullback "⭐ OT Entry Zone"-ийн (шилжүүлэгчийн өмнөх pullback-уудын оргилын бүс) голд хүрэхэд (limit)
//   f3 · 1-ийн цэг    — pullback 1-ийн цэгийг шалгахад (limit, хуучин нэг оролтын цэг)
// PAPER_LEGS-ээр аль оролтыг ашиглахыг сонгоно (T.lg), сонгосон оролт бүр нийт ашгийн 1/n-ийг.
// Оролт бүр нийт ашгийн ⅓-ийг (жишээ нь $150 → $50) TP1/TP2/TP3 дундаж хүртэл олохоор lot-оо тооцно.
// Нийт эрсдэл ≤ данс × risk% (оролт бүр ≤ ⅓). TP1 хүрмэгц бөглөгдөөгүй оролтыг цуцална.
// Бүх үнэ "BUY" хэлбэрээр (SELL бол negD хийсэн лаа).
'use strict';

const LEGS = { f1: 'Эргэлт', f2: 'Entry Zone', f3: '1-ийн цэг' };
const r2 = x => Math.round(x * 100) / 100;

// Setup-ын параметрүүд (otCore R + otQual zone)
function planOf(C, f, R, atr) {
  let z = null;
  try { const q = C.otQual(f, R, atr, f.length); if (q && q.zone) z = (Math.min(q.zone.lo, q.zone.hi) + Math.max(q.zone.lo, q.zone.hi)) / 2 } catch (e) { }
  const tr = R.D.p - R.C.p;
  if (z != null) z = Math.min(z, R.D.p - 0.25 * tr);           // zone нь хамгийн багадаа 25% pullback
  if (z != null && z <= R.sl) z = null;
  return { a: R.A.p, c: R.C.p, dp: R.D.p, t1: R.T1, s0: R.sl, z };
}

// T: {dT, vT (харагдаж эхэлсэн лаа), a, c, dp, t1, s0, z, bal0}; o: {risk, profit, cost, mode, maxBars}
function simScale(f, T, o) {
  const n = f.length, di = f.findIndex(b => b.t === T.dT);
  if (di < 0) return null;
  const vi = Math.max(di + 1, T.vT ? f.findIndex(b => b.t >= T.vT) : di + 1);
  const { a: A, c: Cp, dp: Dp, t1, s0, z } = T, tr = Dp - Cp, mode = o.mode || 'part';
  const out = [], legs = [];
  let E = Infinity, tp, tp1, tp2, hit = 0, stop = s0, f0 = null, done = false;
  const th = () => { tp = Math.min(E, t1) + (t1 - A); tp1 = t1 + (tp - t1) / 3; tp2 = t1 + 2 * (tp - t1) / 3 };
  const avg = () => { const q = legs.reduce((s, x) => s + x.lot, 0); return q ? legs.reduce((s, x) => s + x.lot * x.p, 0) / q : null };
  const lv = () => ({ tp, tp1, tp2, stop, avg: avg() });
  const on = T.lg && T.lg.length ? T.lg : Object.keys(LEGS);    // идэвхтэй оролтууд (PAPER_LEGS)
  const per = o.profit / on.length, capR = (T.bal0 || 10000) * o.risk / 100 / on.length;
  const fill = (k, p, j) => {
    if (!on.includes(k) || legs.some(x => x.k === k)) return;
    const aTP = mode === 'part' ? (tp1 + tp2 + tp) / 3 : tp, gain = aTP - p, risk = p - s0;
    if (!(gain > 0) || !(risk > 0) || p >= tp1) return;          // ашиггүй / SL-ээс доор / TP1-ээс дээш бол оролт хийхгүй
    let lot = Math.round(per / (gain * 100) * 100) / 100, cap = false;
    const mx = Math.floor(capR / (risk * 100) * 100) / 100;
    if (lot > mx) { lot = mx; cap = true }
    lot = Math.max(0.01, lot);
    legs.push({ k, p, lot, t: f[j].t, cap });
    if (f0 == null) f0 = j;
    out.push({ k, t: f[j].t, p, lot, cap, ...lv() });
  };
  E = Infinity; th();
  for (let j = di + 1; j < n; j++) {
    const b = f[j];
    if (f0 != null && j > f0 + o.maxBars) { out.push({ k: 'to', t: f[f0 + o.maxBars].t, p: f[f0 + o.maxBars].c, ...lv() }); done = true; break }
    if (!legs.length) {
      if (b.h > Dp) break;                                       // 1-д хүрэхээс өмнө Ш2-ыг эвдсэн → missed
      if (b.c < Cp || b.l < s0) break;                            // setup хүчингүй
    }
    if (!hit && b.l < E) { E = b.l; th() }
    const before = legs.length;
    // limit оролтууд (лааны дотор доош явахдаа)
    if (!hit && j >= vi) {
      const lim = [];
      if (z != null && b.l <= z) lim.push(['f2', Math.min(z, b.o)]);
      if (b.l <= t1) lim.push(['f3', Math.min(t1, b.o)]);
      lim.sort((x, y) => y[1] - x[1]).forEach(([k, p]) => fill(k, p, j));
    }
    if (legs.length) {
      if (b.l <= stop) { out.push({ k: hit && stop > avg() + 1e-9 ? 'tr' : hit ? 'be' : 'sl', t: b.t, p: stop, ...lv() }); done = true; break }
      if (legs.length === before) {                               // limit бөглөгдсөн лаан дээр TP тооцохгүй
        if (!hit && b.h >= tp1) { hit = 1; if (mode !== 'full') stop = avg(); out.push({ k: 'tp1', t: b.t, p: tp1, ...lv() }) }
        if (hit === 1 && b.h >= tp2) { hit = 2; if (mode !== 'full') stop = tp1; out.push({ k: 'tp2', t: b.t, p: tp2, ...lv() }) }
        if (b.h >= tp) { out.push({ k: 'tp', t: b.t, p: tp, ...lv() }); done = true; break }
      }
    }
    // эргэлтийн оролт: лааны хаалтаар
    if (!hit && j >= vi && j > di + 1 && (Dp - E) / tr >= 0.25 && b.c > b.o && b.c > f[j - 1].h) fill('f1', b.c, j);
  }
  return { ev: out, legs, done, ...lv() };
}

module.exports = { LEGS, planOf, simScale };
