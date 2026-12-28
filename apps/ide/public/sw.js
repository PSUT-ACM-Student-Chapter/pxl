// PXL IDE offline Service Worker.
// Caches the IDE app shell, immutable Next.js static chunks, Pyodide WASM, and Clang 22 WASM
// so reloading ide.psutacm.com and running Python or C++ keep working with no internet.
// Never caches /api/*, /ws/*, /ingest/*, or Arena endpoints.

const SHELL_CACHE = "pxl-ide-shell-v1";
const PYODIDE_CACHE = "pxl-ide-pyodide-v1";
const CLANG_CACHE = "pxl-ide-clang-v1";
const ACTIVE_CACHES = new Set([SHELL_CACHE, PYODIDE_CACHE, CLANG_CACHE]);

const PYODIDE_PREFIX = "https://cdn.jsdelivr.net/pyodide/v0.27.5/full/";
const CLANG_PREFIX = "https://cdn.jsdelivr.net/npm/@live-codes/clang-wasm@0.3.0/";
const PRECACHE_URLS = ["/", "/pyodide-worker.js", "/clang-worker.js", "/manifest.webmanifest"];
const MAX_CACHED_ROOM_PAGES = 20;
const MAX_CACHED_STATIC_ASSETS = 120;
const MAX_CACHED_RSC = 30;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_URLS.map(async (url) => {
            const res = await fetch(new Request(url, { cache: "reload" }));
            if (res.ok) await cache.put(url, res);
          }),
        ),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                (key.startsWith("pxl-ide-shell-") ||
                  key.startsWith("pxl-ide-pyodide-") ||
                  key.startsWith("pxl-ide-clang-")) &&
                !ACTIVE_CACHES.has(key),
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

async function pruneCacheByPredicate(cache, predicate, maxEntries) {
  try {
    const keys = await cache.keys();
    const matched = keys.filter((req) => {
      try {
        const u = new URL(req.url);
        return u.origin === self.location.origin && predicate(u);
      } catch {
        return false;
      }
    });
    if (matched.length <= maxEntries) return;
    const toDelete = matched.slice(0, matched.length - maxEntries);
    await Promise.all(toDelete.map((req) => cache.delete(req)));
  } catch {
    // ignore cache eviction errors
  }
}

async function cacheFirst(request, cacheName, pruneFn) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const res = await fetch(request);
  if (res && (res.ok || res.type === "opaque")) {
    cache
      .put(request, res.clone())
      .then(() => pruneFn?.(cache))
      .catch(() => {});
  }
  return res;
}

async function networkFirst(request, cacheName, cacheKeyOverride, pruneFn) {
  const cache = await caches.open(cacheName);
  const key = cacheKeyOverride || request;
  const matchCached = async () => {
    const cached = await cache.match(key);
    if (cached) return cached;
    if (cacheKeyOverride && cacheKeyOverride !== request) {
      const exact = await cache.match(request);
      if (exact) return exact;
    }
    return null;
  };
  try {
    const res = await fetch(request);
    if (res && res.ok) {
      await cache.put(key, res.clone()).catch(() => {});
      if (pruneFn) void pruneFn(cache);
      return res;
    }
    if (res && res.status >= 500) {
      const cached = await matchCached();
      if (cached) return cached;
    }
    return res;
  } catch (err) {
    const cached = await matchCached();
    if (cached) return cached;
    throw err;
  }
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const networkPromise = fetch(request)
    .then((res) => {
      if (res && res.ok) {
        cache.put(request, res.clone()).catch(() => {});
      }
      return res;
    })
    .catch(() => null);

  if (cached) return cached;
  const net = await networkPromise;
  if (net) return net;
  return new Response("Offline", { status: 503, statusText: "Offline" });
}

