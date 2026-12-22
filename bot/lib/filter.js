// S Trader — entry шүүлтүүр (хэрэглэгч 2026-12-22). Telegram signal болон paper арилжаа ижил шийдвэр гаргана. Гурвуулаа хангагдвал л орно:
//   1) шилжүүлэгч богино биш, эхлэлийн entry-д FILTER_SE_SHIFT=off бол шалгахгүй (шилжүүлэгч ÷ үндсэн хөдөлгөөн ≥ FILTER_SHIFT)
//   2) "⭐ OT нөхцөл" самбарын 5 нөхцөлийн ≥ FILTER_COND % (75% → 5-аас 4)
//   3) өдрийн, олон цагийн, scalp чиглэл entry-ийн талд
'use strict';
const { loadView } = require('./view');
const VTFS = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'];
const off = v => /^(0|off|false|no)$/i.test(String(v == null ? '' : v).trim());
const num = (v, d) => v != null && String(v).trim() !== '' && !isNaN(+v) ? +v : d;

function cfgFrom(env) {
  return { on: !off(env.FILTER), shift: num(env.FILTER_SHIFT, 1.2), se: !off(env.FILTER_SE_SHIFT), cond: num(env.FILTER_COND, 75),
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
    const M = V.at(bars(), q.T), c = V.cond(q.tf, q.s, q.tC, q.tD), len = q.tr / q.main, why = [];
    const D = Object.keys(DN).map(k => ({ k, s: M[k] ? M[k].s : null, p: M[k] ? M[k].p : null }));
    if (cfg.shift > 0 && (cfg.se || !q.start) && len < cfg.shift) why.push(`шилжүүлэгч богино (${len.toFixed(2)}× < ${cfg.shift}×)`);
    if (cfg.cond > 0 && (!c || c.tot < 4 || c.pct < cfg.cond)) why.push(`нөхцөл ${c ? `${c.ok}/${c.tot}` : '—'} < ${cfg.cond}%`);
    if (cfg.dir !== 'off') for (const x of D) if (x.s == null || (cfg.dir === 'soft' ? x.s === -q.s : x.s !== q.s)) why.push(`${DN[x.k]} чиглэл ${x.s == null ? 'өгөгдөлгүй' : x.s ? 'эсрэг' : 'тодорхойгүй'}`);
    return { ok: !why.length, why, len, c, D, wait: !c || c.tot < 4 || (cfg.dir !== 'off' && D.some(x => x.s == null)) };
  };
}
function text(F) {
  const pc = x => x.p == null ? '' : ` ${Math.round((x.s < 0 || (!x.s && x.p < 0.5) ? 1 - x.p : x.p) * 100)}%`;
  return `🧭 Чиглэл: ${F.D.map(x => `${DN[x.k]} ${x.s == null ? '—' : ar(x.s)}${pc(x)}`).join(' · ')}\n` +
    (F.c ? `⭐ OT нөхцөл <b>${F.c.ok}/${F.c.tot}</b>: ${F.c.I.map(i => `${i.ok ? '✓' : i.ok === false ? '✗' : '·'} ${i.n}`).join(' · ')}\n` : '') +
    `📏 Шилжүүлэгч = үндсэн хөдөлгөөний ${F.len.toFixed(2)}×`;
}
module.exports = { cfgFrom, make, text, VTFS };
