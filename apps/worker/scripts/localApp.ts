/**
 * Mise as a phone reaches it, run locally for the scripts that drive it in a browser: the PWA built
 * (its service worker included) and served by `wrangler dev` on a fresh, throwaway store, as
 * `bun run screenshot` and `bun run check:photo-cache` run it.
 */
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { HOUSEHOLD_AGENT } from "@mise/domain";
import { AgentClient } from "agents/client";

export const repo = join(import.meta.dir, "../../..");

export async function run(command: string[], cwd: string) {
  const child = Bun.spawn(command, { cwd, stdout: "inherit", stderr: "inherit" });
  if ((await child.exited) !== 0) throw new Error(`${command.join(" ")} failed`);
}

/**
 * Passes `wrangler dev`'s errors on, less the one the screenshots' seed causes on purpose: the DNS
 * failure of the link it imports from a host that never resolves, and the stack line under it. Any
 * later one shows.
 */
async function passOnErrors(stderr: ReadableStream<Uint8Array>) {
  let expected = true;
  let underIt = false;
  let rest = "";
  const decoder = new TextDecoder();
  const reader = stderr.getReader();
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    const lines = (rest + decoder.decode(read.value, { stream: true })).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) {
      if (expected && line.includes("failed to lookup address information")) {
        [expected, underIt] = [false, true];
        continue;
      }
      // workerd puts a blank line between the error and its stack.
      if (underIt && (line.trim() === "" || line.trimStart().startsWith("stack:"))) continue;
      underIt = false;
      process.stderr.write(`${line}\n`);
    }
  }
  if (rest) process.stderr.write(rest);
}

/**
 * Keeps each request line wrangler logs (`GET /path?query 200 OK (3ms)`) in `requests`, and calls
 * `onReady` when it says it is serving.
 */
async function keepRequests(stdout: ReadableStream<Uint8Array>, requests: string[], onReady: () => void) {
  let rest = "";
  const decoder = new TextDecoder();
  const reader = stdout.getReader();
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    const lines = (rest + decoder.decode(read.value, { stream: true })).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) {
      // Wrangler colours its log, and prefixes it with its level.
      if (Bun.stripANSI(line).includes("Ready on http://")) onReady();
      const request = Bun.stripANSI(line).match(/\b(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS) \/\S*.*/);
      if (request) requests.push(request[0]);
    }
  }
}

export type LocalApp = {
  host: string;
  /** Every request that reached the worker so far, as wrangler logs it: `GET /path?query 200 OK (3ms)`. */
  requests: string[];
  /** Stops wrangler and deletes its store. */
  stop(): Promise<void>;
};

/**
 * Ports no one was listening on a moment ago, as many as asked for and all different. Another process
 * may take one before wrangler does: `startLocalApp` then tries again on others.
 */
function freePorts(count: number): number[] {
  const servers = Array.from({ length: count }, () => Bun.serve({ port: 0, fetch: () => new Response() }));
  const ports = servers.map((server) => server.port);
  for (const server of servers) server.stop(true);
  if (ports.some((port) => !port)) throw new Error("No free port to run the app on");
  return ports as number[];
}

/**
 * Builds the PWA and serves it from a fresh store on `port`, with the inspector a thousand above, so
 * worktrees can each run one; with no port, on free ones, trying others when one is taken meanwhile.
 * The caller is signed in as cook@example.com.
 */
export async function startLocalApp(port?: number): Promise<LocalApp> {
  await run(["bun", "run", "--filter", "@mise/web", "build"], repo);
  for (let attempt = 1; ; attempt++) {
    const [appPort, inspectorPort] = port === undefined ? freePorts(2) : [port, port + 1000];
    const app = await serve(appPort ?? 0, inspectorPort ?? 0);
    if (app !== "exited") return app;
    // Most likely the port was taken; its errors are above.
    if (port !== undefined || attempt === 3)
      throw new Error(`wrangler dev exited before serving on localhost:${appPort}`);
  }
}

/**
 * Runs `wrangler dev` on the ports, from a fresh store. Waits for its own word that it is serving, not
 * for an answer on the port, which another worktree's app may give.
 */
async function serve(appPort: number, inspectorPort: number): Promise<LocalApp | "exited"> {
  const host = `localhost:${appPort}`;
  // The store and wrangler's temporary files go on disk unless TMPDIR is set, as in `ci:summary`: a
  // RAM-disk /tmp fills when several worktrees take screens at once.
  const tmp = process.env.TMPDIR || join(repo, "node_modules", ".cache", "tmp");
  await mkdir(tmp, { recursive: true });
  const store = await mkdtemp(join(tmp, "mise-local-"));
  const worker = Bun.spawn(
    [
      "bunx",
      "wrangler",
      "dev",
      "--port",
      String(appPort),
      "--inspector-port",
      String(inspectorPort),
      "--persist-to",
      store,
      "--var",
      "DEV_CALLER_EMAIL:cook@example.com",
    ],
    { cwd: join(import.meta.dir, ".."), env: { ...process.env, TMPDIR: tmp }, stdout: "pipe", stderr: "pipe" },
  );
  const requests: string[] = [];
  const ready = Promise.withResolvers<"ready">();
  void passOnErrors(worker.stderr);
  void keepRequests(worker.stdout, requests, () => ready.resolve("ready"));
  const stop = async () => {
    worker.kill();
    await worker.exited;
    await rm(store, { recursive: true, force: true });
  };
  let timer: Timer | undefined;
  const started = await Promise.race([
    ready.promise,
    worker.exited.then(() => "exited" as const),
    new Promise<"timed out">((resolve) => {
      timer = setTimeout(() => resolve("timed out"), 60_000);
    }),
  ]);
  // Or the process waits out the timer before it can end.
  clearTimeout(timer);
  if (started !== "ready") {
    await stop();
    if (started === "exited") return "exited";
    throw new Error(`wrangler dev never said it was serving on ${host}`);
  }
  // Serving, and the built files with it.
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      if ((await fetch(`http://${host}/`)).ok) return { host, requests, stop };
    } catch {}
    await Bun.sleep(500);
  }
  await stop();
  throw new Error(`wrangler dev never answered on ${host}`);
}

/** Calls one of the Household's tools, and throws if it refuses. */
export async function call(agent: AgentClient, name: string, input: unknown) {
  const result = (await agent.call("callTool", [name, input])) as
    | { ok: true; value: unknown }
    | { ok: false; error: { code: string; message: string } };
  if (!result.ok) throw new Error(`${name}: ${result.error.code}: ${result.error.message}`);
  return result.value;
}

/** Opens a connection to the Household on `host` for `seeding`, and closes it after; returns what `seeding` does. */
export async function withAgent<T>(host: string, seeding: (agent: AgentClient) => Promise<T>): Promise<T> {
  const agent = new AgentClient({ ...HOUSEHOLD_AGENT, host });
  try {
    return await seeding(agent);
  } finally {
    agent.close();
  }
}
