/**
 * Checks that a phone downloads each Recipe photo about once (#263): the service worker keeps every
 * photo URL that names its key, and answers it again with no request, across views, reloads and a new
 * version of itself. iPhone Safari doesn't keep those `immutable` responses in its HTTP cache, so the
 * page's HTTP cache is off here, to stand in for it: with it on, Chromium would hide a broken worker.
 * That covers the service worker's own fetches too: with its cache lookup deleted, the views count [1,2,3].
 * Runs the built app as `bun run screenshot` does (localApp.ts), on one Recipe with a photo, and
 * counts the requests that reach the worker.
 *
 * A failure explains itself: the check records what the browser did (recording.ts) and, when a line
 * fails or the run throws, prints the requests still open, the last events and where wrangler's log is.
 *
 * A flake may show only when each run serves its own fresh copy of the build: re-running in a loop, or
 * in parallel on one apps/web/dist, didn't reproduce #272's (0 in 200), fresh copies 8 at once did
 * (13 in 240). `--stress N` is how to reproduce one, and how to prove its fix (photoCacheStress.ts).
 *
 * Usage: bun run check:photo-cache (part of `bun run ci`)
 *        bun run check:photo-cache --stress N [--parallel P]   N runs, P at once (8), each on its own copy
 *        bun run check:photo-cache --assets DIR                one run serving DIR, built already
 * Needs Playwright's Chromium once: bunx playwright install chromium.
 */
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { recipePhotoPath } from "@mise/domain";
import { chromium, devices, type Page } from "playwright";
import sampleHousehold from "../../../fixtures/sample-household.json";
import sampleWeek from "../../../fixtures/sample-week.json";
import { call, repo, startLocalApp, withAgent } from "./localApp";
import { FAILED, stress } from "./photoCacheStress";
import { type Recording, record } from "./recording";

const { values: options } = parseArgs({
  options: { stress: { type: "string" }, parallel: { type: "string", default: "8" }, assets: { type: "string" } },
});
if (options.stress !== undefined) process.exit(await stress(count(options.stress), count(options.parallel)));

/** serviceWorker.js's cache of photos. */
const PHOTOS = "mise-photos-1";

const start = Date.now();
const failures: string[] = [];
let recording: Recording | undefined;
/**
 * What the browser was doing, as `recording` explains it: at the first failing line, and when the run
 * throws, which may be later and for another reason.
 */
const explanations: string[] = [];
function expect(passed: boolean, what: string) {
  console.log(`${passed ? "ok  " : "FAIL"} ${what}`);
  if (!passed) fail(what);
}
function fail(what: string) {
  failures.push(what);
  if (explanations.length === 0 && recording) explanations.push(`At the first failure: ${recording.explain()}`);
}

// On free ports, as `bun run ci` may run in several worktrees at once.
const app = await startLocalApp(undefined, { assets: options.assets });
const url = (path: string) => `http://${app.host}${path}`;
/** The requests for `path` (with any query) that reached the worker, by method. */
const reached = (method: string, path: string) =>
  app.requests.filter((line) => line.startsWith(`${method} ${path}?`) || line.startsWith(`${method} ${path} `)).length;
/**
 * `reached`, once wrangler has logged every request answered so far. It logs each as it answers it, so
 * a request of our own sent now and seen in the log marks the earlier ones as logged, however busy the
 * machine: no fixed wait to miss one or hide an extra.
 */
let marks = 0;
async function settled(method: string, path: string) {
  const mark = `/settled-${++marks}`;
  const deadline = Date.now() + 10_000;
  const never = (cause?: unknown) => new Error(`wrangler never logged ${mark}`, { cause });
  await fetch(url(mark), { signal: AbortSignal.timeout(10_000) }).catch((error) => {
    throw never(error);
  });
  while (!app.requests.some((line) => line.startsWith(`GET ${mark} `))) {
    if (Date.now() > deadline) throw never();
    await Bun.sleep(50);
  }
  return reached(method, path);
}

