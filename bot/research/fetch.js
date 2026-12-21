'use strict';
// PAXG/USDT түүхэн лаа татах:  NODE_USE_ENV_PROXY=1 node bot/research/fetch.js bot/research/data 1m:120 5m:365 15m:730 1h:1095 4h:1095
const fs = require('fs'), path = require('path');
const TFMS = { '1m': 6e4, '5m': 3e5, '15m': 9e5, '30m': 18e5, '1h': 36e5, '4h': 144e5 };
const BASE = 'https://data-api.binance.vision/api/v3/klines?symbol=PAXGUSDT';
const [out, ...specs] = process.argv.slice(2);
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function get(u) { for (let a = 0; a < 6; a++) { try { const r = await fetch(u); if (r.ok) return r.json(); console.log('HTTP', r.status) } catch (e) { console.log(e.message) } await sleep(2000 * (a + 1)) } throw new Error('fail ' + u) }
(async () => {
  await Promise.all(specs.map(async s => {
    const [tf, days] = s.split(':'); let st = Date.now() - +days * 864e5; const rows = [];
    while (true) { const a = await get(`${BASE}&interval=${tf}&limit=1000&startTime=${st}`); if (!a.length) break;
      for (const k of a) rows.push([k[0], +k[1], +k[2], +k[3], +k[4], +(+k[5]).toFixed(3)]);
      st = a[a.length - 1][0] + TFMS[tf]; if (a.length < 1000) break; await sleep(100) }
    rows.pop(); fs.writeFileSync(path.join(out, `${tf}.json`), JSON.stringify(rows));
    console.log(tf, rows.length, new Date(rows[0][0]).toISOString(), new Date(rows.at(-1)[0]).toISOString());
  }));
})().catch(e => { console.error(e); process.exitCode = 1 });
