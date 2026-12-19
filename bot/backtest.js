#!/usr/bin/env node
// Командын мөрөөс OT backtest:  node bot/backtest.js 15m 90 [full|be|part]
'use strict';
const { loadCore } = require('./lib/core');
const C = loadCore();
const [tf = '15m', days = '90', mode = 'full'] = process.argv.slice(2);
const URLS = ['https://fapi.binance.com/fapi/v1/klines?symbol=XAUUSDT', 'https://api.binance.com/api/v3/klines?symbol=PAXGUSDT', 'https://data-api.binance.vision/api/v3/klines?symbol=PAXGUSDT'];
async function load() {
  const need = Math.ceil(+days * 864e5 / C.TFMS[tf]) + 300;
  for (const u of URLS) {
    try {
      let end = Date.now(), out = [];
      while (out.length < need) {
        const r = await fetch(`${u}&interval=${tf}&limit=1000&endTime=${end}`);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const a = (await r.json()).map(k => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] }));
        if (!a.length) break; out = a.concat(out); end = a[0].t - 1; if (a.length < 1000) break;
      }
      if (out.length > 400) { console.log(`Эх үүсвэр: ${u.split('?')[1]} · ${out.length} лаа`); return out.slice(0, -1) }
    } catch (e) { console.log(`⚠️ ${u.split('/')[2]}: ${e.message}`) }
  }
  throw new Error('Өгөгдөл татаж чадсангүй');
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
