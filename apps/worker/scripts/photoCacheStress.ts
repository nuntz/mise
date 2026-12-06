/**
 * `bun run check:photo-cache --stress N [--parallel P]`: builds the app once, then runs the check N
 * times, P at once, each run in its own process serving its own fresh copy of the build (`--assets`),
 * which is what #272's flake needed to show. Prints a line for each failing run, naming the file that
 * keeps its whole output, then the failures by line; returns the exit code, 1 if any run failed.
 */
import { closeSync, openSync } from "node:fs";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { buildWeb, repo, scratch } from "./localApp";

const CHECK = join(import.meta.dir, "photoCache.ts");
/** How a failing run of the check starts its list of failures, one `- ` line each, which runs are grouped by. */
export const FAILED = "The photo cache failed";

export async function stress(runs: number, parallel: number): Promise<number> {
  await buildWeb();
  const tmp = await scratch();
  const dist = join(repo, "apps/web/dist");
  console.log(`Running check:photo-cache ${runs} times, ${Math.min(parallel, runs)} at once, each on a fresh copy.`);
  const failed: string[][] = [];
  let started = 0;
  const runner = async () => {
    while (started < runs) {
      const run = ++started;
      const copy = await mkdtemp(join(tmp, `mise-photo-cache-run${run}-`));
      const output = `${copy}.log`;
      await cp(dist, copy, { recursive: true });
      // One file for both, appended to, so the lines keep their order.
      const file = openSync(output, "a");
      const code = await Bun.spawn(["bun", CHECK, "--assets", copy], {
        cwd: join(import.meta.dir, ".."),
        stdin: "ignore",
        stdout: file,
        stderr: file,
      }).exited;
      closeSync(file);
      await rm(copy, { recursive: true, force: true });
      if (code === 0) {
        await rm(output, { force: true });
        continue;
      }
      const reasons = failuresIn(await Bun.file(output).text());
      failed.push(reasons);
      console.log(`run ${run} failed: ${reasons.join("; ")}\n  ${output}`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, runs) }, runner));

  console.log(`\n${failed.length} of ${runs} runs failed.`);
  const byLine = new Map<string, number>();
  for (const line of failed.flat().map(general)) byLine.set(line, (byLine.get(line) ?? 0) + 1);
  for (const [line, times] of [...byLine].sort((a, b) => b[1] - a[1]))
    console.log(`${String(times).padStart(5)}× ${line}`);
  return failed.length > 0 ? 1 : 0;
}

/**
 * The failures a run's output lists under `FAILED`, one line each; else, as when it
 * ended before it could list them, its last line.
 */
function failuresIn(output: string): string[] {
  const lines = output.split("\n").filter((line) => line.trim() !== "");
  const summary = lines.map((line) => line.startsWith(FAILED)).lastIndexOf(true);
  const listed = summary === -1 ? [] : lines.slice(summary + 1).filter((line) => line.startsWith("- "));
  if (listed.length > 0) return listed.map((line) => line.slice(2));
  return [lines.at(-1) ?? "no output"];
}

/**
 * A failure less what differs between runs: the value a line saw, in brackets at its end (a list or a
 * count, not a sentence naming what went wrong), and ports.
 */
function general(failure: string): string {
  return failure.replace(/ \((\[|\{|\d).*\)$/, "").replace(/localhost:\d+/g, "localhost");
}
