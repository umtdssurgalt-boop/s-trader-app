// S Trader — entry шүүлтүүр (хэрэглэгч 2026-12-22). Telegram signal болон paper арилжаа ижил шийдвэр гаргана. Гурвуулаа хангагдвал л орно:
//   1) шилжүүлэгч богино биш, эхлэлийн entry-д FILTER_SE_SHIFT=off бол шалгахгүй (шилжүүлэгч ÷ үндсэн хөдөлгөөн ≥ FILTER_SHIFT)
//   2) "⭐ OT нөхцөл" самбарын 5 нөхцөлийн ≥ FILTER_COND % (75% → 5-аас 4). Шилжүүлэгчийн эхэнд entry-д шалгахгүй (FILTER_SE_COND, хэрэглэгч 2026-12-22)
//   3) өдрийн, олон цагийн, scalp чиглэл entry-ийн талд
// Зөвхөн шилжүүлэгчийн эхэнд entry-д нэмж (хэрэглэгч 2026-12-22):
//   4) Лондон, Нью-Йоркийн идэвхтэй цаг (FILTER_SE_KZ, Нью-Йоркийн цагаар)
//   5) 1ц, 4ц-ийн чиглэл (EMA50-ийн сүүлийн 5 хаагдсан лааны налуу) хоёулаа entry-ийн талд (FILTER_SE_HTF)
'use strict';
const { loadView } = require('./view');
const VTFS = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'];
const off = v => /^(0|off|false|no)$/i.test(String(v == null ? '' : v).trim());
const num = (v, d) => v != null && String(v).trim() !== '' && !isNaN(+v) ? +v : d;

