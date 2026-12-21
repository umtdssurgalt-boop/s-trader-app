// S Trader — MT5 руу илгээх OT захиалгын жагсаалт (signals.csv).
// Бот run бүрт энэ файлыг шинээр бичиж `price-data` branch-д нийтэлнэ. MT5 дээрх mt5/OT_Bridge.mq5 EA минут тутам
// уншиж: хүлээгдэж буй setup → 1-ийн цэгт 3 limit (TP1/TP2/TP3 тус бүр ⅓), SL = Ш0. Хүчингүй болсон setup-ыг цуцална.
// Мөрийн формат (";"-ээр тусгаарлагдсан, MQL5-д задлахад хялбар):
//   V;1                      — хувилбар
//   T;<ms>                   — үүсгэсэн цаг (UTC, ms)
//   KILL;0|1                 — алсын kill-switch (GitHub variable MT5_KILL)
//   SRC;<нэр> · PX;<үнэ>;<ms> — үнийн эх үүсвэр, сүүлийн 1м close (брокерын үнэтэй зөрүүг харуулахад)
//   O;id;dir;tf;st;entry;sl;tp1;tp2;tp3;d2;c0;exp;pre;hit;mdl
//       dir = B|S · st = P (limit хүлээж байна) | A (entry идэвхжсэн, түвшин шинэчлэгдэнэ)
//       d2 = Ш2 (үүнийг давбал missed → limit цуцлах) · c0 = Ш0 (setup хүчингүй болох түвшин)
//       exp = ms — энэ хугацаанаас хойш файл шинэчлэгдээгүй бол EA захиалгыг цуцална
//       pre = 1 бол setup entry-ээс өмнө харагдаж байсан · hit = ботын симуляцид хүрсэн TP-ийн тоо
//   END                      — файл бүтэн татагдсаныг баталгаажуулна
'use strict';
const fs = require('fs');
const PAPER = require('./paper');

const r2 = x => Math.round(x * 100) / 100;

function cfgFrom(env) {
  return {
    on: !/^(0|off|false|no)$/i.test(env.MT5_ENABLED || ''),
    tfs: (env.MT5_TFS || '15m,30m,1h').split(',').map(s => s.trim()).filter(Boolean),
    kill: /^(1|on|true|yes)$/i.test(env.MT5_KILL || ''),
    expMin: +env.MT5_EXP_MIN || 20,
    maxBars: +env.PAPER_MAX_BARS || 400,
    newsMin: env.PAPER_NEWS_MIN != null && env.PAPER_NEWS_MIN !== '' ? +env.PAPER_NEWS_MIN : 30,
    weekend: !/^(1|on|true|yes)$/i.test(env.PAPER_WEEKEND || ''),
    file: env.MT5_FILE || '',
  };
}

const idOf = (tf, s, d, R) => `${tf}${s > 0 ? 'B' : 'S'}${Math.round(d[R.C.i].t / 6e4).toString(36)}${Math.round(d[R.D.i].t / 6e4).toString(36)}`;

// Нэг хүрээний лаанаас захиалгууд (paper-ийн дүрэмтэй ижил: look-ahead-гүй, мэдээ, амралтын өдөр)
function ordersOf(C, cfg, d, tf, now, news = []) {
  if (!cfg.tfs.includes(tf) || !d || d.length < 50) return [];
  const out = [], n = d.length, AT = C.atrAdx(d).atr, W = 300;
  for (const s of [1, -1]) {
    const f = s > 0 ? d : C.negD(d), R = C.otCore(f, AT[n - 1]);
    if (!R || R.inv || R.missed || R.ei == null || !(R.T1 - R.sl > 0)) continue;
    const id = idOf(tf, s, d, R), px = p => r2(s * p);
    const base = { id, dir: s > 0 ? 'B' : 'S', tf, mdl: R.mdl || '', d2: px(R.D.p), c0: px(R.C.p), exp: now + cfg.expMin * 6e4 };
    if (R.trig == null) {
      // Хүлээгдэж буй limit: зах хаалттай / мэдээний ойролцоо бол жагсаахгүй (EA limit-ийг цуцална)
      if (cfg.weekend && PAPER.nyClosed(now)) continue;
      if (cfg.newsMin > 0 && news.some(x => x.t > now - cfg.newsMin * 6e4 && x.t < now + (cfg.newsMin + cfg.expMin) * 6e4)) continue;
      out.push({ ...base, st: 'P', entry: px(R.T1), sl: px(R.sl), tp1: px(R.tp1), tp2: px(R.tp2), tp3: px(R.tp), pre: 1, hit: 0 });
      continue;
    }
    // Entry идэвхжсэн: paper-ийн симуляцаар одоогийн TP/SL-ийг тооцно, дууссан бол жагсаахгүй
    if (n - 1 - R.trig > cfg.maxBars) continue;
    const T = { t: d[R.trig].t, dT: d[R.D.i].t, e: R.T1, s0: R.sl, a: R.A.p };
    const r = PAPER.simulate(f, T, 'part', cfg.maxBars);
    if (!r || r.ev.some(e => ['sl', 'be', 'tr', 'tp', 'to'].includes(e.k))) continue;
    let pre = 1; const o2 = R.trig - W;
    if (o2 >= 0) {
      const Q = C.otCore(f.slice(o2, R.trig), AT[R.trig - 1]);
      if (!Q || Q.trig != null || Q.inv || Q.missed || Q.C.i + o2 !== R.C.i || Q.D.i + o2 !== R.D.i) pre = 0;
    }
    out.push({ ...base, st: 'A', entry: px(R.T1), sl: px(r.stop), tp1: px(r.tp1), tp2: px(r.tp2), tp3: px(r.tp), pre, hit: r.ev.filter(e => e.k === 'tp1' || e.k === 'tp2').length, tT: T.t });
  }
  return out;
}

function render(cfg, orders, meta = {}) {
  const L = ['V;1', `T;${meta.now || Date.now()}`, `KILL;${cfg.kill ? 1 : 0}`];
  if (meta.src) L.push(`SRC;${String(meta.src).replace(/[;\n]/g, ' ')}`);
  if (meta.px) L.push(`PX;${meta.px.c};${meta.px.t}`);
  for (const o of orders) L.push(['O', o.id, o.dir, o.tf, o.st, o.entry, o.sl, o.tp1, o.tp2, o.tp3, o.d2, o.c0, o.exp, o.pre, o.hit, String(o.mdl).replace(/[;\n]/g, ' ')].join(';'));
  L.push('END');
  return L.join('\n') + '\n';
}

function write(cfg, orders, meta) {
  if (!cfg.file) return null;
  const s = render(cfg, orders, meta);
  fs.writeFileSync(cfg.file, s);
  return s;
}

module.exports = { cfgFrom, ordersOf, render, write, idOf };
