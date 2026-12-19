'use strict';
// scan.js-ийн гаргасан trades_*.json-оос шүүлтүүрийн хослол бүрийн win rate / R-ийг хэвлэнэ (эхний 60% = IS, сүүлийн 40% = OOS).
//   BT_DATA=dir node bot/research/report.js [e_full,e_ptr,cf1]
const fs = require('fs'), path = require('path');
const DATA = process.env.BT_DATA || path.join(__dirname, 'data');
const TFS = ['1m', '5m', '15m', '30m', '1h', '4h'].filter(k => fs.existsSync(path.join(DATA, `trades_${k}.json`)));
const all = []; for (const k of TFS) for (const r of JSON.parse(fs.readFileSync(path.join(DATA, `trades_${k}.json`)))) all.push({ ...r, k });
const cut = {}; for (const k of TFS) { const A = all.filter(x => x.k === k); cut[k] = A[Math.floor(A.length * 0.6)].t }
const isOOS = r => r.t >= cut[r.k];
function st(T, v) { T = T.map(r => r.V[v]).filter(x => x && !x.open && !x.nofill); const N = T.length; if (!N) return { N: 0, wr: 0, exp: 0 }; return { N, wr: T.filter(x => x.R > 0.1).length / N, exp: T.reduce((a, x) => a + x.R, 0) / N } }
const kz = r => (r.hNY >= 2 && r.hNY < 5) || (r.hNY >= 7 && r.hNY < 11);
const F = { open: r => r.mkt === 'open', no1m: r => r.k !== '1m', htf15: r => !['1m', '5m'].includes(r.k), htf: r => r.x.h1s + r.x.h4s === 2, kz, run: r => r.x.run === true, fib: r => r.x.fib };
const vs = (process.argv[2] || 'e_full,e_ptr,cf1').split(',');
const sets = [[], ['open'], ['open', 'no1m'], ['open', 'no1m', 'htf'], ['open', 'no1m', 'htf', 'kz'], ['open', 'htf15', 'htf'], ['open', 'htf15', 'htf', 'kz']];
const pc = x => (x * 100).toFixed(0).padStart(3) + '%';
for (const s of sets) { const T = all.filter(r => s.every(f => F[f](r))); let o = (s.join('+') || 'бүгд').padEnd(24);
  for (const v of vs) { const a = st(T, v), b = st(T.filter(isOOS), v); o += ` | ${v} N${a.N} ${pc(a.wr)} ${a.exp.toFixed(2)}R (OOS ${pc(b.wr)} ${b.exp.toFixed(2)}R)` } console.log(o) }
