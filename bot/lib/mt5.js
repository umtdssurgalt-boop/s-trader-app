// S Trader — MT5 руу илгээх арилжааны жагсаалт (signals.csv). Бот ажиллах бүрд шинээр бичиж `price-data` branch-д нийтэлнэ,
// MT5 дээрх mt5/OT_Bridge.mq5 EA уншина. Дүрмийг paper данснаас (lib/paper.js, lib/scale.js, lib/shift.js, lib/filter.js) шууд авдаг тул
// paper-ийн дүрэм өөрчлөгдвөл MT5 дагаж өөрчлөгдөнө.
// Мөрийн формат (";"-ээр тусгаарлагдсан, үнэ = жинхэнэ үнэ, lot = 100 oz-ийн lot, зай / $ нь үргэлж эерэг):
//   V;2 · T;<ms UTC> · KILL;0|1 · SRC;<нэр> · PX;<сүүлийн close>;<ms>
//   S;id;dir;tf;sec;e1;lot1;cut1;e2;lot2;cut2;sl;tp1;tp2;tp3;d2;hms;beOff;cost;maxSec;loss;exp;fill;mdl;hold — үндсэн 2 оролт (limit)
//       e1 = 1-ийн цэг, e2 = Entry Zone (lot 0 = байхгүй) · cut = TP2 дээр хаах lot, үлдсэн нь TP3 хүртэл
//       hms = том цагийн лааны урт (сек, 0 = хязгааргүй) · fill = ботын тооцоогоор бөглөгдсөн оролт (1 = e1, 2 = e2, 3 = хоёул)
//       hold = том цагийн лаа хаагдахад 30м, 1ц лаа арилжааны талд бол барих (0 = үгүй, 1 = дараагийн лаанд дахин шалгана, 2 = TP / SL хүртэл)
//   E;id;dir;tf;sec;e;lot;sl;tp;hold;beT;beOff;rew;cost;maxSec;loss;t;exp;mdl                                    — ⚡ шилжүүлэгчийн эхэнд entry (market)
//       t = entry лаа хаагдсан ms · beT = SL-ийг entry ± beOff руу зөөх ашгийн зай · hold = 1 бол тогтсон TP-гүй: ашиг rew + cost-оос давсны
//       дараа 5м лаа эсрэг хаагдахад гарна
//   P;id;dir;tf;sec;e;lot1;lot2;lot3;sl;tp1;tp2;tp3;beOff;cost;maxSec;loss;t;exp;mdl                               — ↩ Pullback Setup (market)
//       lot1 → tp1 (1-ийн цэг), lot2 → tp2 (Entry Zone, 0 = байхгүй), lot3 → pullback дуустал (tf-ийн лаа эргэж хаагдах) эсвэл tp3 (Ш0). tp1 хүрэхэд SL → entry ± beOff · loss = алдагдлын дээд хязгаар $
//   END — файл бүтэн татагдсаныг баталгаажуулна
'use strict';
const fs = require('fs');
const PA = require('./paper');
const SC = require('./scale');

const W = 300, SE_FRESH = 5 * 6e4;
const r2 = x => Math.round(x * 100) / 100;
const clean = x => String(x == null ? '' : x).replace(/[;\r\n]/g, ' ');
const no = v => /^(0|off|false|no)$/i.test(String(v || '').trim());

function cfgFrom(env) {
  return {
    file: env.MT5_FILE || '',
    on: !no(env.MT5_ENABLED),
    tfs: (env.MT5_TFS || '').split(',').map(s => s.trim()).filter(Boolean),   // хоосон = paper-ийн арилжаалдаг хүрээнүүд
    se: !no(env.MT5_SE),                                                      // ⚡ entry-г MT5-д бас илгээх (хэрэглэгч 2026-12-22)
    pb: !no(env.MT5_PB),                                                      // ↩ Pullback Setup-ыг MT5-д илгээх
    kill: /^(1|on|true|yes)$/i.test(String(env.MT5_KILL || '').trim()),
    expMin: +env.MT5_EXP_MIN || 10,
  };
}

