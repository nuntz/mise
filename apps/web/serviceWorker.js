// Mise's service worker: keeps the app shell so Mise opens without a connection, keeps the Recipe
// photos it has fetched, and shows the household's notifications. The data comes over the WebSocket,
// which a service worker can't see, so the page keeps that itself (src/offline.ts).
// The build fills in SHELL (every file it emitted) and VERSION (a hash of them).
// ADRs 0010 and 0018 say what it caches; `bun run check:photo-cache` (part of `bun run ci`) drives it.

const SHELL = self.__SHELL__;
const CACHE = `mise-shell-${self.__VERSION__}`;
// The Recipe photos, kept across deploys: a photo's URL names its key in `v`, so it never changes
// (ADR 0010). Some browsers (iPhone Safari) don't keep those `immutable` responses, so this cache does.
// A change to what it holds gets a new name, and `activate` deletes the old one.
const PHOTOS = "mise-photos-1";
// A Recipe's photo, as `recipePhotoPath` (packages/domain) names it.
const PHOTO_PATH = /^\/agents\/[^/]+\/[^/]+\/recipes\/\d+\/photo$/;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      // The page that is open already loaded its files, so the new shell can take over at once.
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE && key !== PHOTOS).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method === "GET" && url.origin === self.location.origin && isPhoto(url)) {
    // Both handed over now, while the event is dispatched: a browser may refuse a later `waitUntil`.
    const answer = photo(request, url);
    event.respondWith(answer.then(({ response }) => response));
    event.waitUntil(
      answer
        .then(({ kept }) => kept)
        .catch(() => {})
        .then(() => photoSettled(event.clientId, url.href)),
    );
    return;
  }
  // The household's other routes (tools, uploading or removing a photo, a photo with no `v`, uploads)
  // always go to the network.
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/agents/")) return;

  if (request.mode === "navigate") {
    // The network first, so a deploy shows at once and an expired Access session still goes to sign-in;
    // the cached shell only when there is no connection. Every page is the one single-page app.
    event.respondWith(
      fetch(request).catch(() => caches.match("/", { cacheName: CACHE }).then((cached) => cached ?? Response.error())),
    );
    return;
  }
  if (SHELL.includes(url.pathname)) {
    event.respondWith(caches.match(request, { cacheName: CACHE }).then((cached) => cached ?? fetch(request)));
  }
});

/** A Recipe photo's URL that names its key: the same photo for as long as it's asked for. */
function isPhoto(url) {
  return PHOTO_PATH.test(url.pathname) && url.searchParams.has("v");
}

/**
 * The photo from the cache, with no request; else from the household, kept when the household says it
 * never changes (it names the current key) in place of the Recipe's earlier ones. A Recipe with no photo
 * any more (404) loses its kept ones. A failed fetch fails as it would without this worker, and so does
 * a cache that can't be read (storage full or turned off): the photo comes from the household as before.
 * Returns the response, and `kept`, which settles once the cache is up to date.
 */
async function photo(request, url) {
  const cache = await caches.open(PHOTOS).catch(() => undefined);
  const hit = await cache?.match(request).catch(() => undefined);
  if (hit) return { response: hit };
  const response = await fetch(request);
  const immutable = response.headers.get("Cache-Control")?.includes("immutable");
  if (!cache || !((response.status === 200 && immutable) || response.status === 404)) return { response };
  const copy = response.status === 200 ? response.clone() : undefined;
  const kept = (async () => {
    const earlier = await cache.keys(url.pathname, { ignoreSearch: true });
    await Promise.all(earlier.filter((key) => key.url !== url.href).map((key) => cache.delete(key)));
    if (copy) await cache.put(request, copy);
  })().catch(() => {});
  return { response, kept };
}

/**
 * Tells the page that asked for the photo at `href` that the cache is up to date with that request,
 * as `{ kind: "photo-settled", url }`. The app doesn't listen: `check:photo-cache` does, to read the
 * cache only once nothing more can change it (CODING_STANDARDS.md, "A check waits for what it reads").
 */
async function photoSettled(clientId, href) {
  try {
    const client = clientId ? await self.clients.get(clientId) : undefined;
    client?.postMessage({ kind: "photo-settled", url: href });
  } catch {}
}

// A notification from the household (apps/worker/src/push.ts): `{ kind, title, body, url }`. One of a
// kind replaces the last still showing. Safari stops sending to a page that shows nothing, so one always shows.
self.addEventListener("push", (event) => {
  let message = {};
  try {
    message = event.data?.json() ?? {};
  } catch {}
  event.waitUntil(
    self.registration.showNotification(message.title ?? "Mise", {
      body: message.body ?? "",
      tag: message.kind,
      renotify: Boolean(message.kind),
      icon: "/icons/icon-192.png",
      data: { url: typeof message.url === "string" && message.url.startsWith("/") ? message.url : "/" },
    }),
  );
});

// A tap opens the page the notification links to: in the Mise window this worker controls, if one is
// open, else in a new one. Anything that keeps it from moving that window opens a new one instead.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url ?? "/", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window" }).then(async (windows) => {
      const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
      try {
        const moved = open && (await (await open.focus())?.navigate(url));
        if (moved) return moved;
      } catch {}
      return self.clients.openWindow(url);
    }),
  );
});
