// S Trader апп (index.html)-аас OT шинжилгээний функцуудыг шууд уншиж ачаална.
// Ингэснээр бот болон backtest нь аппын яг ижил дүрмийг ашиглана (код давхардахгүй).
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const NAMES = ['NYTZ', 'nyParts', 'HTFM', 'ema', 'atrAdx', 'pivN', 'zzATR', 'zzIdx', 'negD',
  'htfCandles', 'otTP', 'otMdl', 'otCore', 'otCore0', 'otQual', 'otFeat', 'otSnap', 'shCore0',
  'btMdl', 'btSes', 'btSim', 'btScan', 'btStats', 'etDate', 'NEWS_FIXED', 'seTurn', 'seOf'];

// "function NAME(" эсвэл "const NAME=" -ээс эхлэн хаалт тэнцэх хүртэл таслан авна
function grab(src, name) {
  const re = new RegExp('(^|[;}\\n])\\s*((?:async )?function ' + name + '\\(|const ' + name + '=)', 'm');
  const m = re.exec(src);
  if (!m) throw new Error('index.html дотор олдсонгүй: ' + name);
  const start = m.index + m[0].indexOf(m[2]);
  const isFn = m[2].includes('function');
  let depth = 0, seen = false, q = null;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (q) { if (c === '\\') { i++; continue } if (c === q) q = null; continue }
    if (c === "'" || c === '"') { q = c; continue }
    if (c === '{' || c === '(' || c === '[') { depth++; seen = true }
    else if (c === '}' || c === ')' || c === ']') {
      depth--;
      if (isFn && depth === 0 && c === '}' && seen && src.slice(start, i).includes('{')) {
        // function биеийн төгсгөл: параметрийн ( ) биш, { } хаагдсан
        const body = src.slice(start, i + 1);
        if (/\)\s*\{/.test(body)) return body;
      }
    } else if (!isFn && depth === 0 && (c === ';' || c === '\n') && seen) return src.slice(start, i) + ';';
    else if (!isFn && depth === 0 && c === ';') return src.slice(start, i) + ';';
  }
  throw new Error('Төгсгөл олдсонгүй: ' + name);
}

function loadCore(htmlPath) {
  const file = htmlPath || path.join(__dirname, '..', '..', 'index.html');
  const src = fs.readFileSync(file, 'utf8');
  const pre = "const TFMS={'1m':6e4,'5m':3e5,'15m':9e5,'30m':18e5,'1h':36e5,'4h':144e5,'1d':864e5};\n";
  const code = pre + NAMES.map(n => grab(src, n)).join('\n') + '\n;({' + NAMES.join(',') + ',TFMS})';
  return vm.runInNewContext(code, { Math, Date, Intl, Array, Set, Map, JSON, Number, Object, Infinity, isNaN, setTimeout, Promise, console });
}

module.exports = { loadCore };
