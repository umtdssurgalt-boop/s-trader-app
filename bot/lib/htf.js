// S Trader — шилжүүлэгч хөдөлгөөн том цагийн лааг (1м→15м, 5м→1ц, 15м/30м→4ц, 1ц→1өдөр) дамнасан эсэх мэдээлэл.
// BUY: дамнасан том лаанууд ногоон → ногоон, SELL: улаан → улаан байвал "зөв дамнасан" (хэрэглэгч 2026-12-21).
'use strict';
const TFL = { '15m': '15м', '1h': '1ц', '4h': '4ц', '1d': '1өдөр' };
const hm = t => new Date(t).toLocaleTimeString('mn-MN', { timeZone: 'Asia/Ulaanbaatar', hour: '2-digit', minute: '2-digit', hour12: false });
const htfMs = (C, tf) => { const H = C.HTFM[tf]; return H ? C.TFMS[H] : 0 };

// d = жинхэнэ (урвуулаагүй) лаа. tC / tD = шилжүүлэгчийн эхлэл / төгсгөлийн лааны цаг, tE = оролтын лааны цаг (эсвэл null).
// Өнгийг tE хүртэлх лаагаар тооцно (ирээдүйн лаа ашиглахгүй).
function info(C, d, tf, dir, tC, tD, tE) {
  const H = C.HTFM[tf], ms = htfMs(C, tf); if (!H) return null;
  const upto = tE != null ? tE : Infinity, X = C.htfCandles(d.filter(b => b.t <= upto), tf);
  const fl = t => Math.floor(t / ms) * ms, a = fl(tC), z = fl(tD);
  const L = X.filter(c => c.t >= a && c.t <= z).map(c => ({ t: c.t, s: c.c > c.o ? 1 : c.c < c.o ? -1 : 0 }));
  if (!L.length) return null;
  const cross = L.length > 1, at = tE != null ? tE : d[d.length - 1].t + C.TFMS[tf];
  return { H, cross, ok: cross && L.every(c => c.s === dir), L: L.slice(-4), end: fl(at) + ms, same: fl(at) === z };
}
function text(I, dir) {
  if (!I) return '';
  const nm = TFL[I.H] || I.H, ic = s => s > 0 ? '🟢' : s < 0 ? '🔴' : '⚪', want = dir > 0 ? 'ногоон-ногоон' : 'улаан-улаан';
  const seq = I.L.map(c => `${I.H === '1d' ? '' : hm(c.t) + ' '}${ic(c.s)}`).join(' → ');
  return `🕯 Том цаг (${nm}): ` + (!I.cross ? `❌ шилжүүлэгч лаа дамнаагүй (${seq})` : I.ok ? `✅ ${want} дамнаж шилжсэн (${seq})` : `⚠️ дамнасан ч ${want} биш (${seq})`);
}
const endText = (I, now) => {
  if (!I) return '';
  const m = Math.round((I.end - now) / 6e4), nm = TFL[I.H] || I.H;
  return m > 0 ? `⏰ ${nm} лаа ${hm(I.end)} УБ цагт хаагдана (${m} мин үлдсэн) — арилжааг түүнээс өмнө дуусга` : `⏰ ${nm} лаа ${hm(I.end)} УБ цагт хаагдсан — эсрэг хөдөлж болзошгүй, болгоомжил`;
};
module.exports = { info, text, endText, htfMs, hm, TFL };
