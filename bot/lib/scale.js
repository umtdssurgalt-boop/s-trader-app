// S Trader — OT хэсэгчилсэн (3 хувааж) оролт. Paper trading болон харьцуулсан backtest-д ашиглана.
//   f1 · Эргэлт      — шилжүүлэгчийн дараах pullback ≥25% болоод эргэх үед: арилжааны чиглэлийн лаа өмнөх лааны high-ыг
//                      давж хаагдана → тэр лааны close-оор
//   f2 · Entry Zone  — pullback "⭐ OT Entry Zone"-ийн (шилжүүлэгчийн өмнөх pullback-уудын оргилын бүс) голд хүрэхэд (limit)
//   f3 · 1-ийн цэг    — pullback 1-ийн цэгийг шалгахад (limit, хуучин нэг оролтын цэг)
// PAPER_LEGS-ээр аль оролтыг ашиглахыг сонгоно (T.lg), сонгосон оролт бүр нийт ашгийн 1/n-ийг.
// Оролт бүр өөрийн TP-дээ (Zone → TP3, Эргэлт / 1 → TP2) нийт ашгийн 1/n-ийг олохоор lot-оо тооцно, BE-тэй.
// Нийт эрсдэл ≤ данс × risk% (оролт бүр ≤ 1/n). TP1 хүрмэгц бөглөгдөөгүй оролтыг цуцална.
// Оролт бүр өөрийн SL-тэй: эхэндээ Ш0, BE зайд хүрвэл entry-ийн дэргэд. Аль нэг нь TP1 хүрвэл бүх оролт BE.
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

// Оролт бүрийн өөрийн TP (хэрэглэгч 2026-12-21): Zone → TP3, Эргэлт → TP2, 1-ийн цэг → TP2. Оролт бүр TP-даа бүтнээрээ хаагдана.
const LEG_TP = { f1: 'tp2', f2: 'tp', f3: 'tp2' };
// "f1:tp2,f2:tp3,f3:tp2" → { f1: 'tp2', f2: 'tp', f3: 'tp2' }
function legTpOf(v) {
  const o = { ...LEG_TP };
  String(v || '').split(',').forEach(x => {
    const [k, t] = x.split(':').map(y => (y || '').trim().toLowerCase());
    const K = { f1: 'f1', turn: 'f1', f2: 'f2', zone: 'f2', f3: 'f3', one: 'f3', '1': 'f3' }[k], V = { tp1: 'tp1', tp2: 'tp2', tp3: 'tp', tp: 'tp' }[t];
    if (K && V) o[K] = V;
  });
  return o;
}
// BE: "3" = $3 үнийн зай (анхдагч), "50%" = оролтоос TP хүртэлх замын 50%, "off" = BE хийхгүй
function beOf(v) {
  const x = String(v == null ? '' : v).trim().toLowerCase();
  if (/^(off|0|no|false)$/.test(x)) return null;
  const m = x.match(/^([\d.]+)\s*%$/); if (m) return { pct: +m[1] / 100 };
  if (/^[\d.]+$/.test(x) && +x > 0) return { usd: +x };
  return { usd: 3 };                                             // анхдагч: $3 (хэрэглэгч 2026-12-21 сонгосон)
}

