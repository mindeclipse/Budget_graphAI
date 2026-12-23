// Service Worker for BudgetGraph PWA
const CACHE_VERSION = "v8";
const STATIC_CACHE = `budget-static-${CACHE_VERSION}`;
const DATA_CACHE = `budget-data-${CACHE_VERSION}`;
const MAX_STATIC_ENTRIES = 80;
const MAX_DATA_ENTRIES = 40;

// Базові статичні ресурси App Shell (без авторизованого HTML "/")
const APP_SHELL_ASSETS = [
  "/manifest.json",
  "/favicon.ico",
  "/apple-touch-icon.png",
  "/icons/icon-192.png",
  "/icons/icon-192.svg",
  "/icons/icon-512.png",
];

// Кешує виключно НЕавторизований App Shell "/" (credentials: "omit" гарантує initialAuthenticated=false)
async function cacheUnauthenticatedRootShell() {
  try {
    const shellResp = await fetch("/", {
      credentials: "omit",
      cache: "no-store",
    });
    if (shellResp.ok) {
      const cache = await caches.open(STATIC_CACHE);
      await cache.put("/", shellResp);
    }
  } catch {
    // ignore offline shell refresh errors
  }
}

async function purgeNavigationFromStaticCache() {
  try {
    const cache = await caches.open(STATIC_CACHE);
    const keys = await cache.keys();
    await Promise.all(
      keys
        .filter((req) => {
          const pathname = new URL(req.url).pathname;
          return (
            req.mode === "navigate" ||
            pathname === "/" ||
            (!pathname.startsWith("/_next/static/") &&
              !pathname.startsWith("/icons/") &&
              pathname !== "/manifest.json" &&
              pathname !== "/favicon.ico" &&
              pathname !== "/apple-touch-icon.png" &&
              !pathname.endsWith(".svg") &&
              !pathname.endsWith(".png") &&
              !pathname.endsWith(".ico") &&
              !pathname.endsWith(".woff2"))
          );
        })
        .map((req) => cache.delete(req))
    );
  } catch {
    // ignore static nav purge errors
  }
}

// Обмеження розміру кешу (FIFO eviction) для запобігання необмеженому росту сховища
async function trimCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length > maxEntries) {
      const toDelete = keys.slice(0, keys.length - maxEntries);
      await Promise.all(toDelete.map((k) => cache.delete(k)));
    }
  } catch {
    // ignore cache eviction errors
  }
}

// Встановлення Service Worker: кешуємо App Shell
// Без автоматичного skipWaiting() — даємо користувачу застосувати оновлення через toast
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) =>
      Promise.all([
        cache.addAll(APP_SHELL_ASSETS).catch((err) => {
          console.warn(
            "[SW] Попереднє кешування деяких ресурсів пропущено:",
            err
          );
        }),
        cacheUnauthenticatedRootShell(),
      ])
    )
  );
});

// Активація Service Worker: очищення застарілих кешів
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames
            .filter(
              (name) =>
                name.startsWith("budget-") &&
                name !== STATIC_CACHE &&
                name !== DATA_CACHE
            )
            .map((name) => caches.delete(name))
        )
      )
      .then(() => self.clients.claim())
  );
});

// Повідомлення від клієнта (активація оновлення або очищення чутливого кешу при logout / auto-lock)
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
    return;
  }

  if (event.data && event.data.type === "CLEAR_DATA_CACHE") {
    event.waitUntil(
      Promise.all([
        caches.delete(DATA_CACHE),
        purgeNavigationFromStaticCache().then(() =>
          cacheUnauthenticatedRootShell()
        ),
      ])
    );
  }
});

const MAX_SHARED_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_SHARED_RECEIPT_MIMES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
]);
const ALLOWED_SHARED_RECEIPT_EXTS = new Set([
  ".pdf",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
]);

