/**
 * What a browser context did, kept so that a check's failure explains itself: each request the pages
 * and service workers make, and each change of a page's service-worker registration, with times since
 * the check started. Set up per context, so a check can record each browser it drives (#273).
 */
import type { BrowserContext, Request } from "playwright";

export type Recording = {
  /** The requests still open, then the last 80 events, as lines to print. */
  explain(): string;
};

type Event = { at: number; text: string };

/**
 * Records `context` from now on. `start` is when the check began (`Date.now()`); `host` is the app's,
 * whose URLs show as path and query alone.
 */
export async function record(context: BrowserContext, { start, host }: { start: number; host: string }) {
  const events: Event[] = [];
  const open = new Map<Request, Event>();
  const note = (text: string, at = Date.now()) => {
    const event = { at, text };
    events.push(event);
    return event;
  };
  const describe = (request: Request) => {
    const url = new URL(request.url());
    const where = url.host === host ? `${url.pathname}${url.search}` : url.href.slice(0, 120);
    return `${request.serviceWorker() ? "worker" : "page"} ${request.method()} ${where}`;
  };
  context.on("request", (request) => open.set(request, note(`→ ${describe(request)}`)));
  context.on("requestfinished", async (request) => {
    const at = Date.now();
    open.delete(request);
    const response = await request.response().catch(() => null);
    const answer = response ? `${response.status()}${response.fromServiceWorker() ? " from the worker" : ""}` : "";
    note(`← ${describe(request)} ${answer}`.trimEnd(), at);
  });
  context.on("requestfailed", (request) => {
    open.delete(request);
    note(`✗ ${describe(request)} failed: ${request.failure()?.errorText ?? "no reason given"}`);
  });
  await context.exposeBinding(BINDING, (_source, text: string) => void note(`worker: ${text}`));
  await context.addInitScript(watchWorkers, BINDING);

  const line = ({ at, text }: Event) => `  +${((at - start) / 1000).toFixed(3)}s ${text}`;
  const inOrder = (list: Event[]) => [...list].sort((a, b) => a.at - b.at);
  return {
    explain() {
      const last = 80;
      const stillOpen = inOrder([...open.values()]);
      return [
        `Requests still open (${stillOpen.length}):`,
        ...stillOpen.map(line),
        `The last ${Math.min(last, events.length)} of ${events.length} events, since the check started at ${new Date(start).toISOString()}:`,
        ...inOrder(events).slice(-last).map(line),
      ].join("\n");
    },
  } satisfies Recording;
}

const BINDING = "__miseRecordWorker";

/**
 * Runs in each page as it loads (so it is serialized: nothing from outside it): reports the page's
 * controller, then its registration's installing, waiting and active workers each time one changes,
 * and each `controllerchange`. Registers nothing; until the app registers, it looks again every 50 ms.
 */
function watchWorkers(binding: string) {
  if (window !== window.top || !("serviceWorker" in navigator) || !location.protocol.startsWith("http")) return;
  const report = (text: string) => {
    const send = (window as unknown as Record<string, ((text: string) => Promise<void>) | undefined>)[binding];
    send?.(text).catch(() => {});
  };
  const name = (worker: ServiceWorker | null | undefined) =>
    worker ? `${new URL(worker.scriptURL).pathname}${new URL(worker.scriptURL).search} ${worker.state}` : "none";
  const slots = (registration: ServiceWorkerRegistration) =>
    `installing ${name(registration.installing)}, waiting ${name(registration.waiting)}, active ${name(registration.active)}`;
  const watched = new WeakSet<ServiceWorker>();
  const watch = (registration: ServiceWorkerRegistration, worker: ServiceWorker | null) => {
    if (!worker || watched.has(worker)) return;
    watched.add(worker);
    worker.addEventListener("statechange", () => report(`${name(worker)}; now ${slots(registration)}`));
  };
  const follow = (registration: ServiceWorkerRegistration) => {
    report(`registration found: ${slots(registration)}`);
    for (const worker of [registration.installing, registration.waiting, registration.active])
      watch(registration, worker);
    registration.addEventListener("updatefound", () => {
      watch(registration, registration.installing);
      report(`updatefound: ${slots(registration)}`);
    });
  };
  const container = navigator.serviceWorker;
  report(`page ${location.pathname}${location.search} loading, controller ${name(container.controller)}`);
  container.addEventListener("controllerchange", () =>
    report(`controllerchange: controller ${name(container.controller)}`),
  );
  const find = () =>
    container.getRegistration().then(
      (registration) => (registration ? follow(registration) : setTimeout(find, 50)),
      (error) => report(`getRegistration failed: ${error}`),
    );
  void find();
}
