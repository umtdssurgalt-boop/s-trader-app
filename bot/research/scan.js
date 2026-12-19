'use strict';
// Түүхэн OT арилжаа бүрийг entry үеийн (look-ahead-гүй) шинж + өөр өөр орох/гарах хувилбарын үр дүнтэй хадгална.
//   BT_DATA=dir node bot/research/scan.js 15m   → dir/trades_15m.json
const { loadCore } = require('../lib/core');
const C = loadCore();
const fs = require('fs');
const DATA = process.env.BT_DATA || require('path').join(__dirname, 'data');
const tf = process.argv[2], maxDays = +(process.argv[3] || 0);
const ld = k => JSON.parse(fs.readFileSync(require('path').join(DATA, k + '.json'))).map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] }));
let d = ld(tf); if (maxDays) d = d.filter(b => b.t >= d.at(-1).t - maxDays * 864e5);
const H1 = ld('1h'), H4 = ld('4h');
function htfSeries(a) { const e = C.ema(a.map(x => x.c), 50), e20 = C.ema(a.map(x => x.c), 20); return a.map((b, i) => ({ t: b.t, c: b.c, e: e[i], e20: e20[i], es: i >= 5 && e[i - 5] != null ? e[i] - e[i - 5] : null })) }
const S1 = htfSeries(H1), S4 = htfSeries(H4), ms1 = 36e5, ms4 = 144e5;
// daily (UTC) candles from 1h
const DY = []; for (const b of H1) { const k = Math.floor(b.t / 864e5); const L = DY.at(-1); if (!L || L.k !== k) DY.push({ k, o: b.o, h: b.h, l: b.l, c: b.c }); else { L.h = Math.max(L.h, b.h); L.l = Math.min(L.l, b.l); L.c = b.c } }
const dyIdx = new Map(DY.map((x, i) => [x.k, i]));
function lastClosed(S, ms, t) { let lo = 0, hi = S.length - 1, r = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (S[m].t + ms <= t) { r = m; lo = m + 1 } else hi = m - 1 } return r >= 0 ? S[r] : null }
const sgn = x => x > 0 ? 1 : x < 0 ? -1 : 0;
// generic sim in "long" space f. dyn: {T1,A} for E-based tp; fixed tp otherwise
function sim(f, ti, en, sl, o) {
  const n = f.length, mx = 400, risk = en - sl; if (!(risk > 0)) return null;
  let E = o.E0, tp, tp1, tp2; const calc = () => { tp = o.fixed != null ? o.fixed : Math.min(E, o.T1) + (o.T1 - o.A); tp1 = en + (tp - en) / 3; tp2 = en + 2 * (tp - en) / 3 }; calc();
  let fill = null;
  if (o.mkt != null) { fill = o.mkt; for (let j = ti; j <= fill; j++) if (f[j].l < E) E = f[j].l } else
  for (let j = ti; j < n && j <= ti + mx; j++) { const b = f[j]; if (b.l < E) E = b.l; if (b.l <= en) { fill = j; break } if (o.cancel != null && b.h >= o.cancel) return { nofill: true } }
  if (fill == null) return { nofill: true };
  calc(); const rr0 = (tp - en) / risk; let hit = 0, stop = sl, rem = 1, pnl = 0, res = null, xi;
  const mode = o.mode || 'full';
  if (o.mkt == null && f[fill].l <= sl) { res = 'sl'; pnl = sl - en; rem = 0; xi = fill }
  else for (let j = fill + 1; j < n && j <= fill + mx; j++) { const b = f[j];
    if (b.l <= stop) { pnl += rem * (stop - en); rem = 0; res = hit && stop >= en ? (stop > en ? 'tr' : 'be') : 'sl'; xi = j; break }
    if (!hit && b.l < E) { E = b.l; calc() }
    if (!hit && b.h >= tp1) { hit = 1; if (mode !== 'full') stop = en; if (mode === 'part' || mode === 'ptr') { pnl += (tp1 - en) / 3; rem -= 1 / 3 } }
    if (hit === 1 && b.h >= tp2) { hit = 2; if (mode === 'part' || mode === 'ptr') { pnl += (tp2 - en) / 3; rem -= 1 / 3 } if (mode === 'ptr') stop = tp1 }
    if (b.h >= tp) { hit = 3; pnl += rem * (tp - en); rem = 0; res = 'tp'; xi = j; break } }
  if (!res) { if (n - 1 - fill < mx) return { open: true }; xi = fill + mx; pnl += rem * (f[xi].c - en); res = 'to' }
  return { R: (pnl - 0.3) / risk, Rg: pnl / risk, res, hit, rr0, bars: xi - fill, fi: fill };
}
const AT = C.atrAdx(d).atr, n = d.length, W = 300, out = []; let late = 0;
const t0 = Date.now();
for (const sg of [1, -1]) {
  const f = sg > 0 ? d : C.negD(d), seen = new Set();
  for (let i = W; i <= n; i++) {
    const off = i - W, atr = AT[i - 1]; if (!atr) continue; const w = f.slice(off, i), R = C.otCore(w, atr); if (!R) continue;
    const key = (R.C.i + off) + '|' + (R.D.i + off); if (seen.has(key)) continue;
    if (R.missed) { seen.add(key); continue }
    if (R.trig == null) continue; seen.add(key); const tg = R.trig + off;
    const o2 = tg - W; if (o2 < 0) continue; const wP = f.slice(o2, tg), aP = AT[tg - 1], P = C.otCore(wP, aP);
    if (!P || P.trig != null || P.inv || P.missed || P.C.i + o2 !== R.C.i + off || P.D.i + o2 !== R.D.i + off) { late++; continue }
    const G = { A: { i: R.A.i + off, p: R.A.p }, B: { i: R.B.i + off, p: R.B.p }, C: { i: R.C.i + off, p: R.C.p }, D: { i: R.D.i + off, p: R.D.p }, T1: (R.C.p + R.D.p) / 2, sl: R.sl, tr: R.tr, trig: tg };
    const base = C.btSim(f, G, atr, { mode: 'full', cost: 0.3 }); if (!base || base.open) continue;
    const T1 = G.T1, A = G.A.p, sl = G.sl, risk = T1 - sl, D0 = G.D.p;
    let E0 = Infinity; for (let j = G.D.i + 1; j < tg; j++) E0 = Math.min(E0, f[j].l);
    const V = {};
    for (const m of ['full', 'be', 'part', 'ptr']) V['e_' + m] = sim(f, tg, T1, sl, { E0, T1, A, mode: m });
    for (const x of [0.5, 0.75, 1, 1.25, 1.5, 2]) V['r' + x] = sim(f, tg, T1, sl, { fixed: T1 + x * risk, E0, T1, A });
    V.u2 = sim(f, tg, T1, sl, { fixed: 2 * T1 - A, E0, T1, A });
    V.d2 = sim(f, tg, T1, sl, { fixed: D0, E0, T1, A }); // TP at Ш2 (shift high)
    for (const x of [0.25, 0.5]) { const en = T1 - x * risk; V['dp' + x] = sim(f, tg, en, sl, { E0, T1, A, mode: 'full', cancel: D0 }); V['dpr' + x] = sim(f, tg, en, sl, { fixed: 2 * T1 - A, E0, T1, A, cancel: D0 }) }
    // wider SL
    // confirmation entries after touch of 1
    const conf = (fn) => { for (let j = tg; j < n && j <= tg + 60; j++) { const b = f[j]; if (b.l <= sl) return null; if (b.h >= D0) return null; if (fn(b, f[j - 1], j)) return j } return null };
    const cfs = { cf1: (b) => b.c > T1 && b.c > b.o, cf2: (b, p) => b.c > p.h && b.c > b.o, cf3: (b, p, j) => j > tg && b.c > b.o && (b.c - b.o) > 0.5 * (b.h - b.l) && b.l <= T1 + 0.25 * risk };
    for (const nm in cfs) { const j = conf(cfs[nm]); if (j == null) { V[nm] = { nofill: true }; V[nm + 'u'] = { nofill: true }; V[nm + 'p'] = { nofill: true }; continue }
      const en = f[j].c; V[nm] = sim(f, tg, en, sl, { mkt: j, E0, T1, A, mode: 'full' }); V[nm + 'p'] = sim(f, tg, en, sl, { mkt: j, E0, T1, A, mode: 'ptr' }); V[nm + 'u'] = sim(f, tg, en, sl, { mkt: j, fixed: 2 * T1 - A, E0, T1, A }) }
    V.wsl = sim(f, tg, T1, sl - 0.3 * aP, { E0, T1, A, mode: 'full' });
    let ft = null; try { ft = C.otFeat(wP, P, aP, wP.length, tf) } catch (e) { }
    let q = null; try { q = C.otQual(wP, P, aP, wP.length) } catch (e) { }
    const t = d[tg].t, h1 = lastClosed(S1, ms1, t), h4 = lastClosed(S4, ms4, t);
    const dk = Math.floor(t / 864e5), di = dyIdx.get(dk), pd = di > 0 ? DY[di - 1] : null, cd = di != null ? DY[di] : null;
    const ny = C.nyParts(new Date(t)); let atrAvg = 0, c = 0; for (let j = Math.max(0, tg - 100); j < tg; j++) if (AT[j]) { atrAvg += AT[j]; c++ }
    const e50 = C.ema(wP.map(x => x.c), 50), e200 = C.ema(wP.map(x => x.c), 200), L = wP.length - 1;
    out.push({ t, dir: sg, ses: C.btSes(t), hNY: +ny.h, mkt: (ny.wd === 'Sat' || (ny.wd === 'Fri' && +ny.h >= 17) || (ny.wd === 'Sun' && +ny.h < 18) || +ny.h === 17) ? 'closed' : 'open', wd: new Date(t).getUTCDay(), mdl: base.mdl, base: { R: base.R, res: base.res, hit: base.hit, rr0: base.rr0 }, V,
      x: { rr: (T1 - A) / risk, riskA: risk / aP, trA: P.tr / aP, mainA: P.main / aP, pblA: P.pbl / aP, tr_main: P.tr / P.main, tr_pbl: P.tr / P.pbl, pbl_main: P.pbl / P.main, run: P.run, ret: P.ret,
        pbBars: tg - G.D.i, trBars: G.D.i - G.C.i, mainBars: G.B.i - G.A.i, setupBars: tg - G.A.i, volReg: aP / (atrAvg / Math.max(1, c)),
        e50: e50[L] != null ? sgn(wP[L].c - e50[L]) : 0, e50s: e50[L - 10] != null ? sgn(e50[L] - e50[L - 10]) : 0, e200: e200[L] != null ? sgn(wP[L].c - e200[L]) : 0,
        h1: h1 && h1.e != null ? sg * sgn(h1.c - h1.e) : 0, h1s: h1 && h1.es != null ? sg * sgn(h1.es) : 0, h4: h4 && h4.e != null ? sg * sgn(h4.c - h4.e) : 0, h4s: h4 && h4.es != null ? sg * sgn(h4.es) : 0,
        pday: pd ? sg * sgn(pd.c - pd.o) : 0, dayOpen: cd ? sg * sgn(sg * T1 - cd.o) : 0, ...(ft || {}), dispN: q && q.dispN, pbqN: q && q.pbqN, volR: q && q.volR, bodyR: q && q.bodyR, fvgN: q && q.fvgN, zoneN: q && q.zone && q.zone.n } });
  }
}
out.sort((a, b) => a.t - b.t);
fs.writeFileSync(require('path').join(DATA, 'trades_' + tf + '.json'), JSON.stringify(out));
console.log(tf, 'bars', n, 'trades', out.length, 'late', late, 'sec', ((Date.now() - t0) / 1000).toFixed(0));