// T: {dT, vT (харагдаж эхэлсэн лаа), a, c, dp, t1, s0, z, bal0, lg}; o: {risk, profit, cost, maxBars, legTp, be, beOff, beTp1}
// Оролт бүр өөрийн SL (Ш0) ба TP-тэй (TP нь бөглөгдөх үеийн TP2/TP3 түвшинд тогтоно — pullback цааш гүнзгийрэхэд
// OT-ийн TP3 доошилдог тул тогтоохгүй бол TP entry-ээс доош орж болно; lot ч тэр TP-д тооцогдсон).
// Лаа үнэ оролтоос TP чиглэлд BE зайд ХААГДВАЛ (order flow-ын сүүдэрт цохигдохгүйн тулд
// wick биш close-оор) дараагийн лаанаас тэр оролтын SL → entry + beOff (entry-ийн дэргэд, шимтгэлээ нөхөх хэмжээгээр ашигт талд).
function simScale(f, T, o) {
  const n = f.length, di = f.findIndex(b => b.t === T.dT);
  if (di < 0) return null;
  const vi = Math.max(di + 1, T.vT ? f.findIndex(b => b.t >= T.vT) : di + 1);
  const { a: A, c: Cp, dp: Dp, t1, s0, z } = T, tr = Dp - Cp;
  const LT = o.legTp || LEG_TP, BE = o.be === undefined ? { usd: 3 } : o.be, bOff = o.beOff != null ? o.beOff : (o.cost || 0);
  const beTp1 = o.beTp1 !== false;                               // TP1 хүрвэл бүх оролт BE (анхдагч асаалттай)
  const out = [], legs = [];
  let E = Infinity, tp, tp1, tp2, hit = 0, f0 = null, done = false, dead = false;   // dead = Ш0 эвдэрсэн → шинэ оролт хийхгүй
  const th = () => { tp = Math.min(E, t1) + (t1 - A); tp1 = t1 + (tp - t1) / 3; tp2 = t1 + 2 * (tp - t1) / 3 };
  const lvOf = k => ({ tp1, tp2, tp })[LT[k] || 'tp'];
  const open = () => legs.filter(x => !x.x);
  const avg = () => { const q = legs.reduce((s, x) => s + x.lot, 0); return q ? legs.reduce((s, x) => s + x.lot * x.p, 0) / q : null };
  const stop = () => { const L = open(); return L.length ? Math.min(...L.map(x => x.stop)) : s0 };
  const lv = () => ({ tp, tp1, tp2, stop: stop(), avg: avg(), lg: legs.map(x => ({ k: x.k, tp: x.tp, stop: x.stop, be: x.be, x: x.x || null })) });
  const on = T.lg && T.lg.length ? T.lg : Object.keys(LEGS);    // идэвхтэй оролтууд (PAPER_LEGS)
  const per = o.profit / on.length, capR = (T.bal0 || 10000) * o.risk / 100 / on.length;
  const fill = (k, p, j) => {
    if (!on.includes(k) || legs.some(x => x.k === k)) return;
    const gain = lvOf(k) - p, risk = p - s0;
    if (!(gain > 0) || !(risk > 0) || p >= tp1) return;          // ашиггүй / SL-ээс доор / TP1-ээс дээш бол оролт хийхгүй
    let lot = Math.round(per / (gain * 100) * 100) / 100, cap = false;   // энэ оролт TP-даа нийт ашгийн 1/n-ийг олно
    const mx = Math.floor(capR / (risk * 100) * 100) / 100;
    if (lot > mx) { lot = mx; cap = true }
    lot = Math.max(0.01, lot);
    legs.push({ k, p, lot, t: f[j].t, cap, stop: s0, be: false, j, tp: lvOf(k) });   // TP бөглөгдөх үеийн түвшинд тогтоно
    if (f0 == null) f0 = j;
    out.push({ k, t: f[j].t, p, lot, cap, ...lv() });
  };
  const close = (L, why, p, t) => { L.x = why; out.push({ k: 'x:' + L.k, leg: L.k, why, t, p, e: L.p, lot: L.lot, ...lv() }) };
  const end = (t, p) => {
    const W = legs.map(x => x.x);
    const res = W.includes('to') ? 'to' : W.every(w => w === 'tp') ? 'tp' : !W.includes('tp') && W.includes('sl') ? 'sl' : W.every(w => w === 'be') ? 'be' : 'mx';
    out.push({ k: res, t, p, ...lv() }); done = true;
  };
  E = Infinity; th();
  for (let j = di + 1; j < n; j++) {
    const b = f[j];
    if (f0 != null && j > f0 + o.maxBars) { const q = f[f0 + o.maxBars]; open().forEach(L => close(L, 'to', q.c, q.t)); end(q.t, q.c); break }
    if (!legs.length) {
      if (b.h > Dp) break;                                       // 1-д хүрэхээс өмнө Ш2-ыг эвдсэн → missed
      if (b.c < Cp || b.l < s0) break;                            // setup хүчингүй
    }
    if (!hit && b.l < E) { E = b.l; th() }
    // limit оролтууд (лааны дотор доош явахдаа)
    if (!hit && !dead && j >= vi) {
      const lim = [];
      if (z != null && b.l <= z) lim.push(['f2', Math.min(z, b.o)]);
      if (b.l <= t1) lim.push(['f3', Math.min(t1, b.o)]);
      lim.sort((x, y) => y[1] - x[1]).forEach(([k, p]) => fill(k, p, j));
    }
    if (legs.length) {
      if (b.l <= s0) dead = true;                                 // setup хүчингүй — бөглөгдөөгүй оролт цуцлагдана
      for (const L of open()) {                                   // SL (Ш0 эсвэл BE) — бөглөгдсөн лаан дээр ч шалгана
        if (b.l <= L.stop) close(L, L.be ? 'be' : 'sl', L.stop, b.t);
      }
      if (!hit && b.h >= tp1 && legs.some(x => x.j < j)) {         // бөглөгдөөгүй оролт цуцлагдана
        hit = 1;
        // Аль нэг оролт TP1 хүрмэгц бүх нээлттэй оролтын SL → entry-ийн дэргэд (хэрэглэгч 2026-12-21).
        // Лаа entry+beOff-оос доош хаагдсан бол SL-ийг үнээс дээш тавих боломжгүй (MT5 татгалзана) → тэр оролтыг зах зээлийн үнээр хаана.
        if (beTp1) for (const L of open()) {
          if (L.be) continue;
          if (b.c > L.p + bOff) { L.be = true; L.stop = L.p + bOff; out.push({ k: 'b:' + L.k, leg: L.k, tp1: 1, t: b.t, p: L.stop, ...lv() }) }
          else { L.be = true; close(L, 'be', b.c, b.t) }
        }
        out.push({ k: 'tp1', t: b.t, p: tp1, be: beTp1 ? 1 : 0, ...lv() });
      }
      if (hit === 1 && b.h >= tp2 && legs.some(x => x.j < j)) { hit = 2; out.push({ k: 'tp2', t: b.t, p: tp2, ...lv() }) }
      for (const L of open()) {
        if (L.j === j) continue;                                  // limit бөглөгдсөн лаан дээр TP / BE тооцохгүй
        const T2 = L.tp;
        if (b.h >= T2) { close(L, 'tp', T2, b.t); continue }
        if (BE && !L.be) {                                        // BE: лаа BE зайнаас цааш хаагдвал SL → entry-ийн дэргэд
          const need = BE.usd != null ? BE.usd : BE.pct * (T2 - L.p);
          if (b.c - L.p >= need && L.p + bOff < b.c) { L.be = true; L.stop = L.p + bOff; out.push({ k: 'b:' + L.k, leg: L.k, t: b.t, p: L.stop, ...lv() }) }
        }
      }
      // бүх бөглөгдсөн оролт хаагдсан, цаашид бөглөгдөх оролт үлдээгүй бол арилжаа дууслаа
      const pend = !hit && !dead && on.some(k => !legs.some(x => x.k === k) && (k !== 'f2' || z != null));
      if (!open().length && !pend) { const lx = out[out.length - 1]; end(b.t, lx.p); break }
    }
    // эргэлтийн оролт: лааны хаалтаар
    if (!hit && !dead && j >= vi && j > di + 1 && (Dp - E) / tr >= 0.25 && b.c > b.o && b.c > f[j - 1].h) fill('f1', b.c, j);
  }
  return { ev: out, legs, done, ...lv() };
}

