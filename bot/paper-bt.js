#!/usr/bin/env node
// Paper trading-ийн оролтын аргуудыг түүхэн өгөгдөл дээр харьцуулна (paper ботын яг ижил кодоор, лаа лаагаар):
//   two = үндсэн 2 оролт (1-ийн цэг + Entry Zone, SL ≤ $50, TP $100, анхдагч) · single = зөвхөн 1-ийн цэгт нэг оролт · scale = 3 хэсэгчилсэн оролт (эргэлт · Entry Zone · 1-ийн цэг)
//   node bot/paper-bt.js [tfs=5m,15m] [days=60] [source=paxg]
'use strict';
const fs = require('fs');
const { loadCore } = require('./lib/core');
const C = loadCore();
const PA = require('./lib/paper');
const DATA = require('./lib/data');
const [tfArg = '5m,15m', days = '60', source = 'paxg'] = process.argv.slice(2);
const TFS = tfArg.split(',').map(s => s.trim()).filter(Boolean);
const WIN = 1000;

function replay(d, tf, entry) {
  const cfg = PA.cfgFrom({ ...process.env, PAPER_ENTRY: entry, PAPER_TFS: tf });
  const P = PA.load('/nonexistent', cfg);
  P.start = P.bal = cfg.start; P.created = d[WIN].t;
  const ms = C.TFMS[tf];
  for (let i = WIN; i <= d.length; i++) {
    const w = d.slice(i - WIN, i), now = w[w.length - 1].t + ms + 1000;
    PA.step(C, P, cfg, w, tf, now, {});
  }
  const st = PA.stats(P.closed), R = P.closed.reduce((s, x) => s + x.R, 0);
  const legs = [1, 2, 3].map(k => P.closed.filter(x => (x.legs ? x.legs.length : 1) === k).length);
  const tp = P.closed.filter(x => x.res === 'tp');
  return { N: st.N, wr: st.wr, pf: st.pf, net: st.net, R, dd: PA.maxDD(P), avg: st.N ? st.net / st.N : 0, legs, tp3: tp.length, tp3$: tp.length ? tp.reduce((s, x) => s + x.pnl, 0) / tp.length : 0, open: P.open.length };
}

(async () => {
  const lines = [`## Paper оролтын харьцуулалт · ${days} хоног · эх үүсвэр ${source}`, '',
    '| Хүрээ | Арга | Арилжаа | Win | PF | Нийт $ | $/арилжаа | Нийт R | Max DD | TP3 хүрсэн (дундаж $) | 1/2/3 оролт |', '|---|---|---|---|---|---|---|---|---|---|---|'];
  for (const tf of TFS) {
    const need = Math.ceil(+days * 864e5 / C.TFMS[tf]) + WIN;
    let d;
    try { d = (await DATA.load(tf, need, { source, min: WIN + 50 })).d } catch (e) { lines.push(`| ${tf} | ⚠️ ${e.message} |`); continue }
    for (const entry of (process.env.BT_ENTRY || 'two,scale,single').split(',')) {
      const t0 = Date.now(), r = replay(d, tf, entry);
      lines.push(`| ${tf} | ${{ two: 'Үндсэн 2 оролт', scale: '3 хэсэгчилсэн' }[entry] || 'Нэг (1-ийн цэг)'} | ${r.N} | ${(r.wr * 100).toFixed(0)}% | ${r.pf === Infinity ? '∞' : r.pf.toFixed(2)} | ${r.net >= 0 ? '+' : ''}${r.net.toFixed(0)} | ${r.avg.toFixed(1)} | ${r.R.toFixed(1)} | ${(r.dd * 100).toFixed(1)}% | ${r.tp3} (${r.tp3$.toFixed(0)}) | ${entry !== 'single' ? r.legs.join('/') : '—'} |`);
      console.error(`${tf} ${entry}: ${((Date.now() - t0) / 1000).toFixed(0)} сек, ${d.length} лаа`);
    }
  }
  lines.push('', `Тохиргоо: данс $${process.env.PAPER_BALANCE || 2000} · бүх TP = $${process.env.PAPER_PROFIT_USD || 100} · эрсдэл ≤${process.env.PAPER_RISK_PCT || 10}% · өдрийн хязгаар ${process.env.PAPER_DAILY_LOSS_PCT || 30}% · нэг дор ≤${process.env.PAPER_MAX_OPEN || 3} · шимтгэл $0.30 · мэдээний шүүлтүүргүй.`);
  const out = lines.join('\n');
  console.log(out);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, out + '\n');
})().catch(e => { console.error(e); process.exitCode = 1 });
