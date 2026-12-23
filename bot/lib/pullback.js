// ↩ Pullback Setup (хэрэглэгч 2026-12-23) — 3 дахь entry, 1м ба 5м. Шилжүүлэгч дуусаж pullback эхлэхэд шилжүүлэгчийн ЭСРЭГ орно:
//   • Entry: шилжүүлэгчийн үзүүрийн (Ш2) дараа эсрэг өнгийн лаа өмнөх лааны low/high-ийн цаана анх хаагдахад, хаалтаар
//   • SL: Ш2-ын дэргэд · TP1 = 1-ийн цэг (lot-ын 70%) · TP2 = Entry Zone-ийн гол (15%) · TP3 = pullback дуустал (15%)
//   • Pullback дууссан = 1-ийн цэг хүрсний дараа лаа шилжүүлэгчийн чиглэлд, өмнөх лааны үзүүрийн цаана хаагдах, эсвэл үнэ Ш0-д хүрэх
//   • 1-ийн цэг хүрэхэд үлдсэн lot-ын SL → entry ± beOff ($1)
//   • Lot: TP3-ыг хамгийн хол мэдэгдэж буй түвшингээр (1 эсвэл Zone) тооцоход нийт ашиг profit ($100), SL алдагдал шимтгэлтэй ≤ loss
// Telegram, paper, MT5 гурвуулаа эндээс уншина. Бүх тооцоог шилжүүлэгч "өсөх" байхаар нормчилсон лаан дээр хийнэ (арилжаа = доош).
'use strict';
const W = 300, PART = [0.7, 0.15];
const r2 = x => Math.round(x * 100) / 100;
const brk = (f, j) => f[j].c < f[j].o && f[j].c < f[j - 1].l;      // pullback эхэлсэн лаа
const turn = (f, j) => f[j].c > f[j].o && f[j].c > f[j - 1].h;     // pullback дууссан лаа

// Lot ба түүний 3 хэсэг [TP1, TP2, TP3]. Zone байхгүй бол түүний 15% нь TP1-д нэмэгдэнэ. null = 0.01 lot ч эрсдэлээс хэтэрнэ
function lots(d1, dz, risk, o) {
  const [a, b] = PART, c = 1 - a - b, far = Math.max(d1, dz || 0);
  const want = o.profit / ((a * d1 + b * (dz || d1) + c * far) * 100), cap = Math.floor(o.loss / ((risk + o.cost) * 100) * 100 + 1e-9) / 100;
  const lot = Math.min(Math.max(0.01, r2(want)), cap); if (!(lot >= 0.01)) return null;
  const q2 = dz ? r2(lot * b) : 0, q1 = Math.min(r2(lot - q2), r2(lot * (dz ? a : a + b)));
  return { lot, q: [q1, q2, r2(lot - q1 - q2)], capped: lot < r2(want) };
}