// ---------- Үндсэн 2 оролт (PAPER_ENTRY=two, хэрэглэгч 2026-12-21) ----------
//   f3 · 1-ийн цэг (limit) + f2 · Entry Zone-ийн гол (limit). Zone байхгүй бол 1-ийн цэг ганцаараа бүх ашиг/эрсдэлийг хариуцна.
//   • TP1/TP2/TP3 эхний оролт бөглөгдөх үед тогтоно — 2 оролт нэг ижил түвшинтэй
//   • Lot: оролт бүр TP2 дээр ашгийн part (70%), TP3 дээр үлдсэнийг олохоор; SL-д алдагдал (шимтгэлтэй) нийт ≤ maxLoss
//   • TP1 → бөглөгдөөгүй оролт цуцлагдаж, нээлттэй бүх оролтын SL → entry + beOff ($1). TP2 → хэсэгчлэн хаана. TP3 → үлдсэн
//   • Том цагийн лаа (dl) хаагдахад нээлттэй бүгдийг хаана, хүлээж буй оролтыг цуцална. ru.hold бол holdAt-ийн дүрмээр барьж болно
// T.ru: {profit, loss, part, beOff, cost, hold}, T.ms = хүрээний ms, T.hms = том цагийн ms (0 = хязгааргүй)
const lotFloor = x => Math.floor(x * 100 + 1e-9) / 100;
function twoLot(p, s0, tp2, tp3, n, ru) {
  const per = ru.profit / n, cap = ru.loss / n, a = ru.part, c = ru.cost || 0;
  const want = per * a / ((tp2 - p) * 100) + per * (1 - a) / ((tp3 - p) * 100), q = per * a / ((tp2 - p) * 100) / want;
  const mx = lotFloor(cap / ((p - s0 + c) * 100));
  let lot = Math.max(0.01, r2(want)), capped = false;
  if (lot > mx) { lot = mx; capped = true }
  if (lot < 0.01) return null;                                    // 0.01 lot ч алдагдлын хязгаараас хэтэрнэ → энэ оролтыг хийхгүй
  const cut = lot < 0.02 ? lot : Math.min(r2(lot - 0.01), Math.max(0.01, r2(lot * q)));   // 0.01 lot хуваагдахгүй → TP2 дээр бүтнээрээ
  return { lot, cut, capped };
}
// 5м, 15м арилжааг 1м лаагаар дагах цуваа (хэрэглэгч 2026-12-22: paper нь MT5-аас 15 минут хүртэл хоцрохгүй).
// from-оос хойшхи хаагдсан лаа бүрийг 1м лаануудаар нь солиж, бүрэлдэж буй лааны хаагдсан 1м-үүдийг араас нь нэмнэ (ms = тухайн лааны урт).
// 1м нь дутуу (high/low таарахгүй) бол тэр лааг хэвээр үлдээнэ.
const M1 = 6e4;
function fine(f, m1, ms, from) {
  if (!m1 || !m1.length || !f.length || ms <= M1) return f;
  const a = Math.max(from || 0, Math.ceil(m1[0].t / ms) * ms), end = f[f.length - 1].t + ms, out = [];
  let i = 0;
  for (const b of f) {
    if (b.t < a) { out.push(b); continue }
    while (i < m1.length && m1[i].t < b.t) i++;
    const q = []; let h = -Infinity, l = Infinity;
    for (; i < m1.length && m1[i].t < b.t + ms; i++) { q.push({ ...m1[i], ms: M1 }); h = Math.max(h, m1[i].h); l = Math.min(l, m1[i].l) }
    if (q.length && Math.abs(h - b.h) < 0.011 && Math.abs(l - b.l) < 0.011) out.push(...q); else out.push(b);
  }
  for (; i < m1.length; i++) if (m1[i].t >= end) out.push({ ...m1[i], ms: M1 });
  return out;
}
// Том цагийн лаа (dl) хаагдахад арилжааг үргэлжлүүлэн барих эсэх (хэрэглэгч 2026-12-23, T.ru.hold, 1м):
// яг тэр агшинд 30м, 1ц лаа хоёулаа арилжааны талд байвал барина. 1 = дараагийн 15м лаа хаагдахад дахин шалгана,
// 2 = шилжүүлэгч бүтэн цаг дамнасан тул TP / SL хүртэл барина. Шийдвэрийг T.hq-д хадгалж, дахин тооцоход өөрчлөхгүй.
const HOLD_MS = [18e5, 36e5];
function holdAt(f, j, dl, T) {
  const q = T.hq || (T.hq = {});
  if (q[dl] == null) q[dl] = HOLD_MS.every(ms => {
    const a = Math.floor((dl - 1) / ms) * ms; let i = j; while (i >= 0 && f[i].t >= a) i--;
    return i >= 0 && i < j && f[j].c > f[i + 1].o;                 // f = чиглэлд нормчилсон тул "талд" = өссөн
  }) ? T.ru.hold : 0;
  return q[dl];
}
function simTwo(f, T, o) {
  const n = f.length, di = f.findIndex(b => b.t === T.dT);
  if (di < 0) return null;
  const v0 = T.vT ? f.findIndex(b => b.t >= T.vT) : di + 1, vi = v0 < 0 ? n : Math.max(di + 1, v0);   // vT ирээдүйд = setup дөнгөж харагдсан, оролт хараахан боломжгүй
  const { a: A, c: Cp, dp: Dp, t1, s0, z, ru, ms, hms } = T, on = z != null ? ['f3', 'f2'] : ['f3'];
  const barT = b => b.ms ? Math.floor(b.t / ms) * ms : b.t, len = b => b.ms || ms;   // b.ms = 1м-ээр солигдсон лаа (fine)
  const out = [], legs = [];
  let E = Infinity, tp, tp1, tp2, hit = 0, f0 = null, dl = null, dead = false, done = false, off = false;
  const th = () => { tp = Math.min(E, t1) + (t1 - A); tp1 = t1 + (tp - t1) / 3; tp2 = t1 + 2 * (tp - t1) / 3 };
  const open = () => legs.filter(x => !x.x);
  const avg = () => { const q = legs.reduce((s, x) => s + x.lot, 0); return q ? legs.reduce((s, x) => s + x.lot * x.p, 0) / q : null };
  const stop = () => { const L = open(); return L.length ? Math.min(...L.map(x => x.stop)) : s0 };
  const lv = () => ({ tp, tp1, tp2, dl, stop: stop(), avg: avg(), lg: legs.map(x => ({ k: x.k, tp: tp, stop: x.stop, be: x.be, x: x.x || null })) });
  const fill = (k, p, j) => {
    if (legs.some(x => x.k === k) || !(p < tp1) || !(p > s0)) return;
    if (hms && Math.floor((barT(f[j]) + ms) / hms) > Math.floor(f[j].t / hms)) return;   // том цагийн сүүлийн лаан дээр орохгүй (тэр дороо хаагдана)
    const q = ru.plan ? plan[k] : twoLot(p, s0, tp2, tp, on.length, ru); if (!q) return;
    legs.push({ k, p, t: f[j].t, ...q, left: q.lot, stop: s0, be: false, j });
    if (f0 == null) { f0 = j; if (hms) dl = Math.floor(f[j].t / hms) * hms + hms }
    out.push({ k, t: f[j].t, p, lot: q.lot, cut: q.cut, cap: q.capped, ...lv() });
  };
  const close = (L, why, p, t) => { L.x = why; out.push({ k: 'x:' + L.k, leg: L.k, why, t, p, e: L.p, lot: L.left, ...lv() }); L.left = 0 };
  const end = (t, p) => {
    const W = legs.map(x => x.x), all = w => W.every(x => x === w);
    const res = W.includes('to') ? 'to' : W.includes('ht') ? 'ht' : all('tp') ? 'tp' : all('sl') ? 'sl' : hit >= 2 ? 'pt' : all('be') ? 'be' : 'mx';
    out.push({ k: res, t, p, ...lv() }); done = true;
  };
  // ru.plan (шинэ арилжаа): lot нь limit тавигдсан үеийнх (MT5-д илгээсэнтэй ижил), бөглөгдсөн үнэ, тэр лааны үзүүрээс хамаарахгүй
  let plan = {};
  const plans = () => { for (const [k, p] of [['f3', t1], ['f2', z]]) plan[k] = p != null && p < tp1 && p > s0 ? twoLot(p, s0, tp2, tp, on.length, ru) : null };
  const flat = (why, p, t) => { open().forEach(L => close(L, why, p, t)); end(t, p) };
  // dl хаагдахад барих бол dl-ийг дараагийн лаа руу шилжүүлнэ (null = хязгааргүй). j = dl-ээс өмнөх сүүлийн лаа
  const roll = (j, t) => {
    const h = ru.hold ? holdAt(f, j, dl, T) : 0; if (!h) return false;
    const k = 'h:' + dl; dl = h === 2 ? null : dl + hms;
    out.push({ k, t, p: f[j].c, ...lv() }); return true;
  };
  th();
  for (let j = di + 1; j < n; j++) {
    const b = f[j];
    while (dl != null && b.t >= dl && roll(j - 1, b.t));
    if (dl != null && b.t >= dl) { flat('ht', b.o, b.t); break }    // том цагийн сүүлийн лаа дутуу (завсар) → дараагийн нээлтээр
    if (f0 != null && (b.ms ? b.t > barT(f[f0]) + o.maxBars * ms + ms - 1 : j > f0 + o.maxBars)) { flat('to', b.o, b.t); break }
    if (!legs.length && (b.h > Dp || b.c < Cp || b.l < s0)) { off = true; break }   // missed / setup хүчингүй
    if (ru.plan && !legs.length) plans();
    if (!legs.length && b.l < E) { E = b.l; th() }                    // түвшин эхний оролт хүртэл л шинэчлэгдэнэ
    if (!hit && !dead && j >= vi) {
      const lim = [];
      if (z != null && b.l <= z) lim.push(['f2', Math.min(z, b.o)]);
      if (b.l <= t1) lim.push(['f3', Math.min(t1, b.o)]);
      lim.sort((x, y) => y[1] - x[1]).forEach(([k, p]) => fill(k, p, j));
    }
    if (!legs.length) continue;
    if (b.l <= s0) dead = true;
    for (const L of open()) if (b.l <= L.stop) close(L, L.be ? 'be' : 'sl', L.stop, b.t);
    const act = legs.every(x => x.j < j);                             // оролт бөглөгдсөн лаан дээр TP тооцохгүй (дараалал тодорхойгүй)
    if (act && open().length) {
      const h0 = hit; if (!hit && b.h >= tp1) hit = 1;
      if (hit === 1 && b.h >= tp2) {
        hit = 2; out.push({ k: 'tp2', t: b.t, p: tp2, ...lv() });
        for (const L of open()) {
          if (L.cut >= L.left) { close(L, 'tp', tp2, b.t); continue }
          L.left = r2(L.left - L.cut); out.push({ k: 'p:' + L.k, leg: L.k, t: b.t, p: tp2, e: L.p, lot: L.cut, ...lv() });
        }
      }
      if (hit === 2 && b.h >= tp) for (const L of open()) close(L, 'tp', tp, b.t);
      // TP1 хүрсэн → SL entry + $1. Үнэ тэр түвшнээс дээш хаагдаагүй бол entry + шимтгэл, тэр ч болохгүй бол зах зээлийн үнээр хаана.
      if (hit) for (const L of open()) {
        if (L.be) continue;
        const s1 = [ru.beOff, ru.cost || 0].map(x => L.p + x).find(x => b.c > x);
        L.be = true;
        if (s1 == null) close(L, 'be', b.c, b.t);
        else { L.stop = s1; out.push({ k: 'b:' + L.k, leg: L.k, tp1: 1, t: b.t, p: s1, ...lv() }) }
      }
      if (hit && !h0) out.push({ k: 'tp1', t: b.t, p: tp1, be: 1, ...lv() });
    }
    if (!open().length && (hit || dead)) { end(b.t, out.filter(e => e.k.startsWith('x:')).pop().p); break }
    if (dl != null && b.t + len(b) >= dl && !roll(j, b.t)) { flat('ht', b.c, b.t); break }
  }
  return { ev: out, legs, done, off, hit, dead, ...lv() };
}

module.exports = { LEGS, LEG_TP, legTpOf, beOf, planOf, simScale, simTwo, fine, twoLot };
