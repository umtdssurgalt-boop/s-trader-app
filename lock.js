/* ===== S Trader · нууц үгийн түгжээ (хөнгөн хамгаалалт) =====
 * Нууц үг тохируулах: lock-setup.html нээж, гарсан мөрийг доорх S_LOCK-д хуулж тавина.
 * S_LOCK хоосон ('pbkdf2$210000$4e3bd21c6390de5e4004d2763e8b888d$a72bfe15a1bb8c140204f0608a760f5eb986932cd13b5930fb68461a50780113') бол түгжээ унтраалттай.
 * Анхаар: repo нээлттэй тул энэ нь зөвхөн апп-ын нүүрийг хаадаг. Код, paper-data
 * зэргийг GitHub-аас шууд харах боломжтой хэвээр байна.
 * Формат: pbkdf2$<давталт>$<salt hex>$<hash hex>  (PBKDF2-SHA256, salt-тай)
 */
var S_LOCK = '';

(function(){
  var KEY = 'sTraderUnlock';
  var cfg = (S_LOCK || '').trim();
  var api = window.sLock = { on: !!cfg, lock: function(){} };
  if (!cfg) return;

  function hex(buf){ return Array.prototype.map.call(new Uint8Array(buf), function(b){ return ('0' + b.toString(16)).slice(-2); }).join(''); }
  function unhex(h){ var a = new Uint8Array(h.length / 2); for (var i = 0; i < a.length; i++) a[i] = parseInt(h.substr(i * 2, 2), 16); return a; }
  function derive(pw, saltHex, iter){
    var enc = new TextEncoder();
    return crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits'])
      .then(function(k){ return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unhex(saltHex), iterations: iter }, k, 256); })
      .then(hex);
  }
  var parts = cfg.split('$');
  var ok = parts.length === 4 && parts[0] === 'pbkdf2' && +parts[1] > 0;

  function unlocked(){ try { return localStorage.getItem(KEY) === cfg; } catch (e) { return false; } }
  var de = document.documentElement;

  api.lock = function(){ try { localStorage.removeItem(KEY); } catch (e) {} location.reload(); };

  function wireBtn(){
    var b = document.getElementById('lockBtn');
    if (b) { b.hidden = false; b.addEventListener('click', api.lock); }
  }

  if (unlocked()) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wireBtn); else wireBtn();
    return;
  }

  // Түгжээтэй: хуудасны агуулгыг нууна (body-ийн бусад хэсгийг харуулахгүй)
  de.classList.add('slk');
  var st = document.createElement('style');
  st.textContent =
    'html.slk body>*:not(#sLock){display:none!important}html.slk,html.slk body{overflow:hidden!important}' +
    '#sLock{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:20px;' +
      'background:radial-gradient(900px 500px at 80% -10%,rgba(120,60,220,.25),transparent 60%),#05060f;color:#f3ecd9;font:15px/1.5 Inter,system-ui,sans-serif}' +
    '#sLock form{width:min(360px,100%);background:rgba(14,14,34,.8);border:1px solid rgba(170,160,255,.22);border-radius:18px;padding:24px;text-align:center;box-shadow:0 10px 40px rgba(0,0,0,.5)}' +
    '#sLock img{width:64px;height:64px;border-radius:16px}' +
    '#sLock h2{font:600 22px "Space Grotesk",Inter,sans-serif;margin:10px 0 4px}' +
    '#sLock p{margin:0 0 14px;color:#a79c80;font-size:13px}' +
    '#sLock input{width:100%;font:inherit;font-size:17px;color:#f3ecd9;background:rgba(10,10,28,.7);border:1px solid rgba(170,160,255,.25);border-radius:12px;min-height:46px;padding:0 14px;text-align:center}' +
    '#sLock input:focus-visible,#sLock button:focus-visible{outline:2px solid #e8b931;outline-offset:2px}' +
    '#sLock button{width:100%;margin-top:10px;min-height:46px;border:0;border-radius:12px;font:600 16px Inter,sans-serif;color:#1a1200;background:linear-gradient(135deg,#e8b931,#b8860b);cursor:pointer}' +
    '#sLock button:disabled{opacity:.6;cursor:progress}' +
    '#sLock .err{color:#ef4d4d;min-height:20px;margin-top:8px;font-size:14px}';
  (document.head || de).appendChild(st);

  function show(){
    if (document.getElementById('sLock')) return;
    var w = document.createElement('div');
    w.id = 'sLock';
    w.innerHTML =
      '<form autocomplete="on" aria-label="Нууц үгээр нэвтрэх">' +
        '<img src="icon-192.png" alt="">' +
        '<h2>🔒 S Trader</h2>' +
        '<p>Нэвтрэхийн тулд нууц үгээ оруулна уу</p>' +
        '<input type="text" name="username" value="S Trader" autocomplete="username" hidden>' +
        '<input id="sLockPw" type="password" autocomplete="current-password" placeholder="Нууц үг" aria-label="Нууц үг" required>' +
        '<button type="submit">Нэвтрэх</button>' +
        '<div class="err" role="alert" id="sLockErr"></div>' +
      '</form>';
    document.body.appendChild(w);
    var f = w.querySelector('form'), pw = w.querySelector('#sLockPw'), err = w.querySelector('#sLockErr'), btn = w.querySelector('button');
    if (!ok) err.textContent = 'lock.js доторх S_LOCK буруу форматтай байна. lock-setup.html-ээр дахин үүсгэнэ үү.';
    else if (!(window.crypto && crypto.subtle)) err.textContent = 'Энэ browser нууц үг шалгах боломжгүй (https хаягаар нээнэ үү).';
    pw.focus();
    f.addEventListener('submit', function(e){
      e.preventDefault();
      if (!ok || !(window.crypto && crypto.subtle)) return;
      btn.disabled = true; err.textContent = '';
      derive(pw.value, parts[2], +parts[1]).then(function(h){
        if (h === parts[3]) {
          try { localStorage.setItem(KEY, cfg); } catch (x) {}
          w.remove(); de.classList.remove('slk'); wireBtn();
          // зарим график/хэмжээ нуугдсан үед буруу тооцоологдсон байж болно
          try { window.dispatchEvent(new Event('resize')); } catch (x) {}
        } else {
          err.textContent = 'Нууц үг буруу байна'; pw.select();
        }
      }).catch(function(){ err.textContent = 'Шалгах үед алдаа гарлаа'; })
        .then(function(){ btn.disabled = false; });
    });
  }
  if (document.body) show(); else document.addEventListener('DOMContentLoaded', show);
})();
