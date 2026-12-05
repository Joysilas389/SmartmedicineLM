/*
 * Instant, offline-capable start. The app's own files are downloaded as one complete,
 * versioned set (asset-manifest.json, written at deploy) and served straight from the phone,
 * so a repeat visit opens without waiting for the network. In the background the worker
 * checks for a newer version; it downloads the whole new set first and only then switches,
 * and each open page keeps the version it started with, so files from two versions never
 * mix. AI and account requests (/api/) always go to the network. Without a manifest (local
 * development) it falls back to network first.
 */
const SHELL = 'sm-shell-';
const CDN = 'sm-cdn-v1';
const RUNTIME = 'sm-runtime-v1';
const META = 'sm-meta';
const CHECK_EVERY = 10 * 60 * 1000;
const byClient = new Map(); // page (client) id → the version it started with
let lastCheck = 0;

const getVersion = async () => {
  const r = await (await caches.open(META)).match('/__version');
  return r ? r.text() : null;
};
const setVersion = async (v) => (await caches.open(META)).put('/__version', new Response(v));

async function fetchManifest() {
  const r = await fetch('/asset-manifest.json', { cache: 'no-store' });
  if (!r.ok) throw new Error('no manifest');
  const m = await r.json();
  if (!m?.version || !Array.isArray(m.files)) throw new Error('bad manifest');
  return m;
}

/** Downloads a whole version into its own cache; resolves only when every file is in. */
async function install(m) {
  const name = SHELL + m.version;
  const have = await caches.has(name);
  const cache = await caches.open(name);
  if (have && (await cache.keys()).length >= m.files.length) return;
  await cache.addAll(m.files.map((f) => new Request(f, { cache: 'reload' })));
}

async function prune() {
  const current = await getVersion();
  const live = new Set([current]);
  const ids = new Set((await self.clients.matchAll({ includeUncontrolled: true })).map((c) => c.id));
  for (const [id, v] of byClient) (ids.has(id) ? live.add(v) : byClient.delete(id));
  for (const k of await caches.keys()) if (k.startsWith(SHELL) && !live.has(k.slice(SHELL.length))) await caches.delete(k);
}

async function checkForUpdate(force = false) {
  if (!force && Date.now() - lastCheck < CHECK_EVERY) return;
  lastCheck = Date.now();
  try {
    const m = await fetchManifest();
    const current = await getVersion();
    if (m.version === current) return;
    await install(m); // complete set first…
    await setVersion(m.version); // …then switch
    await prune();
    if (current) for (const c of await self.clients.matchAll()) c.postMessage({ type: 'sm-update-ready', version: m.version });
  } catch {
    /* offline or no manifest: keep what we have */
  }
}

self.addEventListener('install', (e) => {
  e.waitUntil(
    (async () => {
      try {
        const m = await fetchManifest();
        await install(m);
        await setVersion(m.version);
      } catch {
        /* local development: no manifest */
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      for (const k of await caches.keys()) if (k === 'smartmedicinelm-v2' || k.startsWith('smartmedicinelm-v')) await caches.delete(k); // the old network-first cache
      await self.clients.claim();
      await prune();
    })(),
  );
});

self.addEventListener('message', (e) => {
  if (e.data?.type === 'sm-check') e.waitUntil(checkForUpdate(true));
});

const CDN_HOSTS = ['cdn.jsdelivr.net', 'cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com', 'unpkg.com'];

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (!['http:', 'https:'].includes(url.protocol)) return;
  if (url.origin === location.origin && url.pathname.startsWith('/api/')) return; // always live

  // Versioned libraries from public CDNs: once fetched, served from the phone.
  if (CDN_HOSTS.includes(url.hostname)) {
    e.respondWith(
      caches.open(CDN).then(async (c) => {
        const hit = await c.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res && (res.ok || res.type === 'opaque')) c.put(req, res.clone()).catch(() => {});
        return res;
      }),
    );
    return;
  }
  if (url.origin !== location.origin) return;

  e.respondWith(
    (async () => {
      const current = await getVersion();
      if (!current) return networkFirst(req); // no manifest yet (or local development)
      // a page keeps the version it was opened with; a new page gets the newest complete set
      let version = current;
      if (req.mode === 'navigate') {
        if (e.resultingClientId) byClient.set(e.resultingClientId, current);
      } else if (e.clientId && byClient.has(e.clientId)) version = byClient.get(e.clientId);
      const cache = await caches.open(SHELL + version);
      const path = req.mode === 'navigate' ? '/' : url.pathname;
      const hit = (await cache.match(path)) || (await cache.match(req, { ignoreSearch: true }));
      e.waitUntil(checkForUpdate());
      if (hit) return hit;
      return networkFirst(req);
    })(),
  );
});

async function networkFirst(req) {
  try {
    const res = await fetch(req);
    if (res && res.ok) {
      const copy = res.clone();
      caches.open(RUNTIME).then((c) => c.put(req, copy)).catch(() => {});
    }
    return res;
  } catch {
    const cached = await caches.match(req, { ignoreSearch: true });
    if (cached) return cached;
    if (req.mode === 'navigate') {
      const v = await getVersion();
      const shell = v && (await (await caches.open(SHELL + v)).match('/'));
      return shell || (await caches.match('/index.html')) || Response.error();
    }
    return Response.error();
  }
}
