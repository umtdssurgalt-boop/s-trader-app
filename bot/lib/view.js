// S Trader аппын самбаруудын чиглэлийн тооцоог (index.html) ботод яг тэр чигээр нь ажиллуулна — код давхардахгүй:
//   • "⭐ OT нөхцөл" самбарын 5 нөхцөл (ocCalc)      • Өнөөдрийн чиглэл (dayCalc)
//   • Олон цагийн чиглэл (brTfDir, 1ө·4ц·15м·1м)      • Scalp чиглэл (scTF + scAll)
// Ялгаа: ботод AMD, суурь (макро) шинжилгээний хувийн тохиргоо, мэдээ байхгүй тул эдгээр хүчин зүйлийг тооцохгүй.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOTS = ['analyze', 'ocCalc', 'dayCalc', 'brTfDir', 'brSpan', 'scTF', 'scAll', 'SC', 'SC_K', 'sigP'];
// Аппын DOM / сүлжээ / хэрэглэгчийн тохиргоотой хэсгийг орлуулна
const STUBS = `let tf='',last=null,CUR=null,NOW=0;const MTFA={},AMDS=[];
class Date extends RealDate{constructor(...a){a.length?super(...a):super(NOW)}static now(){return NOW}}
const localStorage={getItem:()=>null,setItem(){}},ocFind=()=>CUR,allNews=()=>[],fundCalc=()=>{throw new Error('макро өгөгдөлгүй')},fd3=()=>null;\n`;
const STUBBED = new Set(['tf', 'last', 'MTFA', 'AMDS', 'ocFind', 'allNews', 'fundCalc', 'fd3', 'NV', 'SEL', 'NOTIF', '$', 'draw', 'render', 'notify', 'load', 'run', 'show', 'seenBO', 'checkBreakouts', 'bookAlerts', 'tv', 'tvWidget', 'otCele', 'celeSound', 'NEWS_FIXED', 'TT']);