try {
  const recipe = sampleWeek.recipes.find((each) => each.title === sampleWeek.photographed[0]);
  const id = await withAgent(app.host, async (agent) => {
    await call(agent, "setup_household", sampleHousehold);
    return ((await call(agent, "create_recipe", recipe)) as { id: number }).id;
  });
  const path = recipePhotoPath(id);
  const photo = await fetch(url(path), {
    method: "PUT",
    headers: { "Content-Type": "image/jpeg" },
    body: Bun.file(join(repo, "fixtures/photos/sample-dish.jpg")),
  });
  if (!photo.ok) throw new Error(`Photographing the Recipe: ${photo.status}`);
  const { photoKey } = (await photo.json()) as { photoKey: string };
  const photoUrl = (key: string) => `${path}?v=${encodeURIComponent(key)}`;

  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ ...devices["iPhone 15"] });
    recording = await record(context, { start, host: app.host });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await page.goto(url("/"));
    await workerSettled(page);
    // The household's GETs for the photo so far, after each view: the first fetches it, the rest don't.
    const gets: number[] = [];
    await openRecipe(page, id, photoKey);
    gets.push(await settled("GET", path));
    // A missing cache fails here, and the views after still count their requests.
    const first = await keptWhen(page, path, (urls) => urls.length === 1).catch((error: Error) => error.message);
    expect(
      Array.isArray(first) && first.length === 1,
      `the first view kept the photo in the service worker's ${PHOTOS} cache (${JSON.stringify(first)})`,
    );
    await page.goto(url("/"));
    await openRecipe(page, id, photoKey);
    gets.push(await settled("GET", path));
    await page.reload();
    await openRecipe(page, id, photoKey);
    gets.push(await settled("GET", path));
    expect(
      JSON.stringify(gets) === "[1,1,1]",
      `three views and a reload: only the first reached the household, the service worker answered the rest (${JSON.stringify(gets)})`,
    );

    // A new version of the service worker, as a deploy brings. Playwright can't change the script the
    // browser fetches, but a new script URL installs and activates a worker as new bytes would. An
    // earlier deploy's shell cache, which its `activate` deletes, shows that it ran.
    const activated = await page.evaluate(async () => {
      await caches.open("mise-shell-earlier");
      const registration = await navigator.serviceWorker.register("/sw.js?next");
      const next = registration.installing;
      if (!next) return "no new worker installed";
      // Not `controllerchange`: it fires as the worker starts activating, before `activate`'s cleanup ends.
      const done = new Promise((resolve) =>
        next.addEventListener("statechange", () => next.state === "activated" && resolve("activated")),
      );
      const timedOut = new Promise((resolve) => setTimeout(() => resolve("timed out"), 10_000));
      if ((await Promise.race([done, timedOut])) === "timed out") return "the new worker never activated";
      return (await caches.keys()).includes("mise-shell-earlier") ? "the earlier shell cache was kept" : "activated";
    });
    expect(activated === "activated", `a new version of the service worker activated (${activated})`);
    await page.goto(url("/"));
    // The page registers `/sw.js` as it loads, which isn't `?next`: to the browser that's one more new
    // version. Left to install as the steps below run, it took over mid-navigation in about one run in
    // twenty and the page's script never arrived, so `goto` waited out its timeout.
    await workerSettled(page);
    await openRecipe(page, id, photoKey);
    expect(
      (await settled("GET", path)) === 1,
      `after the new version: still one GET for the photo (${reached("GET", path)})`,
    );

    // A new photo, uploaded from the page as the Recipe's form does: its PUT passes the service worker.
    const replaced = await page.evaluate(
      async ({ path, old }) => {
        const image = await (await fetch(old)).blob();
        const response = await fetch(path, { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: image });
        return response.ok ? ((await response.json()) as { photoKey: string }).photoKey : undefined;
      },
      { path, old: photoUrl(photoKey) },
    );
    expect(
      replaced !== undefined && (await settled("PUT", path)) === 2,
      "replacing the photo from the page reached the household",
    );
    if (replaced === undefined) throw new Error("The photo wasn't replaced");
    await openRecipe(page, id, replaced);
    const afterReplacing = await keptWhen(
      page,
      path,
      (urls) => JSON.stringify(urls) === JSON.stringify([photoUrl(replaced)]),
    );
    expect(
      JSON.stringify(afterReplacing) === JSON.stringify([photoUrl(replaced)]),
      `the photo cache holds only the new photo (${JSON.stringify(afterReplacing)})`,
    );
    // A page still showing the old photo (a copy saved offline) asks for its URL: the household
    // answers with the new photo, `no-cache`, which isn't the old URL's to keep. The worker writes its
    // cache after it answers, and the unchanged cache is there at once, so the read waits for the
    // worker's word that this request's cache work is done.
    const told = await askSettled(page, photoUrl(photoKey));
    const afterOld = told ? await kept(page, path) : "the service worker never said its cache work was done";
    expect(
      JSON.stringify(afterOld) === JSON.stringify([photoUrl(replaced)]),
      `asking for the old photo's URL keeps nothing new (${JSON.stringify(afterOld)})`,
    );

    // Removing the photo and deleting the Recipe, as a person does.
    await page.getByRole("button", { name: "Edit Recipe" }).click();
    await page.getByRole("button", { name: "Remove photo" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove photo" }).click();
    await page.getByRole("status").getByText("Photo removed.").waitFor();
    expect((await settled("DELETE", path)) === 1, "removing the photo reached the household");
    // A photo URL the cache doesn't hold, for a Recipe with no photo now: its 404 drops what was kept.
    const missing = await page.evaluate(async (wrong) => (await fetch(wrong)).status, photoUrl("photos/none"));
    expect(
      missing === 404 && (await keptWhen(page, path, (urls) => urls.length === 0)).length === 0,
      "a 404 for the Recipe's photo dropped its entries",
    );
    await page.getByRole("button", { name: "Delete Recipe" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete Recipe" }).click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    const gone = await withAgent(app.host, async (agent) => {
      const result = (await agent.call("callTool", ["get_recipe", { id }])) as { ok: boolean };
      return !result.ok;
    });
    expect(gone, "deleting the Recipe reached the household");
  } catch (error) {
    // While the browser is open, so the requests it still had open show.
    if (recording) explanations.push(`When it threw: ${recording.explain()}`);
    throw error;
  } finally {
    await browser.close();
  }
} catch (error) {
  fail(String(error));
  console.error(error);
} finally {
  await app.stop();
}
if (failures.length > 0) {
  for (const explanation of explanations) console.error(`\n${explanation}`);
  console.error("");
  console.error(`wrangler's log: ${app.log}`);
  // One line each, which `--stress` groups runs by.
  console.error(`${FAILED} ${failures.length} check(s):`);
  for (const failure of failures) console.error(`- ${failure.split("\n")[0]}`);
  process.exit(1);
}
// Kept only to explain a failure.
await rm(app.log, { force: true });