const KZ = '2-5,7-11';                                              // Лондон 02–05, Нью-Йорк 07–11 (NY цаг)
const kzOf = v => {
  if (off(v) && String(v == null ? '' : v).trim()) return [];
  const p = s => String(s).split(',').map(x => /^\s*(\d{1,2})\s*-\s*(\d{1,2})\s*$/.exec(x)).filter(m => m && +m[1] < +m[2] && +m[2] <= 24).map(m => [+m[1], +m[2]]);
  const a = p(v || ''); return a.length ? a : p(KZ);
};
const nyH = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', hourCycle: 'h23' });
const hourNY = t => +nyH.format(t);
const p2 = x => String(x).padStart(2, '0');
// NY цагийн завсрыг тухайн өдрийн УБ цагаар бичнэ (зун, өвлийн цаг өөр)
function kzUB(kz, t) {
  const d = (+new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Ulaanbaatar', hour: '2-digit', hourCycle: 'h23' }).format(t) - hourNY(t) + 24) % 24;
  return kz.map(([a, b]) => `${p2((a + d) % 24)}:00–${p2((b + d) % 24 || 24)}:00`).join(', ');
}
// T агшинд хаагдсан лаагаар EMA50-ийн 5 лааны налуу: 1 өсөх, −1 буурах, null өгөгдөл хүрэхгүй
function slope(a, ms, T) {
  if (!a) return null;
  let n = a.length; while (n && a[n - 1].t + ms > T) n--;
  if (n < 80) return null;
  let e = a[0].c, p = e; for (let i = 1; i < n; i++) { e += (a[i].c - e) * 2 / 51; if (i === n - 6) p = e }
  return Math.sign(e - p);
}

function cfgFrom(env) {
  return { on: !off(env.FILTER), shift: num(env.FILTER_SHIFT, 1.2), se: !off(env.FILTER_SE_SHIFT), kz: kzOf(env.FILTER_SE_KZ), htf: !(off(env.FILTER_SE_HTF) && env.FILTER_SE_HTF), cond: num(env.FILTER_COND, 75), seCond: num(env.FILTER_SE_COND, 0),
    dir: ['strict', 'soft', 'off'].includes(String(env.FILTER_DIR || '').trim().toLowerCase()) ? String(env.FILTER_DIR).trim().toLowerCase() : off(env.FILTER_DIR) && env.FILTER_DIR ? 'off' : 'strict' };
}
const DN = { day: 'Өдөр', mtf: 'Олон цаг', scalp: 'Scalp' };
const ar = s => s > 0 ? '▲' : s < 0 ? '▼' : '◆';

// bars() → { '1m': [...], …, '1d': [...] } хаагдсан лаа (бүх 7 хүрээ)
function make(cfg, bars) {
  let V = null;
  // q: { tf, s, T, tC, tD, tr, main, start } — T = шийдвэр гаргах агшин (түүнээс хойших лаа ашиглахгүй), start = шилжүүлэгчийн эхэнд entry
  return function check(q) {
    V = V || loadView();
    const M = V.at(bars(), q.T), c = V.cond(q.tf, q.s, q.tC, q.tD), len = q.tr / q.main, why = [], need = q.start ? cfg.seCond : cfg.cond;
    const D = Object.keys(DN).map(k => ({ k, s: M[k] ? M[k].s : null, p: M[k] ? M[k].p : null }));
    if (cfg.shift > 0 && (cfg.se || !q.start) && len < cfg.shift) why.push(`шилжүүлэгч богино (${len.toFixed(2)}× < ${cfg.shift}×)`);
    if (need > 0 && (!c || c.tot < 4 || c.pct < need)) why.push(`нөхцөл ${c ? `${c.ok}/${c.tot}` : '—'} < ${need}%`);
    if (cfg.dir !== 'off') for (const x of D) if (x.s == null || (cfg.dir === 'soft' ? x.s === -q.s : x.s !== q.s)) why.push(`${DN[x.k]} чиглэл ${x.s == null ? 'өгөгдөлгүй' : x.s ? 'эсрэг' : 'тодорхойгүй'}`);
    let hw = false; const H = [];
    if (q.start) {
      if (cfg.kz.length) { const h = hourNY(q.T - 1); if (!cfg.kz.some(([a, b]) => h >= a && h < b)) why.push(`Лондон / Нью-Йоркийн идэвхтэй цаг биш (УБ ${kzUB(cfg.kz, q.T)})`) }
      if (cfg.htf) for (const [k, ms, n] of [['1h', 36e5, '1ц'], ['4h', 144e5, '4ц']]) {
        const s = slope(bars()[k], ms, q.T); H.push({ n, s }); if (s == null) hw = true;
        if (s !== q.s) why.push(`${n} чиглэл ${s == null ? 'өгөгдөлгүй' : s ? 'эсрэг' : 'тодорхойгүй'}`);
      }
    }
    return { ok: !why.length, why, len, c, D, info: !(need > 0), H, wait: hw || (need > 0 && (!c || c.tot < 4)) || (cfg.dir !== 'off' && D.some(x => x.s == null)) };
  };
}
function text(F) {
  const pc = x => x.p == null ? '' : ` ${Math.round((x.s < 0 || (!x.s && x.p < 0.5) ? 1 - x.p : x.p) * 100)}%`;
  return `🧭 Чиглэл: ${F.D.map(x => `${DN[x.k]} ${x.s == null ? '—' : ar(x.s)}${pc(x)}`).join(' · ')}\n` +
    (F.H && F.H.length ? `⏫ Том цаг (EMA50): ${F.H.map(x => `${x.n} ${x.s == null ? '—' : ar(x.s)}`).join(' · ')}\n` : '') +
    (F.c ? `⭐ OT нөхцөл <b>${F.c.ok}/${F.c.tot}</b>${F.info ? ' (мэдээлэл, шүүлтэд ороогүй)' : ''}: ${F.c.I.map(i => `${i.ok ? '✓' : i.ok === false ? '✗' : '·'} ${i.n}`).join(' · ')}\n` : '') +
    `📏 Шилжүүлэгч = үндсэн хөдөлгөөний ${F.len.toFixed(2)}×`;
}
module.exports = { kzUB, cfgFrom, make, text, VTFS };
