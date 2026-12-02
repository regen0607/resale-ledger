/* 중고거래 장부 — service worker
 * 앱 파일만 캐시합니다. 장부 데이터는 다루지 않으며 외부로 보내지 않습니다.
 * 상대 경로를 쓰므로 /resale-ledger/ 같은 하위 경로에서도 그대로 동작합니다.
 */
var CACHE_VERSION = 'resale-ledger-v1.2.0';
var SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.webmanifest',
  './icons/favicon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png'
];
var BASE = new URL('./', self.location.href).pathname; // 예: /resale-ledger/

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_VERSION).then(function (cache) { return cache.addAll(SHELL); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE_VERSION; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('message', function (event) {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

function networkFirst(request, timeoutMs) {
  return new Promise(function (resolve) {
    var done = false;
    var timer = setTimeout(function () {
      if (done) return;
      caches.match(request).then(function (cached) { if (cached && !done) { done = true; resolve(cached); } });
    }, timeoutMs);
    fetch(request).then(function (res) {
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(CACHE_VERSION).then(function (cache) { cache.put(request, copy); });
      }
      if (!done) { done = true; clearTimeout(timer); resolve(res); }
    }).catch(function () {
      clearTimeout(timer);
      caches.match(request).then(function (cached) {
        if (done) return;
        done = true;
        if (cached) return resolve(cached);
        if (request.mode === 'navigate') {
          return caches.match(new URL('./index.html', self.location.href).href).then(function (idx) {
            resolve(idx || new Response('오프라인 상태이고 저장된 화면이 없습니다. 인터넷 연결 후 다시 여세요.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }));
          });
        }
        resolve(new Response('', { status: 504 }));
      });
    });
  });
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf(BASE) !== 0) return;
  if (req.mode === 'navigate') {
    var root = new URL('./', self.location.href).href;
    if (url.pathname !== BASE && url.pathname !== BASE + 'index.html') {
      // 앱 루트가 아닌 경로로 들어오면 루트로 되돌림(상대 경로 자원이 깨지지 않도록)
      event.respondWith(Response.redirect(root, 302));
      return;
    }
    // 화면(문서)은 네트워크 우선, 실패하면 캐시 → 오프라인·새로고침에 안전
    event.respondWith(networkFirst(new Request(root, { cache: 'no-cache' }), 4000));
    return;
  }
  event.respondWith(networkFirst(req, 6000));
});
