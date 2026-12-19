#!/usr/bin/env node
// Командын мөрөөс OT backtest:  node bot/backtest.js 15m 90 [full|be|part]
'use strict';
const { loadCore } = require('./lib/core');
const C = loadCore();
const [tf = '15m', days = '90', mode = 'full'] = process.argv.slice(2);
const DATA = require('./lib/data');
async function load() {
  const need = Math.ceil(+days * 864e5 / C.TFMS[tf]) + 300;
  const r = await DATA.load(tf, need, { source: process.env.BOT_SOURCE, token: process.env.OANDA_TOKEN, env: process.env.OANDA_ENV, min: 400 });
  console.log(`Эх үүсвэр: ${DATA.NAMES[r.src]} · ${r.d.length} лаа`);
  return r.d;
}
(async () => {
  const d = await load();
  const r = await C.btScan(d, tf, { mode, cost: 0.3, sync: true }, null);
  const row = (nm, T) => { const s = C.btStats(T, 150); return `${nm.padEnd(8)} ${String(s.N).padStart(4)}  win ${(s.wr * 100).toFixed(0).padStart(3)}%  RR ${s.avgRR.toFixed(2)}  нийт ${s.totR.toFixed(1).padStart(6)}R  R/арил ${s.exp.toFixed(2).padStart(5)}  PF ${s.pf === Infinity ? '∞' : s.pf.toFixed(2)}  maxDD −${s.mdd.toFixed(1)}R` };
  console.log(`\nOT backtest · ${tf} · ${days} хоног · ${mode}`);
  console.log(row('B', r.trades.filter(x => x.mdl === 'B')));
  console.log(row('C', r.trades.filter(x => x.mdl === 'C')));
  console.log(row('Бүгд', r.trades));
  const m = r.miss; console.log(`A (1-д хүрээгүй): ${m.length} setup, ${m.length ? (m.filter(x => x.ok).length / m.length * 100).toFixed(0) : 0}% нь Ү2 хүрсэн · харагдахаас өмнө trigger: ${r.late}`);
})().catch(e => { console.error(e.message); process.exitCode = 1 });