const sh = t => Math.round(t / 6e4).toString(36);
const idOf = (d, R, tf, s) => `${tf}${s > 0 ? 'B' : 'S'}${sh(d[R.C.i].t)}${sh(d[R.D.i].t)}`;
const limited = (P, cfg, t) => { const D = P.days[PA.dayOf(t)]; return !!D && D.pnl <= -cfg.daily / 100 * D.start };
const newsAt = (cfg, news, t) => cfg.newsMin > 0 && (news || []).some(x => Math.abs(x.t - t) <= cfg.newsMin * 6e4);

// Нэг хүрээний хүлээгдэж буй (эсвэл дөнгөж бөглөгдсөн) 2 оролтот setup-ууд
function setups(C, P, cfg, M, d, tf, now, opt = {}) {
  if (P.cfg.entry !== 'two' || !(M.tfs.length ? M.tfs : cfg.tfs).includes(tf) || d.length < 60) return [];
  if ((cfg.weekend && PA.nyClosed(now)) || newsAt(cfg, opt.news, now) || limited(P, cfg, now)) return [];
  const out = [], n = d.length, ms = C.TFMS[tf], AT = C.atrAdx(d).atr, end = d[n - 1].t + ms;
  for (const s of [1, -1]) {
    const f = s > 0 ? d : C.negD(d), R = C.otCore(f, AT[n - 1]);
    if (!R || R.inv || R.missed || R.ei == null) continue;
    const pid = PA.otId(d, R, tf, s), have = P.open.find(x => x.id === pid);
    if (P.closed.some(x => x.id === pid) || (P.skip || {})[pid]) continue;
    const vi = PA.firstSeen(C, f, R, AT, n, W);
    if (vi > n) continue;                                             // яг одоо ботын цонхонд харагдахгүй байна
    const T = have || PA.setupOf(C, P, cfg, d, tf, s, f, R, AT, vi < n ? d[vi].t : end);
    if (!T.ru) continue;
    const g = PA.series(C, T, d, f, opt.m1); if (!g) continue;
    const r = SC.simTwo(g, T, P.cfg);
    if (!r || r.off || r.done || r.hit || r.dead) continue;
    if (r.legs.length ? !have : P.open.filter(PA.isOT).length >= cfg.maxOpen) continue;   // бөглөгдсөн ч paper нээгээгүй = шүүлтүүрт хасагдсан
    if (!have && opt.flt && !opt.flt(PA.otQ(d, R, tf, s, end)).ok) continue;
    const lg = {}; let fill = 0;
    for (const [k, p, bit] of [['f3', T.t1, 1], ['f2', T.z, 2]]) {
      if (p == null) { lg[k] = { p: 0, lot: 0, cut: 0 }; continue }
      const L = r.legs.find(x => x.k === k), q = L || SC.twoLot(p, T.s0, r.tp2, r.tp, T.z != null ? 2 : 1, T.ru);
      if (L) fill |= bit;
      lg[k] = q && p < r.tp1 && p > T.s0 ? { p: r2(s * p), lot: q.lot, cut: q.cut } : { p: 0, lot: 0, cut: 0 };
    }
    if (!lg.f3.lot && !lg.f2.lot) continue;
    const px = p => r2(s * p);
    const row = ['S', idOf(d, R, tf, s), s > 0 ? 'B' : 'S', tf, ms / 1000, lg.f3.p, lg.f3.lot, lg.f3.cut, lg.f2.p, lg.f2.lot, lg.f2.cut, px(T.s0), px(r.tp1), px(r.tp2), px(r.tp), px(T.dp),
      (T.hms || 0) / 1000, T.ru.beOff, T.ru.cost, P.cfg.maxBars * ms / 1000, r2(T.ru.loss), now + M.expMin * 6e4, fill, clean(T.mdl), T.ru.hold || 0];
    row.pid = pid; row.fill = fill; out.push(row);
  }
  return out;
}
// Telegram-ийн "limit бэлэн" мессежийн түвшин, lot — MT5-д илгээсэн мөрөөс шууд (paper мөн ижил)
function rowText(r) {
  const [e1, l1, c1, e2, l2, c2, sl, tp1, tp2, tp3] = r.slice(5, 15), f = x => x.toFixed(2);
  const L = [[1, '1-ийн цэг', e1, l1, c1], [2, 'Entry Zone', e2, l2, c2]].filter(x => x[3] > 0), sum = g => L.reduce((a, x) => a + g(x), 0) * 100;
  const win = sum(x => x[4] * Math.abs(tp2 - x[2]) + (x[3] - x[4]) * Math.abs(tp3 - x[2])), loss = sum(x => x[3] * Math.abs(x[2] - sl));
  return L.map(x => `• Entry ${x[0]} (${x[1]}): <b>${f(x[2])}</b> · lot <b>${f(x[3])}</b>`).join('\n') +
    `\n• SL (Ш0): ${f(sl)}  <i>(−$${loss.toFixed(0)})</i>\n• TP1 ${f(tp1)} (SL → BE) · TP2 ${f(tp2)} · TP3 <b>${f(tp3)}</b>  <i>(+$${win.toFixed(0)})</i>`;
}

