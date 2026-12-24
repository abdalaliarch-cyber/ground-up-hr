/* Ground Up HR — file helper.
   The page shows uploaded photos and PDFs at "_blob/<id>". This worker fetches them from
   private Supabase storage with the signed-in person's login, so files are never public. */
let auth = null;            // { token, url, key, bucket }
let waiters = [];

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('message', e => {
  if (e.data && e.data.type === 'gu-token') { auth = e.data; waiters.splice(0).forEach(r => r()); }
});

async function getAuth() {
  if (auth) return auth;
  const all = await self.clients.matchAll({ type: 'window' });
  all.forEach(c => c.postMessage({ type: 'gu-need-token' }));
  await Promise.race([new Promise(r => waiters.push(r)), new Promise(r => setTimeout(r, 4000))]);
  return auth;
}

self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.origin !== self.location.origin) return;
  const i = u.pathname.indexOf('/_blob/');
  if (i < 0) return;
  const id = decodeURIComponent(u.pathname.slice(i + 7));
  e.respondWith((async () => {
    const a = await getAuth();
    if (!a) return new Response('Please open Ground Up HR and sign in, then try again.', { status: 401, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    const path = id.split('/').map(encodeURIComponent).join('/');
    const r = await fetch(`${a.url}/storage/v1/object/authenticated/${a.bucket}/${path}`, { headers: { Authorization: 'Bearer ' + a.token, apikey: a.key } });
    if (r.status === 400 || r.status === 401 || r.status === 403) { auth = null; }
    return new Response(r.body, { status: r.status, headers: { 'Content-Type': r.headers.get('Content-Type') || 'application/octet-stream', 'Cache-Control': 'private, max-age=3600' } });
  })());
});