// since-ээс хойш хаагдсан лаа бүрийг тухайн үед харагдаж байсан лаагаар л шинжилнэ. o: { shift, rr, minSl, profit, loss, cost, seq(tf, чиглэл, Ш0-ийн цаг) }
// seq = энэ шилжүүлэгч дээр A+ Setup нээгдсэн (нэг бүтцийн 3 оролт): RR-ийг 1-ийн цэг эсвэл Entry Zone-ийн аль холоор шалгана
function scan(C, d, tf, o, since) {
  const out = [], neg = C.negD(d);
  for (let j = Math.max(W - 1, d.findIndex(b => b.t >= since)); j < d.length; j++) {
    if (d[j].t < since) break;
    for (const s of [1, -1]) {
      const g = s > 0 ? d : neg; if (!brk(g, j)) continue;
      const at = j - W + 1, f = g.slice(at, j + 1), n = W - 1, atr = C.atrAdx(d.slice(at, j + 1)).atr[n];
      const S = C.shCore0(f, atr, 1.0) || C.shCore0(f, atr, 0.65);
      if (!S || S.s2i == null || S.tr < o.shift * S.main) continue;
      let first = true; for (let i = Math.max(S.hi.i, S.s2i); i < n; i++) if (brk(f, i)) { first = false; break }
      if (!first) continue;                                        // энэ үзүүрээс pullback аль хэдийн эхэлсэн
      const e = f[n].c, sl = S.hi.p + Math.max(0.1 * atr, 0.3), risk = sl - e, d1 = e - S.T1;
      if (!(d1 > 0) || risk < o.minSl) continue;
      const seq = !!(o.seq && o.seq(tf, s, f[S.C.i].t)); if (d1 < o.rr * risk && !seq) continue;
      let z = null;
      try { const q = C.otQual(f, { A: S.A, B: S.B, C: S.C, D: S.hi, T1: S.T1, tr: S.tr, sl: S.sl, ret: 0 }, atr, W); if (q.zone) z = (q.zone.lo + q.zone.hi) / 2 } catch (x) { }
      if (z != null && (z > e - 1 || z <= S.C.p)) z = null;        // entry-тэй давхцсан эсвэл Ш0-ийн цаана
      if (Math.max(d1, z == null ? 0 : e - z) < o.rr * risk) continue;
      const L = lots(d1, z == null ? 0 : e - z, risk, o); if (!L) continue;
      const tA = f[S.A.i].t, tC = f[S.C.i].t, tD = f[S.hi.i].t, px = p => p == null ? null : r2(s * p);
      out.push({ id: `pb|${tf}|${-s}|${tC}|${tD}`, t: d[j].t, dir: -s, e: d[j].c, sl: px(sl), tp1: px(S.T1), tp2: px(z), tp: px(S.C.p), ...L, rr: d1 / risk, ...(seq ? { seq: 1 } : {}), len: S.tr / S.main, tA, tC, tD });
    }
  }
  return out;
}

// Нээлттэй арилжааг T.last (боловсруулсан сүүлийн лааны хаагдсан цаг)-аас хойш урагшлуулж үйл явдлуудыг буцаана.
// Түвшнийг 1м лаагаар (m1), pullback дууссаныг өөрийн хүрээний лааны хаалтаар шалгана. Нэг лаанд SL, TP хоёулаа бол SL.
function advance(T, d, ms, m1, beOff) {
  const ev = [], s = T.dir, M = 6e4, own = ms <= M;
  const covered = own || (m1 && m1.length && m1[0].t <= T.last && m1[m1.length - 1].t + M >= d[d.length - 1].t + ms);
  if (!covered && d[d.length - 1].t + ms < T.last + 36e5) return ev;  // 1м түр дутуу: дараагийн ажиллалтад. 1 цагаас удвал өөрийн хүрээгээр
  const bars = own || !covered ? d : m1, len = own || !covered ? ms : M, ix = new Map(d.map((b, i) => [b.t + ms, i]));
  const best = (b, p) => s > 0 ? b.h >= p : b.l <= p, worst = (b, p) => s > 0 ? b.l <= p : b.h >= p;
  const cut = (k, t, p, lot) => { lot = Math.min(lot, T.left); T.left = r2(T.left - lot); ev.push({ k, t, p, lot }) };
  for (const b of bars) {
    const end = b.t + len; if (end <= T.last) continue;
    T.last = end;
    if (worst(b, T.stop)) { cut(T.be ? 'tr' : 'sl', b.t, s > 0 ? Math.min(T.stop, b.o) : Math.max(T.stop, b.o), T.left); break }
    if (T.tp2 != null && !T.h2 && best(b, T.tp2)) { T.h2 = 1; cut('tp2', b.t, T.tp2, T.q[1]) }
    if (!T.h1 && best(b, T.tp1)) {
      T.h1 = 1; cut('tp1', b.t, T.tp1, T.q[0]); T.be = 1; T.stop = r2(T.e + s * beOff);
      if (T.left > 0 && s * (b.c - T.stop) <= 0) { cut('tr', b.t, b.c, T.left); break }   // үзүүрээр хүрээд буцсан: BE тавих боломжгүй
    }
    if (T.left > 0 && T.h1 && best(b, T.tp)) cut('tp', b.t, T.tp, T.left);
    if (T.left <= 0) break;
    const i = ix.get(end); if (T.h1 && i > 0) { const q = s < 0 ? [d[i - 1], d[i]] : [d[i - 1], d[i]].map(x => ({ o: -x.o, h: -x.l, l: -x.h, c: -x.c })); if (turn(q, 1)) { cut('tp', b.t, b.c, T.left); break } }
  }
  return ev;
}

module.exports = { scan, advance, lots };
