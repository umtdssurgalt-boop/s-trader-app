// S Trader service worker: offline cache + notification click
const C='strader-v3',FILES=['./','./index.html','./lock.js','./manifest.webmanifest','./icon-192.png','./icon-512.png'];
self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(caches.open(C).then(c=>c.addAll(FILES)).catch(()=>{}))});
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==C).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{const r=e.request;if(r.method!=='GET')return;const u=new URL(r.url);if(u.origin!==location.origin)return;
  e.respondWith(fetch(r.url,{cache:'no-cache',credentials:'same-origin'}).then(res=>{if(res.ok){const cp=res.clone();caches.open(C).then(c=>c.put(r,cp))}return res}).catch(()=>caches.match(r).then(m=>m||caches.match('./index.html'))))});
self.addEventListener('notificationclick',e=>{e.notification.close();
  e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(ls=>{for(const c of ls){if('focus'in c)return c.focus()}return self.clients.openWindow('./index.html')}))});
// server push (ntfy/web push) fallback
self.addEventListener('push',e=>{let d={};try{d=e.data.json()}catch(x){d={title:'S Trader',body:e.data?e.data.text():''}}
  e.waitUntil(self.registration.showNotification(d.title||'S Trader',{body:d.body||'',icon:'icon-192.png',badge:'icon-192.png',vibrate:[200,100,200,100,400],tag:d.tag||'st'}))});
