// SL дүн шинжилгээний түүхэн судалгаа: OT backtest-ийн SL арилжаа бүрийн дараа үнэ хаашаа явсныг тоолж,
// "сургамж"-ийг (lib/autopsy advise) дараагийн арилжаанд хэрэглэсэн бол үр дүн хэрхэн өөрчлөгдөхийг walk-forward-оор шалгана.
//   BT_DATA=dir node bot/sl-study.js 5m 15m 30m 1h      (dir/<tf>.json = [[t,o,h,l,c,v],...], bot/research/fetch.js-ээр татна)
'use strict';
const fs = require('fs'), path = require('path');
const C = require('./lib/core').loadCore();
const AU = require('./lib/autopsy');
const DATA = process.env.BT_DATA || path.join(__dirname, 'research', 'data');
const tfs = process.argv.slice(2).length ? process.argv.slice(2) : ['5m', '15m', '30m', '1h'];
const ld = k => JSON.parse(fs.readFileSync(path.join(DATA, k + '.json'))).map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4] }));
const pct = x => (x * 100).toFixed(0) + '%';

(async () => {
  const all = [];
  for (const tf of tfs) {
    const file = path.join(DATA, `trades_sl_${tf}.json`);
    let T;
    if (fs.existsSync(file)) T = JSON.parse(fs.readFileSync(file));
    else {
      const d = ld(tf), t0 = Date.now();
      const r = await C.btScan(d, tf, { mode: 'part', cost: 0.3, sync: true }, null);
      const F = { 1: d, '-1': C.negD(d) }, EM = {};
      for (const s of [1, -1]) { const cl = F[s].map(b => b.c); EM[s] = { e50: C.ema(cl, 50), e200: C.ema(cl, 200) } }
      T = r.trades.map(x => {
        const f = F[x.dir], cx = AU.ctx(C, f, x.ti, x.t, tf, EM[x.dir]);
        const o = { tf, t: x.t, tx: x.tx, dir: x.dir, R: x.R, res: x.res, mdl: x.mdl, cx };
        if (x.res === 'sl') {
          x.sl = x.dir * x.sl; x.tp = x.dir * x.tp;                // btScan нь sl/tp-г бодит үнээр дарж бичдэг → нормчилсон руу буцаана
          const L = { en: x.en, sl: x.sl, tp1: x.tp1, tp: x.tp };
          o.au = AU.post(f, x.xi, L); o.pre = AU.pre(f, x.ti, x.xi, L);
          if (o.au) o.ready = d[Math.min(d.length - 1, x.xi + (o.au.t3 || o.au.at || AU.HOLD))].t;
          // Дахин оролт: SL-ийн дараа 1-ийн цэгт буцаж ирэхэд (SL = sweep low) / (SL = анхны зай)
          o.re = {};
          for (const [nm, bars, buf, close, rv] of [['b60', 60, 0.1], ['b30', 30, 0.1], ['b120', 120, 0.1], ['b60z', 60, 0], ['c60', 60, 0.1, 1], ['c60h', 60, 0.1, 1, 0.5]]) {
            const q = AU.reFind(f, x.xi, { l1: x.en, sl0: x.sl }, { bars, buf, close, rv });
            if (!q || q.k !== 'fill') { o.re[nm] = q ? q.k : null; continue }
            const T2 = { t: f[q.j].t, e: q.p, s0: q.stop, tpF: x.tp, tp1F: x.tp1, tp2F: x.tp2 };
            const r = AU.simFixed(f, T2, 'part', 400), z = r && AU.rOf(r.ev, q.p, q.stop, 'part', 0.3);
            o.re[nm] = z ? { R: z.R, res: z.res, rr: (x.tp - q.p) / (q.p - q.stop) } : 'open';
            if (nm === 'b60') { const T3 = { ...T2, s0: q.p - (x.en - x.sl) }; const r3 = AU.simFixed(f, T3, 'part', 400), z3 = r3 && AU.rOf(r3.ev, q.p, T3.s0, 'part', 0.3); o.re.orig = z3 ? { R: z3.R, res: z3.res } : 'open' }
          }
        }
        return o;
      });
      fs.writeFileSync(file, JSON.stringify(T));
      console.error(tf, T.length, 'trades', ((Date.now() - t0) / 1e3).toFixed(0) + 's');
    }
    all.push(...T);
  }
  all.sort((a, b) => a.t - b.t);
  const out = [];
  const p = s => { out.push(s); console.log(s) };
  // 1) SL-ийн дараа юу болсон бэ
  p('## SL-ийн дараа үнэ хаашаа явсан бэ (OT, ⅓·⅓·⅓ + trailing, PAXG)\n');
  p('| Хүрээ | Арилжаа | SL | 🎯 hunt (TP1 хүрсэн) | үүнээс TP3 | 🔁 эсрэг 1R+ | 〰️ хажуу | hunt-ийн SL-ээс доош (медиан R) | SL-ийн өмнө TP1 рүү (медиан) |');
  p('|---|---|---|---|---|---|---|---|---|');
  const row = (nm, T) => {
    const S = T.filter(x => x.au), g = AU.group(T), h = S.filter(x => x.au.k === 'hunt');
    const med = a => a.length ? a.sort((x, y) => x - y)[Math.floor(a.length / 2)] : 0;
    p(`| ${nm} | ${T.length} | ${S.length} | ${g.hunt} (${pct(g.hunt / S.length)}) | ${h.filter(x => x.au.t3 != null).length} | ${g.rev} (${pct(g.rev / S.length)}) | ${g.chop} (${pct(g.chop / S.length)}) | ${med(h.map(x => x.au.ad)).toFixed(2)} | ${pct(med(S.map(x => x.pre)))} |`);
  };
  for (const tf of tfs) row(tf, all.filter(x => x.tf === tf));
  row('**Бүгд**', all);
  // 2) Нөхцөлөөр
  p('\n## Нөхцөлөөр (бүх хүрээ)\n');
  p('| Нөхцөл | Арилжаа | win | R/арилжаа | SL | hunt | эсрэг | хажуу |');
  p('|---|---|---|---|---|---|---|---|');
  const cond = (nm, F) => { const T = all.filter(F), g = AU.group(T); if (!T.length) return; p(`| ${nm} | ${T.length} | ${pct(g.w / T.length)} | ${g.avgR >= 0 ? '+' : ''}${g.avgR.toFixed(2)} | ${g.sl} | ${pct(g.hunt / g.sl)} | ${pct(g.rev / g.sl)} | ${pct(g.chop / g.sl)} |`) };
  cond('EMA50 талдаа', x => x.cx.tr > 0); cond('EMA50 эсрэг', x => x.cx.tr < 0);
  cond('EMA200 талдаа', x => x.cx.big > 0); cond('EMA200 эсрэг', x => x.cx.big < 0);
  cond('Хоёулаа талдаа', x => x.cx.tr > 0 && x.cx.big > 0); cond('Хоёулаа эсрэг', x => x.cx.tr < 0 && x.cx.big < 0);
  for (const s of ['Asia', 'London', 'NY AM', 'NY PM', 'Бусад']) cond('Сешн ' + s, x => x.cx.ses === s);
  cond('BUY', x => x.dir > 0); cond('SELL', x => x.dir < 0);
  // 3) Walk-forward: сургамжийг дараагийн арилжаанд хэрэглэвэл
  p('\n## Сургамжийг дараагийн арилжаанд хэрэглэсэн бол (walk-forward, зөвхөн тухайн үед мэдэгдэж байсан SL дүгнэлт)\n');
  const acts = { ok: [], half: [], skip: [], none: [] };
  const known = [];
  let ki = 0; const byReady = all.map(x => ({ x, at: x.au ? x.ready : x.tx })).sort((a, b) => a.at - b.at);
  for (const x of all) {
    while (ki < byReady.length && byReady[ki].at <= x.t) { known.push(byReady[ki].x); ki++ }
    const a = AU.advise(known, x.cx, { lim: +(process.env.LIM || 300) });
    (acts[a ? a.act : 'none']).push(x);
  }
  const sum = a => a.reduce((s, x) => s + x.R, 0);
  // 4) SL-ийн дараах дахин оролт
  p('\n## SL-ийн дараа 1-ийн цэгт буцаж ирэхэд дахин оролт (TP = анхны TP1/TP2/TP3, ⅓·⅓·⅓ + trailing, $0.3 зардал)\n');
  p('| Хувилбар | Хүрээ | SL арилжаа | Дахин орсон | win | R/арилжаа | нийт R | анхны SL-ийн R-тэй нийлбэр |'); p('|---|---|---|---|---|---|---|---|');
  for (const nm of ['b30', 'b60', 'b120', 'b60z', 'orig', 'c60', 'c60h']) for (const tf of [...tfs, 'Бүгд']) {
    const S = all.filter(x => x.res === 'sl' && x.re && (tf === 'Бүгд' || x.tf === tf)), E = S.filter(x => x.re[nm] && x.re[nm].R != null);
    if (!S.length) continue; const tot = E.reduce((s, x) => s + x.re[nm].R, 0);
    p(`| ${{ b30: '30 лаа, SL=sweep', b60: '60 лаа, SL=sweep', b120: '120 лаа, SL=sweep', b60z: '60 лаа, SL=sweep (buffer 0)', orig: '60 лаа, SL=анхны зай', c60: '60 лаа, лаа 1-ээс дээш хаагдахад', c60h: '60 лаа, хаалтаар, sweep ≤0.5R' }[nm]} | ${tf} | ${S.length} | ${E.length} (${pct(E.length / S.length)}) | ${E.length ? pct(E.filter(x => x.re[nm].R > 0.1).length / E.length) : '—'} | ${E.length ? (tot / E.length).toFixed(3) : '—'} | ${tot.toFixed(1)} | ${(sum(S) + tot).toFixed(1)} |`);
  }
  p('| Сургамж | Арилжаа | win | R/арилжаа | нийт R |'); p('|---|---|---|---|---|');
  for (const k of ['none', 'ok', 'half', 'skip']) { const a = acts[k]; if (a.length) p(`| ${k} | ${a.length} | ${pct(a.filter(x => x.R > 0.1).length / a.length)} | ${(sum(a) / a.length).toFixed(3)} | ${sum(a).toFixed(1)} |`) }
  const base = sum(all), adapt = sum(acts.none) + sum(acts.ok) + 0.5 * sum(acts.half);
  p(`\nБүх арилжаа: ${base.toFixed(1)}R · сургамж хэрэглэвэл (skip=алгасах, half=эрсдэл ½): ${adapt.toFixed(1)}R (${all.length - acts.skip.length} арилжаа)`);
  if (process.env.OUT) fs.writeFileSync(process.env.OUT, out.join('\n') + '\n');
})().catch(e => { console.error(e); process.exitCode = 1 });