// ⚡ paper данс дөнгөж нээсэн entry-үүд
function starts(C, P, M, now) {
  if (!M.se || !P) return [];
  return P.open.filter(T => T.se && now - (T.t + C.TFMS[T.tf]) < SE_FRESH).map(T => {
    const ms = C.TFMS[T.tf], rew = T.dir * (T.tpE - T.e);
    return ['E', `${T.tf}${T.dir > 0 ? 'X' : 'Y'}${sh(T.t)}`, T.dir > 0 ? 'B' : 'S', T.tf, ms / 1000, r2(T.e), T.lot, r2(T.sl0), r2(T.tpE), T.hold ? 1 : 0, r2(T.beT || 0), r2(T.dir * ((T.beP == null ? T.e : T.beP) - T.e)),
      r2(rew), P.cfg.cost, 3 * 86400, r2(T.risk$), T.t + ms, now + M.expMin * 6e4, clean(T.mdl)];
  });
}

// ↩ OT Setup данс дөнгөж нээсэн Pullback Setup-ууд
function pulls(C, P, M, now) {
  if (!M.pb || !P) return [];
  return P.open.filter(T => T.pb && !T.h1 && !T.h2 && now - (T.t + C.TFMS[T.tf]) < SE_FRESH).map(T => {
    const ms = C.TFMS[T.tf];
    return ['P', `${T.tf}${T.dir > 0 ? 'P' : 'Q'}${sh(T.t)}`, T.dir > 0 ? 'B' : 'S', T.tf, ms / 1000, r2(T.e), ...T.q, T.sl0, T.tp1, T.tp2 == null ? 0 : T.tp2, T.tp,
      T.beOff, P.cfg.cost, P.cfg.maxBars * ms / 1000, Math.max(r2(T.risk$), P.cfg.loss), T.t + ms, now + M.expMin * 6e4, clean(T.mdl)];
  });
}

function render(M, rows, meta = {}) {
  const L = ['V;2', `T;${meta.now || Date.now()}`, `KILL;${M.kill ? 1 : 0}`];
  if (meta.src) L.push(`SRC;${clean(meta.src)}`);
  if (meta.px) L.push(`PX;${r2(meta.px.c)};${meta.px.t}`);
  return [...L, ...rows.map(r => r.join(';')), 'END', ''].join('\n');
}
const write = (M, rows, meta) => fs.writeFileSync(M.file, render(M, rows, meta));

module.exports = { cfgFrom, setups, rowText, starts, pulls, render, write };
