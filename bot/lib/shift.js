// ⚡ Шилжүүлэгчийн эхэнд entry — Telegram дохио ба paper арилжааны нэг эх сурвалж (аппын seOf дүрэм).
'use strict';
const W = 300;   // шинжилгээний цонх (лаа)

// Аппын shOf()-той ижил: BUY/SELL хоёроос хамгийн сүүлийн, хамгийн ахисан шилжүүлэгчийг сонгоно
function pick(C, d, atr) {
  const run = (dd, s) => { const S = C.shCore0(dd, atr, 1.0) || C.shCore0(dd, atr, 0.65); return S ? { ...S, dir: s, C: { i: S.C.i, p: s * S.C.p } } : null };
  const X = run(d, 1), Y = run(C.negD(d), -1), sc = S => S ? S.stage * 1e6 + S.si : -1;
  return sc(X) >= sc(Y) ? X : Y;
}

// `since` цагаас хойш хаагдсан лаа бүрийг дарааллаар нь, тухайн үед харагдаж байсан лаагаар л шинжилнэ (look-ahead-гүй).
// Ингэснээр хоёр ажиллалтын хооронд SL цохиод алга болсон шилжүүлэгч ч бүртгэлээс мултрахгүй.
function scan(C, d, tf, o, since) {
  const out = [], seen = new Set();
  for (let j = Math.max(0, d.findIndex(b => b.t >= since)); j < d.length; j++) {
    if (d[j].t < since) break;
    const w = d.slice(Math.max(0, j - W + 1), j + 1);
    if (w.length < 60) continue;
    const S = pick(C, w, C.atrAdx(w).atr[w.length - 1]);
    if (!S || S.stage < 2 || S.s2i !== w.length - 1) continue;      // зөвхөн яг энэ лаагаар эвдсэн бол
    const E = C.seOf(S, { d: w }, o), id = `se|${tf}|${S.dir}|${w[S.C.i].t}`;
    if (!E || !E.ok || seen.has(id)) continue;
    seen.add(id); out.push({ id, t: d[j].t, E, q: { tA: w[S.A.i].t, tC: w[S.C.i].t, tD: d[j].t, tr: S.tr, main: S.main } });
  }
  return out;
}

// Нээлттэй entry-г T.last-аас хойших лаагаар урагшлуулна. Нэг лаанд SL, TP хоёулаа бол SL. { st, xt, px } эсвэл null
// T.rew (зөвхөн "барих" горимд): тогтсон TP-гүй, ашиг rew-ээс давсны дараа turn = аппын seTurn (5м лаа эсрэг хаагдах) хүртэл барина.
function advance(T, d, turn) {
  for (let j = 0; j < d.length; j++) {
    const b = d[j];
    if (b.t <= (T.last || T.t)) continue;
    if (T.s > 0 ? b.l <= T.stop : b.h >= T.stop) return { st: T.be ? 'be' : 'sl', xt: b.t, px: T.stop };
    if (T.rew == null && (T.s > 0 ? b.h >= T.tp : b.l <= T.tp)) return { st: 'tp', xt: b.t, px: T.tp };
    if (T.beT != null && !T.be && T.s * (b.c - T.e) >= T.beT) { T.be = 1; T.beAt = b.t; T.stop = T.beP }
    if (T.rew != null && turn(d, j, T.s, T.e, T.rew)) return { st: 'tp', xt: b.t, px: b.c };
    T.last = b.t;
  }
  return null;
}

module.exports = { pick, scan, advance };
