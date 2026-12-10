/* Daijou Player 서비스워커
 * - 앱 파일(HTML·아이콘)을 저장해 두었다가 인터넷이 없어도 열리게 함
 * - 내 주소(같은 출처)의 GET 요청만 처리: YouTube·oEmbed·외부 URL 음원은 건드리지 않음
 * - 접속 시에는 네트워크 우선(최신 버전), 느리거나 오프라인이면 저장본 사용
 * 구조를 바꾸지 않는 이상 VER를 올릴 필요는 없음 (HTML 수정분은 자동 반영).
 */
const VER = 'daijou-v1';
const CORE = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './icon-180.png', './DJ.png'];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(VER);
    /* 파일 하나가 없어도(예: DJ.png) 설치가 실패하지 않도록 개별 저장 */
    await Promise.all(CORE.map(async u => {
      try { const r = await fetch(u, { cache: 'reload' }); if (r.ok) await c.put(u, r); } catch (_) {}
    }));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VER && k.startsWith('daijou-')) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (req.mode === 'navigate') { e.respondWith(networkFirst(req)); return; }
  e.respondWith(staleWhileRevalidate(e, req));
});

async function networkFirst(req) {
  const c = await caches.open(VER);
  try {
    const r = await Promise.race([fetch(req), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000))]);
    if (r && r.ok) { c.put(req, r.clone()).catch(() => {}); c.put('./index.html', r.clone()).catch(() => {}); }
    return r;
  } catch (err) {
    return (await c.match(req, { ignoreSearch: true })) || (await c.match('./index.html')) || (await c.match('./')) ||
      new Response('오프라인이에요. 한 번 온라인에서 열어 두면 다음부터 인터넷 없이도 열려요.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
}

async function staleWhileRevalidate(e, req) {
  const c = await caches.open(VER);
  const hit = await c.match(req);
  const net = fetch(req).then(r => { if (r && r.ok && r.type === 'basic') c.put(req, r.clone()); return r; }).catch(() => null);
  e.waitUntil(net);
  return hit || (await net) || new Response('', { status: 504 });
}
