// S Trader — entry шүүлтүүр (хэрэглэгч 2026-12-22). Telegram signal болон paper арилжаа ижил шийдвэр гаргана. Гурвуулаа хангагдвал л орно:
//   1) шилжүүлэгч богино биш (шилжүүлэгч ÷ үндсэн хөдөлгөөн ≥ FILTER_SHIFT). A+ Setup-д ч шалгана (хэрэглэгч 2026-12-30; FILTER_SE_SHIFT=off бол шалгахгүй)
//   2) "⭐ OT нөхцөл" самбарын 5 нөхцөлийн ≥ FILTER_COND % (75% → 5-аас 4). Шилжүүлэгчийн эхэнд entry-д шалгахгүй (FILTER_SE_COND, хэрэглэгч 2026-12-22)
//   3) олон цагийн, scalp чиглэл entry-ийн талд. Өдрийн чиглэлийг мэдээлэлд харуулах боловч шалгахгүй (хэрэглэгч 2026-12-24; FILTER_DAY=on бол шалгана)
// Зөвхөн OT Setup-д, FILTER_OT_COLOR-ийн хүрээнүүдэд (анхдагч 1m) нэмж (хэрэглэгч 2026-12-23):
//   шилжүүлэгч том цагийн лааг зөв өнгөөр дамнасан байх (BUY ногоон-ногоон, SELL улаан-улаан, lib/htf.js). OT эхэлж буй мэдээлэлд (q.pre) шалгахгүй.
//   Нэг бүтцийн 3 оролт (q.seq: энэ шилжүүлэгч дээр A+ Setup аль хэдийн нээгдсэн, хэрэглэгч 2026-12-23) бол мөн шалгахгүй
// Зөвхөн шилжүүлэгчийн эхэнд entry-д нэмж (хэрэглэгч 2026-12-22):
//   4) 1ц, 4ц-ийн чиглэл (EMA50-ийн сүүлийн 5 хаагдсан лааны налуу) хоёулаа entry-ийн талд (FILTER_SE_HTF)
//   Өмнөх өдрийн high/low-ийн liquidity авсны дараах эргэлт бол 3), 4)-ийг шалгахгүй (FILTER_SE_SWEEP)
//   5) сонголтоор: зөвшөөрөх цаг, Нью-Йоркийн цагаар (FILTER_SE_KZ, ж: 2-5,7-11 = Лондон, Нью-Йорк). Анхдагч = бүх цаг (хэрэглэгч 2026-12-22)
'use strict';
const { loadView } = require('./view');
const { loadCore } = require('./core');
const HT = require('./htf');
const VTFS = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'];
const on = v => /^(1|on|true|yes)$/i.test(String(v == null ? '' : v).trim());
const off = v => /^(0|off|false|no)$/i.test(String(v == null ? '' : v).trim());
const num = (v, d) => v != null && String(v).trim() !== '' && !isNaN(+v) ? +v : d;

