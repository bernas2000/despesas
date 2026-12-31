// Service worker mínimo: guarda a "casca" da app para abrir depressa e mesmo sem rede.
// Vai sempre à rede primeiro (com revalidação), por isso uma atualização no GitHub chega
// aos telemóveis na abertura seguinte, sem ninguém mexer nada.
// Os dados vêm do servidor; sem rede, as despesas novas ficam guardadas no telemóvel (fila) e sobem sozinhas.
const CACHE = 'despesas-v28';
const OCR_CACHE = 'despesas-ocr-v1';   // modelos do leitor de talões (~24 MB): só se descarregam uma vez, não mudam a cada versão
const ASSETS = ['./', './index.html', './app.css', './calc.js', './app.js', './ocr.js', './fatura.js', './extrato.js', './talao.js', './folha.js', './voz.js', './manifest.webmanifest', './icon-192.png', './icon-512.png', './badge-96.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== OCR_CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const r = e.request;
  const u = new URL(r.url);
  if (r.method === 'POST' && u.origin === location.origin && /\/partilha$/.test(u.pathname)) {   // «Partilhar» noutra app (talão do Lidl, extrato do banco) → Despesas
    // Corra como correr, a app abre a saber o que se passou: 1 = veio um ficheiro; vazio = o Chrome não o entregou; erro = não se conseguiu ler
    e.respondWith(r.formData().then(async fd => {
      const f = [...fd.values()].find(v => typeof v !== 'string' && v.size);
      if (!f) return 'vazio';
      await (await caches.open('despesas-partilha')).put('partilhado', new Response(f, { headers: { 'x-nome': encodeURIComponent(f.name || 'ficheiro') } }));
      return '1';
    }).catch(() => 'erro').then(x => Response.redirect(new URL('./?partilha=' + x, self.registration.scope).href, 303)));
    return;
  }
  if (r.method !== 'GET' || u.origin !== location.origin) return; // pedidos ao servidor passam direto
  if (u.pathname.indexOf('/ocr/') >= 0) {   // ficheiros pesados do leitor: primeiro a cópia guardada, senão rede (e guarda)
    e.respondWith(caches.open(OCR_CACHE).then(c => c.match(r).then(m => m || fetch(r).then(res => { if (res.ok) c.put(r, res.clone()); return res; }))));
    return;
  }
  e.respondWith(
    fetch(r, { cache: 'no-cache' }).then(res => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(r, copy));
      }
      return res;
    }).catch(() => caches.match(r).then(m => m || caches.match('./index.html')))
  );
});

/* ====================== AVISOS (push) ======================
 * A folha «toca» neste telemóvel sem texto. Aqui perguntamos-lhe o que há de novo
 * (com o código guardado em IndexedDB, porque o service worker não vê o localStorage)
 * e mostramos a notificação, mesmo com a app fechada. */
function kvOpen() {
  return new Promise((res, rej) => {
    const q = indexedDB.open('despesas-push', 1);
    q.onupgradeneeded = () => q.result.createObjectStore('kv');
    q.onsuccess = () => res(q.result);
    q.onerror = () => rej(q.error);
  });
}
function kvGet(k) {
  return kvOpen().then(db => new Promise((res, rej) => { const r = db.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
}
function kvSet(k, v) {
  return kvOpen().then(db => new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }));
}

async function onPush() {
  const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  let items = [];
  try {
    const c = await kvGet('cfg');
    if (c && c.u && c.t && c.me) {
      const r = await fetch(c.u, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ token: c.t, fn: 'getNotices', args: [c.me, c.after || 0] }) });
      const j = await r.json();
      if (j && j.ok && j.v) { items = j.v.items || []; c.after = j.v.lastId; await kvSet('cfg', c); }
    }
  } catch (err) { /* sem rede: mostra o aviso genérico */ }
  wins.forEach(w => w.postMessage({ type: 'push' }));            // se a app está aberta, atualiza-se e toca o som dela
  if (!items.length) items = [{ text: 'Abre a app para ver.' }];
  const many = items.length > 1;
  await self.registration.showNotification(many ? items.length + ' despesas novas' : (items[0].test ? 'Avisos ligados' : items[0].title || 'Despesa nova'), {
    body: many ? items.map(i => i.text).join('\n') : items[0].text,
    icon: 'icon-192.png', badge: 'badge-96.png', tag: 'despesa-nova', renotify: true, vibrate: [120, 70, 120],
    data: { url: self.registration.scope }
  });
}
self.addEventListener('push', e => e.waitUntil(onPush()));

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || self.registration.scope;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(ws => {
    const w = ws.find(x => 'focus' in x);
    return w ? w.focus() : self.clients.openWindow(url);
  }));
});