// index.html-ийн дээд түвшний зарлалуудаас ROOTS болон тэдгээрийн хэрэглэдэг бүхнийг цуглуулна.
function collect(src) {
  const lines = src.split('\n'), at = new Map();
  lines.forEach((l, i) => {
    let m = /^(?:async )?function ([\w$]+)\(/.exec(l); if (m && !at.has(m[1])) at.set(m[1], i);
    if (/^(?:const|let) /.test(l)) for (const q of l.matchAll(/(?:^(?:const|let) |[,;]\s*(?:const |let )?)([A-Za-z_$][\w$]*)=(?![=>])/g)) if (!at.has(q[1])) at.set(q[1], i);
  });
  const chunk = i => {                                             // зарлал бүтэн болох хүртэл мөр нэмнэ
    for (let j = i; j < Math.min(lines.length, i + 400); j++) { const s = lines.slice(i, j + 1).join('\n'); try { new vm.Script(s); return s } catch (e) { if (!(e instanceof SyntaxError)) throw e } }
    throw new Error('index.html: зарлалын төгсгөл олдсонгүй (мөр ' + (i + 1) + ')');
  };
  const got = new Map(), q = [...ROOTS];
  while (q.length) {
    const n = q.pop(); if (STUBBED.has(n)) continue;
    const i = at.get(n); if (i == null) { if (ROOTS.includes(n)) throw new Error('index.html дотор олдсонгүй: ' + n); continue }
    if (got.has(i)) continue;
    const s = chunk(i); got.set(i, s);
    for (const w of new Set(s.match(/[A-Za-z_$][\w$]*/g))) if (at.has(w) && !got.has(at.get(w))) q.push(w);
  }
  return [...got].sort((a, b) => a[0] - b[0]);
}

const HOOK = `;({
  set(k,d){MTFA[k]=d?analyze(d):undefined},
  now(t){NOW=t;tf='1m';last=MTFA['1m']||null},
  scalp(D){SC.R={};for(const k of SC_K)if(D[k]){const R=scTF(k,D[k]);if(R)SC.R[k]=R}return scAll()},
  oc(k,s,span){CUR={k,a:MTFA[k],R:{dir:s,span}};const X=ocCalc();CUR=null;return X},
  day:dayCalc,tfDir:brTfDir,span:brSpan})`;
const TFMS = { '1m': 6e4, '5m': 3e5, '15m': 9e5, '30m': 18e5, '1h': 36e5, '4h': 144e5, '1d': 864e5 };
const TFS = Object.keys(TFMS), N = 500;                              // аппын адил хүрээ бүр сүүлийн 500 лаа
const MTFW = { '1d': 16, '4h': 16, '15m': 12, '1m': 6 };             // "MTF confluence" самбарын жин
const sg = v => v > 0 ? 1 : v < 0 ? -1 : 0;

// T агшинд хаагдсан лаанууд + жижиг хүрээнээс бүтээсэн нээлттэй (бүрэлдэж буй) лаа. T-ээс хойших мэдээлэл орохгүй.
function lastBefore(a, ms, T) { let l = 0, r = a.length; while (l < r) { const m = (l + r) >> 1; if (a[m].t + ms <= T) l = m + 1; else r = m } return l }
function frame(B, k, T) {
  const a = B[k], ms = TFMS[k]; if (!a || !a.length) return null;
  const n = lastBefore(a, ms, T), d = a.slice(Math.max(0, n - N), n); if (d.length < 80) return null;
  const ph = d[d.length - 1].t % ms, st = Math.floor((T - ph) / ms) * ms + ph; if (st <= d[d.length - 1].t || st >= T) return d;
  let f = null, from = st;
  for (const q of TFS.slice(0, TFS.indexOf(k)).reverse()) {
    const b = B[q]; if (!b || !b.length || b[0].t > from) continue;
    for (let i = lastBefore(b, 1, from), e = lastBefore(b, TFMS[q], T); i < e; i++) {
      const x = b[i]; if (x.t < from) continue;
      if (!f) f = { ...x, t: st, v: x.v || 0 }; else { f.h = Math.max(f.h, x.h); f.l = Math.min(f.l, x.l); f.c = x.c; f.v += x.v || 0 }
      from = x.t + TFMS[q];
    }
  }
  return f ? [...d, f] : d;
}

function loadView(htmlPath) {
  const src = fs.readFileSync(htmlPath || path.join(__dirname, '..', '..', 'index.html'), 'utf8');
  const code = STUBS + collect(src).map(x => x[1]).join('\n') + HOOK;
  const V = vm.runInNewContext(code, { RealDate: Date, Math, Intl, console, document: { getElementById: () => null }, setInterval() { }, setTimeout() { }, window: {} });
  // B = { '1m': лаа[], …, '1d': лаа[] } (хаагдсан). Нэг агшинд олон entry шалгахад дахин тооцохгүй.
  let B = null, T0 = null, M = null; const sig = {}, D = {};
  function at(bars, T) {
    if (bars === B && T === T0) return M;
    B = bars; T0 = T; V.now(T);
    for (const k of TFS) {
      const d = frame(bars, k, T), l = d && d[d.length - 1], s = d ? [d[0].t, l.t, l.o, l.h, l.l, l.c, d.length].join() : '';
      if (s !== sig[k]) { V.set(k, d); sig[k] = s; D[k] = d }
    }
    V.now(T);
    const day = V.day(), X = V.scalp(D); let w = 0, v = 0;
    for (const k in MTFW) { const q = V.tfDir(k); if (q) { w += MTFW[k]; v += MTFW[k] * q.v } }
    const m = w ? v / w : null;
    return M = {
      day: day ? { s: day.st, p: day.p } : null,
      mtf: w >= 32 ? { s: Math.abs(m) > 0.2 ? sg(m) : 0, p: (m + 1) / 2 } : null,   // 1ө, 4ц хоёулаа байж л тооцно
      scalp: X ? { s: X.st, p: X.p } : null,
    };
  }
  // 5 нөхцөл: k = хүрээ, s = чиглэл, tC / tD = шилжүүлэгчийн эхлэл, төгсгөлийн цаг. at()-ийн дараа дуудна.
  function cond(k, s, tC, tD) {
    const H = { '1m': 9e5, '5m': 36e5, '15m': 144e5, '30m': 144e5, '1h': 864e5, '4h': 864e5 }[k];
    const X = V.oc(k, s, H ? Math.max(0, Math.floor(tD / H) - Math.floor(tC / H)) : null);
    return X && { ok: X.ok, tot: X.tot, pct: X.tot ? X.ok / X.tot * 100 : 0, I: X.I.map(i => ({ n: i.n, ok: i.ok, v: i.v })) };
  }
  return { at, cond };
}
module.exports = { loadView, frame };