const kzOf = v => String(v || '').split(',').map(x => /^\s*(\d{1,2})\s*-\s*(\d{1,2})\s*$/.exec(x)).filter(m => m && +m[1] < +m[2] && +m[2] <= 24).map(m => [+m[1], +m[2]]);
const nyH = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', hourCycle: 'h23' });
const hourNY = t => +nyH.format(t);
const p2 = x => String(x).padStart(2, '0');
// NY цагийн завсрыг тухайн өдрийн УБ цагаар бичнэ (зун, өвлийн цаг өөр)
function kzUB(kz, t) {
  const d = (+new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Ulaanbaatar', hour: '2-digit', hourCycle: 'h23' }).format(t) - hourNY(t) + 24) % 24;
  return kz.map(([a, b]) => `${p2((a + d) % 24)}:00–${p2((b + d) % 24 || 24)}:00`).join(', ');
}
// Шилжүүлэгчийн бүтцийн эхлэл (Ү0 эсвэл Ш0) өмнөх өдрийн low (BUY) / high (SELL)-ийг сүүдрээр шүүрдээд 3 лааны дотор буцаж хаагдсан эсэх.
// T-ээс хойших лаа ашиглахгүй. → { k: 'PDL' | 'PDH', p, t } эсвэл null
function swept(B, q) {
  const m = B['1m'], D = B['1d']; if (!m || !D) return null;
  for (const t of [q.tA, q.tC]) {
    const i = m.findIndex(b => b.t === t); if (i < 0) continue;
    let n = D.length; while (n && D[n - 1].t + 864e5 > t) n--;
    if (!n || t - D[n - 1].t > 5 * 864e5) continue;               // өмнөх өдрийн лаа алга
    const p = q.s > 0 ? D[n - 1].l : D[n - 1].h, x = m[i];
    if (!(q.s > 0 ? x.l < p : x.h > p)) continue;
    if (m.slice(i, i + 3).some(b => b.t < q.T && (q.s > 0 ? b.c > p : b.c < p))) return { k: q.s > 0 ? 'PDL' : 'PDH', p, t };
  }
  return null;
}
// T агшинд хаагдсан лаагаар EMA50-ийн 5 лааны налуу: 1 өсөх, −1 буурах, null өгөгдөл хүрэхгүй
function slope(a, ms, T) {
  if (!a) return null;
  let n = a.length; while (n && a[n - 1].t + ms > T) n--;
  if (n < 80) return null;
  let e = a[0].c, p = e; for (let i = 1; i < n; i++) { e += (a[i].c - e) * 2 / 51; if (i === n - 6) p = e }
  return Math.sign(e - p);
}

// Шилжүүлэгчийн дамнасан том цагийн лаануудын өнгө, T-ээс өмнө хаагдсан лаагаар (оролтын лаа өөрөө орохгүй). null = өгөгдөл дутуу
function colour(C, B, q) {
  const d = B[q.tf], ms = C.TFMS[q.tf], H = HT.htfMs(C, q.tf); if (!d || !H) return null;
  const from = Math.floor(q.tC / H) * H;
  let n = d.length; while (n && d[n - 1].t + ms > q.T) n--;
  let i = n; while (i && d[i - 1].t >= from) i--;
  return n > i && d[i].t <= q.tC ? HT.info(C, d.slice(i, n), q.tf, q.s, q.tC, q.tD, null) : null;
}
const colOf = v => { const x = String(v == null ? '' : v).trim(); return !x ? ['1m'] : off(x) ? [] : x.split(',').map(k => k.trim()).filter(Boolean) };

function cfgFrom(env) {
  return { col: colOf(env.FILTER_OT_COLOR), on: !off(env.FILTER), shift: num(env.FILTER_SHIFT, 1.2), se: !off(env.FILTER_SE_SHIFT), day: on(env.FILTER_DAY), kz: kzOf(env.FILTER_SE_KZ), htf: !(off(env.FILTER_SE_HTF) && env.FILTER_SE_HTF), sweep: !(off(env.FILTER_SE_SWEEP) && env.FILTER_SE_SWEEP), cond: num(env.FILTER_COND, 75), seCond: num(env.FILTER_SE_COND, 0),
    dir: ['strict', 'soft', 'off'].includes(String(env.FILTER_DIR || '').trim().toLowerCase()) ? String(env.FILTER_DIR).trim().toLowerCase() : off(env.FILTER_DIR) && env.FILTER_DIR ? 'off' : 'strict' };
}
const DN = { day: 'Өдөр', mtf: 'Олон цаг', scalp: 'Scalp' };
const ar = s => s > 0 ? '▲' : s < 0 ? '▼' : '◆';

// bars() → { '1m': [...], …, '1d': [...] } хаагдсан лаа (бүх 7 хүрээ)
function make(cfg, bars) {
  let V = null, C = null;
  // q: { tf, s, T, tC, tD, tr, main, start } — T = шийдвэр гаргах агшин (түүнээс хойших лаа ашиглахгүй), start = шилжүүлэгчийн эхэнд entry, pre = зөвхөн мэдээлэл (өнгө шалгахгүй)
  return function check(q) {
    V = V || loadView();
    const M = V.at(bars(), q.T), c = V.cond(q.tf, q.s, q.tC, q.tD), len = q.tr / q.main, why = [], need = q.start ? cfg.seCond : cfg.cond, use = x => cfg.day || x.k !== 'day';
    const D = Object.keys(DN).map(k => ({ k, s: M[k] ? M[k].s : null, p: M[k] ? M[k].p : null }));
    if (cfg.shift > 0 && (cfg.se || !q.start) && len < cfg.shift) why.push(`шилжүүлэгч богино (${len.toFixed(2)}× < ${cfg.shift}×)`);
    if (need > 0 && (!c || c.tot < 4 || c.pct < need)) why.push(`нөхцөл ${c ? `${c.ok}/${c.tot}` : '—'} < ${need}%`);
    // Өмнөх өдрийн liquidity авсны дараах эргэлт (хэрэглэгч 2026-12-22): чиглэлийн шүүлтүүр хамаарахгүй, шилжүүлэгчийн урт хэвээр
    const sw = q.start && cfg.sweep ? swept(bars(), q) : null;
    if (cfg.dir !== 'off' && !sw) for (const x of D.filter(use)) if (x.s == null || (cfg.dir === 'soft' ? x.s === -q.s : x.s !== q.s)) why.push(`${DN[x.k]} чиглэл ${x.s == null ? 'өгөгдөлгүй' : x.s ? 'эсрэг' : 'тодорхойгүй'}`);
    let hw = false, col; const H = [];
    if (!q.start && !q.pre && !q.seq && cfg.col.includes(q.tf)) {
      col = colour(C = C || loadCore(), bars(), q);
      if (!col) { hw = true; why.push('том цагийн лааны өгөгдөл дутуу') }
      else if (!col.ok) why.push(col.cross ? `том цагийн лааны өнгө ${q.s > 0 ? 'ногоон-ногоон' : 'улаан-улаан'} биш` : 'шилжүүлэгч том цагийн лаа дамнаагүй');
    }
    if (q.start) {
      if (cfg.kz.length) { const h = hourNY(q.T - 1); if (!cfg.kz.some(([a, b]) => h >= a && h < b)) why.push(`зөвшөөрсөн цаг биш (УБ ${kzUB(cfg.kz, q.T)})`) }
      if (cfg.htf) for (const [k, ms, n] of [['1h', 36e5, '1ц'], ['4h', 144e5, '4ц']]) {
        const s = slope(bars()[k], ms, q.T); H.push({ n, s }); if (sw) continue; if (s == null) hw = true;
        if (s !== q.s) why.push(`${n} чиглэл ${s == null ? 'өгөгдөлгүй' : s ? 'эсрэг' : 'тодорхойгүй'}`);
      }
    }
    return { ok: !why.length, why, len, c, D, col, info: !(need > 0), H, sw, wait: hw || (need > 0 && (!c || c.tot < 4)) || (cfg.dir !== 'off' && !sw && D.some(x => use(x) && x.s == null)) };
  };
}
function text(F) {
  const pc = x => x.p == null ? '' : ` ${Math.round((x.s < 0 || (!x.s && x.p < 0.5) ? 1 - x.p : x.p) * 100)}%`;
  return (F.sw ? `💧 <b>${F.sw.k} liquidity авсны дараах эргэлт</b> (өмнөх өдрийн ${F.sw.k === 'PDL' ? 'low' : 'high'} ${F.sw.p.toFixed(2)}) — чиглэлийн шүүлтүүр хамаарахгүй\n` : '') +
    `🧭 Чиглэл: ${F.D.map(x => `${DN[x.k]} ${x.s == null ? '—' : ar(x.s)}${pc(x)}`).join(' · ')}\n` +
    (F.H && F.H.length ? `⏫ Том цаг (EMA50): ${F.H.map(x => `${x.n} ${x.s == null ? '—' : ar(x.s)}`).join(' · ')}\n` : '') +
    (F.c ? `⭐ OT нөхцөл <b>${F.c.ok}/${F.c.tot}</b>${F.info ? ' (мэдээлэл, шүүлтэд ороогүй)' : ''}: ${F.c.I.map(i => `${i.ok ? '✓' : i.ok === false ? '✗' : '·'} ${i.n}`).join(' · ')}\n` : '') +
    `📏 Шилжүүлэгч = үндсэн хөдөлгөөний ${F.len.toFixed(2)}×`;
}
module.exports = { colour, swept, kzUB, cfgFrom, make, text, VTFS };
