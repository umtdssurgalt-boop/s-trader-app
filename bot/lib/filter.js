// S Trader — entry шүүлтүүр (хэрэглэгч 2026-12-22). Telegram signal болон paper арилжаа ижил шийдвэр гаргана. Гурвуулаа хангагдвал л орно:
//   1) шилжүүлэгч богино биш, эхлэлийн entry-д FILTER_SE_SHIFT=off бол шалгахгүй (шилжүүлэгч ÷ үндсэн хөдөлгөөн ≥ FILTER_SHIFT)
//   2) "⭐ OT нөхцөл" самбарын 5 нөхцөлийн ≥ FILTER_COND % (75% → 5-аас 4). Шилжүүлэгчийн эхэнд entry-д шалгахгүй (FILTER_SE_COND, хэрэглэгч 2026-12-22)
//   3) OT entry: өдрийн, олон цагийн, scalp чиглэл entry-ийн талд. Шилжүүлэгчийн эхэнд entry: зөвхөн scalp (FILTER_SE_DIR, хэрэглэгч 2026-12-23)
// Зөвхөн шилжүүлэгчийн эхэнд entry-д нэмж:
//   4) сонголтоор: 1ц, 4ц-ийн чиглэл (EMA50-ийн сүүлийн 5 хаагдсан лааны налуу) хоёулаа entry-ийн талд (FILTER_SE_HTF=on). Анхдагч = шалгахгүй (хэрэглэгч 2026-12-23)
//   Өмнөх өдрийн high/low-ийн liquidity авсны дараах эргэлт бол 3), 4)-ийг шалгахгүй (FILTER_SE_SWEEP)
//   5) сонголтоор: зөвшөөрөх цаг, Нью-Йоркийн цагаар (FILTER_SE_KZ, ж: 2-5,7-11 = Лондон, Нью-Йорк). Анхдагч = бүх цаг (хэрэглэгч 2026-12-22)
'use strict';
const { loadView } = require('./view');
const VTFS = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'];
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

function cfgFrom(env) {
  return { on: !off(env.FILTER), shift: num(env.FILTER_SHIFT, 1.2), se: !off(env.FILTER_SE_SHIFT), kz: kzOf(env.FILTER_SE_KZ), htf: /^(1|on|true|yes)$/i.test(String(env.FILTER_SE_HTF || '').trim()), seDir: seDirOf(env.FILTER_SE_DIR), sweep: !(off(env.FILTER_SE_SWEEP) && env.FILTER_SE_SWEEP), cond: num(env.FILTER_COND, 75), seCond: num(env.FILTER_SE_COND, 0),
    dir: ['strict', 'soft', 'off'].includes(String(env.FILTER_DIR || '').trim().toLowerCase()) ? String(env.FILTER_DIR).trim().toLowerCase() : off(env.FILTER_DIR) && env.FILTER_DIR ? 'off' : 'strict' };
}
const DN = { day: 'Өдөр', mtf: 'Олон цаг', scalp: 'Scalp' };
const DK = Object.keys(DN);
// "scalp" эсвэл "day,mtf,scalp" — танигдахгүй бол анхдагч (scalp)
function seDirOf(v) { const a = String(v || '').toLowerCase().split(',').map(x => x.trim()); const k = DK.filter(x => a.includes(x)); return k.length ? k : ['scalp'] }
const ar = s => s > 0 ? '▲' : s < 0 ? '▼' : '◆';

// bars() → { '1m': [...], …, '1d': [...] } хаагдсан лаа (бүх 7 хүрээ)
function make(cfg, bars) {
  let V = null;
  // q: { tf, s, T, tC, tD, tr, main, start } — T = шийдвэр гаргах агшин (түүнээс хойших лаа ашиглахгүй), start = шилжүүлэгчийн эхэнд entry
  return function check(q) {
    V = V || loadView();
    const M = V.at(bars(), q.T), c = V.cond(q.tf, q.s, q.tC, q.tD), len = q.tr / q.main, why = [], need = q.start ? cfg.seCond : cfg.cond;
    const use = q.start ? cfg.seDir : DK, D = use.map(k => ({ k, s: M[k] ? M[k].s : null, p: M[k] ? M[k].p : null }));   // зөвхөн шалгадаг чиглэлүүд
    if (cfg.shift > 0 && (cfg.se || !q.start) && len < cfg.shift) why.push(`шилжүүлэгч богино (${len.toFixed(2)}× < ${cfg.shift}×)`);
    if (need > 0 && (!c || c.tot < 4 || c.pct < need)) why.push(`нөхцөл ${c ? `${c.ok}/${c.tot}` : '—'} < ${need}%`);
    // Өмнөх өдрийн liquidity авсны дараах эргэлт (хэрэглэгч 2026-12-22): чиглэлийн шүүлтүүр хамаарахгүй, шилжүүлэгчийн урт хэвээр
    const sw = q.start && cfg.sweep ? swept(bars(), q) : null;
    if (cfg.dir !== 'off' && !sw) for (const x of D) if (x.s == null || (cfg.dir === 'soft' ? x.s === -q.s : x.s !== q.s)) why.push(`${DN[x.k]} чиглэл ${x.s == null ? 'өгөгдөлгүй' : x.s ? 'эсрэг' : 'тодорхойгүй'}`);
    let hw = false; const H = [];
    if (q.start) {
      if (cfg.kz.length) { const h = hourNY(q.T - 1); if (!cfg.kz.some(([a, b]) => h >= a && h < b)) why.push(`зөвшөөрсөн цаг биш (УБ ${kzUB(cfg.kz, q.T)})`) }
      if (cfg.htf) for (const [k, ms, n] of [['1h', 36e5, '1ц'], ['4h', 144e5, '4ц']]) {
        const s = slope(bars()[k], ms, q.T); H.push({ n, s }); if (sw) continue; if (s == null) hw = true;
        if (s !== q.s) why.push(`${n} чиглэл ${s == null ? 'өгөгдөлгүй' : s ? 'эсрэг' : 'тодорхойгүй'}`);
      }
    }
    return { ok: !why.length, why, len, c, D, info: !(need > 0), H, sw, wait: hw || (need > 0 && (!c || c.tot < 4)) || (cfg.dir !== 'off' && !sw && D.some(x => x.s == null)) };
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
module.exports = { swept, kzUB, cfgFrom, make, text, VTFS };