/** `value` as a count of at least 1, or ends the check saying what was wrong with it. */
function count(value: string): number {
  const n = Number(value);
  if (Number.isInteger(n) && n > 0) return n;
  console.error(`Not a count: ${value}. Usage: bun run check:photo-cache [--stress N [--parallel P] | --assets DIR]`);
  process.exit(2);
}

/**
 * Asks for the photo at `src` from the page, as an `<img>` the page shows would, and waits for the
 * worker's message that the request's cache work is done (serviceWorker.js, `photoSettled`). Returns
 * whether it came within 5 s.
 */
function askSettled(page: Page, src: string): Promise<boolean> {
  return page.evaluate(async (src) => {
    const href = new URL(src, location.href).href;
    const told = new Promise<boolean>((resolve) => {
      const listen = (event: MessageEvent) => {
        if (event.data?.kind !== "photo-settled" || event.data.url !== href) return;
        navigator.serviceWorker.removeEventListener("message", listen);
        resolve(true);
      };
      navigator.serviceWorker.addEventListener("message", listen);
      navigator.serviceWorker.startMessages();
      setTimeout(() => resolve(false), 5_000);
    });
    await (await fetch(src)).blob();
    return told;
  }, src);
}

/** Opens the Recipe's page and waits until its photo, under `key`, has loaded. */
async function openRecipe(page: Page, id: number, key: string) {
  await page.goto(url(`/?recipe=${id}`));
  const src = `${recipePhotoPath(id)}?v=${encodeURIComponent(key)}`;
  await page.waitForFunction(
    (src) =>
      Array.from(document.querySelectorAll("img")).some(
        (img) => img.getAttribute("src") === src && img.complete && img.naturalWidth > 0,
      ),
    src,
  );
}

/**
 * Waits until the worker the app registers as it loads (`/sw.js`, main.tsx) is the active one,
 * activated and in control of the page, with no other installing or waiting. Registers nothing itself,
 * so an app that stops registering, or an install that fails, throws after 10 s with what it saw.
 */
async function workerSettled(page: Page) {
  const state = await page.evaluate(async () => {
    const name = (worker: ServiceWorker | null | undefined) =>
      worker ? `${new URL(worker.scriptURL).pathname}${new URL(worker.scriptURL).search} ${worker.state}` : "none";
    let seen = "no registration";
    for (const deadline = Date.now() + 10_000; Date.now() < deadline; ) {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration) {
        const { installing, waiting, active } = registration;
        const controller = navigator.serviceWorker.controller;
        if (
          !installing &&
          !waiting &&
          active?.state === "activated" &&
          new URL(active.scriptURL).pathname + new URL(active.scriptURL).search === "/sw.js" &&
          controller?.scriptURL === active.scriptURL
        )
          return "settled";
        seen = `installing ${name(installing)}, waiting ${name(waiting)}, active ${name(active)}, controller ${name(controller)}`;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return seen;
  });
  if (state !== "settled") throw new Error(`The app's service worker never settled: ${state}`);
}

/**
 * `kept`, once it satisfies `done`: the service worker answers a photo before it updates its cache (in
 * `waitUntil`), so a read straight after the answer can come too soon. Gives up after 5 s and returns
 * what it read last, or throws what reading last threw.
 */
async function keptWhen(page: Page, path: string, done: (urls: string[]) => boolean): Promise<string[]> {
  for (const deadline = Date.now() + 5_000; ; ) {
    const read = await kept(page, path).then(
      (urls) => ({ urls }),
      (error: Error) => ({ error }),
    );
    if (("urls" in read && done(read.urls)) || Date.now() >= deadline) {
      if ("error" in read) throw read.error;
      return read.urls;
    }
    await Bun.sleep(50);
  }
}

/**
 * The photo URLs the photo cache holds for the Recipe photo at `path`, as path and query. Throws when
 * there is no such cache, as when the service worker renames it, rather than open an empty one.
 */
function kept(page: Page, path: string): Promise<string[]> {
  return page.evaluate(
    async ({ name, path }) => {
      if (!(await caches.has(name))) throw new Error(`The service worker has no ${name} cache`);
      const cache = await caches.open(name);
      return (await cache.keys(path, { ignoreSearch: true })).map((key) => {
        const url = new URL(key.url);
        return url.pathname + url.search;
      });
    },
    { name: PHOTOS, path },
  );
}
