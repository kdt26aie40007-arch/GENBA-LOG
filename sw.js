/* GENBA LOG のサービスワーカー：一度ネットにつないで開けば、次からはネットがなくても開けるようにする
   ・画面（index.html）は「ネット優先」：つながるときはいつも最新。つながらないときは保存した画面を出す
   ・CDN の部品（Bootstrap・アイコン・フォント・QR）は「保存したものを先に出し、裏で更新」
   ・記録のデータはもともと端末の中（localStorage）なので、ここでは扱わない */
const CACHE = 'genba-log-v1';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'];
const CDN = [
  'https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css',
  'https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.3/font/bootstrap-icons.min.css',
  'https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.3/font/fonts/bootstrap-icons.woff2',
  'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js',
  'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js'
];
const CDN_HOSTS = ['cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then(async (c) => {
    await c.addAll(SHELL);
    await Promise.allSettled(CDN.map(u => c.add(u)));   // CDN が取れなくても、入れること自体は止めない
  }).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('genba-log-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// 画面から「今読み込んでいる部品」のURLが届いたら保存する（最初に開いたときの分も、次からオフラインで使えるように）
self.addEventListener('message', (e) => {
  const d = e.data || {};
  if (d.type !== 'cache-urls' || !Array.isArray(d.urls)) return;
  e.waitUntil(caches.open(CACHE).then(c => Promise.allSettled(d.urls.slice(0, 80).filter(okUrl).map(async (u) => {
    if (await c.match(u)) return;
    const res = await fetch(u, { mode: new URL(u).origin === self.location.origin ? 'same-origin' : 'cors', credentials: 'omit' }).catch(() => null)
      || await fetch(u, { mode: 'no-cors' });
    if (res && (res.ok || res.type === 'opaque')) await c.put(u, res);
  }))));
});
function okUrl(u) {
  try { const x = new URL(u); return x.protocol === 'https:' && (x.origin === self.location.origin || CDN_HOSTS.includes(x.hostname)); } catch (e) { return false; }
}
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (/\/(db\.html|db-sync\.js)$/.test(url.pathname)) return;   // 共有版はここで扱わない（デモ版の保存した画面を上書きしないように）
  if (req.mode === 'navigate') {   // 画面：ネット優先
    e.respondWith(fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put('./index.html', copy)); }
      return res;
    }).catch(() => caches.match('./index.html').then(r => r || caches.match('./'))));
    return;
  }
  if (url.origin !== self.location.origin && !CDN_HOSTS.includes(url.hostname)) return;
  // 部品：保存したものを先に出し、裏で新しくする
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const hit = await c.match(req, { ignoreSearch: url.hostname === 'cdn.jsdelivr.net' });
    const net = fetch(req).then(res => { if (res && (res.ok || res.type === 'opaque')) c.put(req, res.clone()); return res; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    const res = await net;
    return res || new Response('', { status: 504, statusText: 'offline' });
  }));
});