function offlineFallbackPage(pathname) {
  const isRoot = pathname === "/";
  const escaped = pathname.replace(/[<>&"']/g, "");
  const bodyCopy = isRoot
    ? "PXL IDE wasn't cached in this browser before going offline. Your saved files are still safe in local browser storage — reconnect and reload to reopen the editor."
    : `<code>${escaped}</code> wasn't cached in this browser before going offline. Your local IDE workspace is still safely stored in this browser.`;
  const ctaLabel = isRoot ? "Try again" : "Open local IDE";
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>PXL IDE · Offline</title>
  <style>
    :root{color-scheme:light dark;--bg:#0b1f4b;--card:#102960;--fg:#f5f2e8;--line:#f5f2e8;--btn-bg:#f5c542;--btn-fg:#0b1f4b}
    @media (prefers-color-scheme:light){:root{--bg:#cfe8f7;--card:#f5f0e3;--fg:#13162b;--line:#13162b;--btn-bg:#21409a;--btn-fg:#ffffff}}
    body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--fg);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;padding:24px}
    .card{max-width:460px;border:3px solid var(--line);padding:20px;background:var(--card);box-shadow:4px 4px 0 0 var(--line)}
    h1{font-size:16px;margin:0 0 10px}
    p{font-size:13px;line-height:1.55;margin:0 0 16px;opacity:.92}
    a{display:inline-block;padding:8px 14px;background:var(--btn-bg);color:var(--btn-fg);text-decoration:none;font-weight:700;border:2px solid var(--line)}
    a:hover{filter:brightness(1.08)}
    a:focus-visible{outline:3px solid #f5c542;outline-offset:2px}
  </style>
</head>
<body>
  <main class="card">
    <h1>You're offline</h1>
    <p>${bodyCopy}</p>
    <a href="/">${ctaLabel}</a>
  </main>
</body>
</html>`;
  return new Response(html, {
    status: 503,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // 1. Pyodide & Clang 22 WASM CDN assets (version-pinned & immutable): cache-first for offline execution.
  if (request.url.startsWith(PYODIDE_PREFIX)) {
    event.respondWith(cacheFirst(request, PYODIDE_CACHE));
    return;
  }
  if (request.url.startsWith(CLANG_PREFIX)) {
    event.respondWith(cacheFirst(request, CLANG_CACHE));
    return;
  }

  // Only handle same-origin requests beyond Pyodide & Clang WASM.
  if (url.origin !== self.location.origin) return;

  const pathname = url.pathname;

  // 2. Never intercept dynamic APIs, WebSockets, analytics proxy, or the SW script itself.
  if (
    pathname === "/sw.js" ||
    pathname.startsWith("/api/") ||
    pathname.startsWith("/ws/") ||
    pathname.startsWith("/ingest/")
  ) {
    return;
  }

  // 3. Page navigations (/ and /r/<id>): network-first with cached shell fallback.
  if (request.mode === "navigate") {
    const isRoom = pathname.startsWith("/r/");
    if (pathname !== "/" && !isRoom) return;
    const pruneFn = isRoom
      ? (c) => pruneCacheByPredicate(c, (u) => u.pathname.startsWith("/r/") && !u.search, MAX_CACHED_ROOM_PAGES)
      : undefined;
    event.respondWith(
      networkFirst(request, SHELL_CACHE, pathname, pruneFn).catch(async () => {
        if (pathname === "/") {
          const cachedRoot = await caches.match("/");
          if (cachedRoot) return cachedRoot;
        }
        return offlineFallbackPage(pathname);
      }),
    );
    return;
  }

  // 4. Next.js RSC soft-navigation requests for / and /r/*: network-first with bounded cache.
  // Skip partial prefetch/segment payloads so they cannot overwrite full RSC responses.
  if (
    request.headers.get("rsc") === "1" &&
    request.headers.get("next-router-prefetch") !== "1" &&
    !request.headers.has("next-router-segment-prefetch") &&
    (pathname === "/" || pathname.startsWith("/r/"))
  ) {
    const rscKey = `${pathname}?__pxl_rsc=1`;
    event.respondWith(
      networkFirst(request, SHELL_CACHE, rscKey, (c) =>
        pruneCacheByPredicate(c, (u) => u.searchParams.has("__pxl_rsc"), MAX_CACHED_RSC),
      ),
    );
    return;
  }

  // 5. Immutable Next.js build chunks & fonts: cache-first with bounded eviction across deploys.
  if (pathname.startsWith("/_next/static/")) {
    event.respondWith(
      cacheFirst(request, SHELL_CACHE, (c) =>
        pruneCacheByPredicate(c, (u) => u.pathname.startsWith("/_next/static/"), MAX_CACHED_STATIC_ASSETS),
      ),
    );
    return;
  }

  // 6. Local compiler worker scripts: network-first so updates land immediately, cached for offline.
  if (pathname === "/pyodide-worker.js" || pathname === "/clang-worker.js") {
    event.respondWith(networkFirst(request, SHELL_CACHE, pathname));
    return;
  }

  // 7. Static public assets (pets, icons, manifest): stale-while-revalidate.
  if (
    pathname.startsWith("/pets/") ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/icon.svg" ||
    pathname === "/apple-icon.png" ||
    pathname === "/favicon.ico"
  ) {
    event.respondWith(staleWhileRevalidate(request, SHELL_CACHE));
  }
});