function isAllowedSharedReceiptFile(candidate) {
  if (
    !candidate ||
    typeof candidate !== "object" ||
    typeof candidate.size !== "number" ||
    candidate.size <= 0 ||
    candidate.size > MAX_SHARED_FILE_BYTES
  ) {
    return false;
  }

  const rawType =
    typeof candidate.type === "string"
      ? candidate.type.trim().toLowerCase()
      : "";
  const rawName =
    typeof candidate.name === "string"
      ? candidate.name.trim().toLowerCase()
      : "";
  const dotIdx = rawName.lastIndexOf(".");
  const ext = dotIdx >= 0 ? rawName.slice(dotIdx) : "";

  // Якщо розширення вказано, воно ОБОВ'ЯЗКОВО має бути з білого списку чеків (блокуємо .csv/.xlsx/.svg/.html)
  if (ext && !ALLOWED_SHARED_RECEIPT_EXTS.has(ext)) {
    return false;
  }

  if (rawType && rawType !== "application/octet-stream") {
    return ALLOWED_SHARED_RECEIPT_MIMES.has(rawType);
  }

  return ext !== "" && ALLOWED_SHARED_RECEIPT_EXTS.has(ext);
}

// Обробка мережевих запитів (Fetch)
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Сувора перевірка протоколу та same-origin (ігноруємо сторонні домени та розширення)
  if (!url.protocol.startsWith("http") || url.origin !== self.location.origin) {
    return;
  }

  // Ігноруємо Next.js Dev HMR (Webpack та Turbopack)
  if (
    url.pathname.includes("/_next/webpack-hmr") ||
    url.pathname.startsWith("/_next/hmr")
  ) {
    return;
  }

  // Перехоплення Web Share Target API (Безпечне збереження лише квитанцій/чеків для підтвердження користувачем)
  if (request.method === "POST" && url.pathname === "/share-target") {
    event.respondWith(
      (async () => {
        try {
          const formData = await request.formData();
          const rawFile = formData.get("file");
          const validFile = isAllowedSharedReceiptFile(rawFile)
            ? rawFile
            : null;
          const safeTitle =
            typeof formData.get("title") === "string"
              ? String(formData.get("title")).slice(0, 500)
              : "";
          const safeText =
            typeof formData.get("text") === "string"
              ? String(formData.get("text")).slice(0, 1000)
              : "";
          const safeUrl =
            typeof formData.get("url") === "string"
              ? String(formData.get("url")).slice(0, 500)
              : "";

          if (validFile || safeText) {
            await new Promise((resolve, reject) => {
              const openReq = indexedDB.open("budget_share_target_db", 1);
              openReq.onupgradeneeded = () => {
                const db = openReq.result;
                if (!db.objectStoreNames.contains("shared_items")) {
                  db.createObjectStore("shared_items", {
                    keyPath: "id",
                    autoIncrement: true,
                  });
                }
              };
              openReq.onsuccess = () => {
                const db = openReq.result;
                const tx = db.transaction(["shared_items"], "readwrite");
                const store = tx.objectStore("shared_items");
                store.add({
                  blob: validFile,
                  fileName: validFile
                    ? validFile.name || "shared-receipt.pdf"
                    : "shared-receipt.pdf",
                  fileType: validFile
                    ? validFile.type || "application/pdf"
                    : "application/pdf",
                  title: safeTitle,
                  text: safeText,
                  url: safeUrl,
                  timestamp: Date.now(),
                });
                tx.oncomplete = () => {
                  db.close();
                  resolve();
                };
                tx.onerror = () => {
                  db.close();
                  reject(tx.error);
                };
              };
              openReq.onerror = () => reject(openReq.error);
            });
          }

          return Response.redirect("/?action=shared_receipt", 303);
        } catch (err) {
          console.warn("[SW] Помилка обробки share-target:", err);
          return Response.redirect("/?action=shared_receipt", 303);
        }
      })()
    );
    return;
  }

  // Тільки GET запити підлягають кешуванню
  if (request.method !== "GET") {
    return;
  }

  // 0. Network-Only для чутливих ендпоінтів автентифікації, бекапів та бінарних чеків
  if (
    url.pathname.startsWith("/api/auth") ||
    url.pathname.startsWith("/api/backup") ||
    url.pathname.endsWith("/receipt")
  ) {
    event.respondWith(
      fetch(request).catch(
        () =>
          new Response(
            JSON.stringify({ error: "offline", message: "Network unavailable" }),
            { status: 503, headers: { "Content-Type": "application/json" } }
          )
      )
    );
    return;
  }

  // 1. Навігаційні запити (HTML): Network-First БЕЗ запису авторизованого SSR HTML у кеш
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            // Оновлюємо офлайн App Shell окремим неавторизованим запитом (initialAuthenticated=false)
            event.waitUntil(cacheUnauthenticatedRootShell());
          }
          return response;
        })
        .catch(async () => {
          const rootCache = await caches.match("/");
          if (rootCache) return rootCache;

          return new Response(
            `<!DOCTYPE html><html lang="uk"><head><meta charset="utf-8"/><title>Офлайн | BudgetGraph</title><meta name="viewport" content="width=device-width, initial-scale=1"/></head><body style="background:#09090b;color:#f4f4f5;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center;padding:1rem;"><div><h1 style="font-size:1.5rem;margin-bottom:0.5rem;">Офлайн режим</h1><p style="color:#a1a1aa;font-size:0.875rem;">Немає підключення до мережі. Перевірте зв'язок та оновіть сторінку.</p></div></body></html>`,
            { headers: { "Content-Type": "text/html; charset=utf-8" } }
          );
        })
    );
    return;
  }

  // 2а. Content-hashed immutable ресурси Next.js (_next/static/*): чистий Cache-First (без зайвого фонового refetch!)
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.match(request).then((cachedResponse) => {
        if (cachedResponse) {
          return cachedResponse;
        }
        return fetch(request)
          .then((networkResponse) => {
            if (networkResponse.ok) {
              const clone = networkResponse.clone();
              event.waitUntil(
                caches
                  .open(STATIC_CACHE)
                  .then(async (cache) => {
                    await cache.put(request, clone);
                    await trimCache(STATIC_CACHE, MAX_STATIC_ENTRIES);
                  })
                  .catch(() => {})
              );
            }
            return networkResponse;
          })
          .catch(
            () =>
              new Response("Offline", {
                status: 503,
                headers: { "Content-Type": "text/plain; charset=utf-8" },
              })
          );
      })
    );
    return;
  }

  // 2б. Статичні іконки та шрифти: Cache-First з оновленням
  if (
    url.pathname.endsWith(".svg") ||
    url.pathname.endsWith(".ico") ||
    url.pathname.endsWith(".png") ||
    url.pathname.endsWith(".woff2")
  ) {
    event.respondWith(
      caches.match(request).then((cachedResponse) => {
        if (cachedResponse) {
          return cachedResponse;
        }
        return fetch(request)
          .then((networkResponse) => {
            if (networkResponse.ok) {
              const clone = networkResponse.clone();
              event.waitUntil(
                caches
                  .open(STATIC_CACHE)
                  .then((cache) => cache.put(request, clone))
                  .catch(() => {})
              );
            }
            return networkResponse;
          })
          .catch(
            () =>
              new Response("Offline", {
                status: 503,
                headers: { "Content-Type": "text/plain; charset=utf-8" },
              })
          );
      })
    );
    return;
  }

  // 3. GET API запити даних: Network-First з офлайн-кешем (очищується при logout / auto-lock)
  if (url.pathname.startsWith("/api/")) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone();
            event.waitUntil(
              caches
                .open(DATA_CACHE)
                .then(async (cache) => {
                  await cache.put(request, clone);
                  await trimCache(DATA_CACHE, MAX_DATA_ENTRIES);
                })
                .catch(() => {})
            );
          }
          return response;
        })
        .catch(async () => {
          const cachedData = await caches.match(request);
          if (cachedData) {
            return cachedData;
          }
          return new Response(
            JSON.stringify({
              error: "Offline: Network unavailable and no cached data found",
            }),
            { status: 503, headers: { "Content-Type": "application/json" } }
          );
        })
    );
    return;
  }

  // 4. Решта same-origin GET запитів: Network-First з безпечним fallback (ніколи не повертає undefined)
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const clone = response.clone();
          event.waitUntil(
            caches
              .open(STATIC_CACHE)
              .then((cache) => cache.put(request, clone))
              .catch(() => {})
          );
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        return (
          cached ||
          new Response("Offline", {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          })
        );
      })
  );
});
