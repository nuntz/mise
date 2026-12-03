/**
 * Runs `bun run ci` one step at a time and prints only what an agent needs: each step's result, the
 * failing step's error lines, and `exit=N`. The full output goes to `.ci.log`. It exits with CI's
 * status, so `bun run ci:summary` can be piped or chained without losing it.
 *
 *   bun run ci:summary
 *
 * The steps are read from the `ci` script in package.json, so the two can't drift apart. Like `&&`,
 * it stops at the first failing step. A step whose every failure is a test timing out says so, with the
 * machine's load and the files to rerun alone: on a busy machine that is load, not the change.
 * The steps keep their temporary files on disk in the checkout (see `tmpDir`).
 */
import { mkdir } from "node:fs/promises";
import { availableParallelism, loadavg } from "node:os";
import { join } from "node:path";

const LOG = ".ci.log";
/** Lines from a failing step worth showing: compiler, linter and test-runner errors. */
const ERROR =
  /\berror\b|\bfail(ed|ure)?\b|\bFAIL\b|[✗×✖❯]|Assertion|Expected|Received|^\s*at .+:\d+:\d+|^\s*[-+] |:\d+:\d+/i;
/** Lines that match ERROR but are passing summaries or known noise. */
const NOISE = /^\s*0 fail|\b0 errors?\b|npm notice|Using secrets defined in|NOSENTRY|Install @types\/node/i;
const MAX_LINES = 80;
const TAIL = 40;

/** Where a test failure starts: vitest's `FAIL  <file> > <test>` or `FAIL  <file> [ <file> ]`. */
const FAIL = /^(?:(@\S+) \S+: )?\s*FAIL\s+(\S+)/;
/** A failure's error line: `Error: …`, `AssertionError: …`. */
const FAILURE_ERROR = /\b\w*Error: /;
const TIMEOUT = /\b(?:Test|Hook) timed out in \d+ms/;

/**
 * The files of a step's failing tests, as `<package> <file>`, when every failure is a test or hook
 * timing out; undefined when any failed otherwise, or no test failed (a build or a linter).
 */
export function timedOutFiles(output: string): string[] | undefined {
  const files = new Set<string>();
  let errors = 0;
  for (const line of output.split("\n")) {
    const fail = FAIL.exec(line);
    if (fail) files.add([fail[1], fail[2]].filter(Boolean).join(" "));
    else if (FAILURE_ERROR.test(line)) {
      if (!TIMEOUT.test(line)) return undefined;
      errors++;
    }
  }
  return files.size > 0 && errors > 0 ? [...files] : undefined;
}

/**
 * Where CI keeps temporary files: TMPDIR when set, else `node_modules/.cache/tmp` on disk. `/tmp` is
 * often a RAM disk that other projects fill too, and the worker tests' SQLite stores then fail with
 * SQLITE_FULL, worst when several worktrees run CI at once.
 */
export function tmpDir(env: Record<string, string | undefined>): string {
  return env.TMPDIR || join(import.meta.dir, "..", "node_modules", ".cache", "tmp");
}

async function main() {
  const tmp = tmpDir(process.env);
  await mkdir(tmp, { recursive: true });
  const pkg = (await Bun.file("package.json").json()) as { scripts: Record<string, string> };
  const ci = pkg.scripts.ci;
  if (!ci) {
    console.error('package.json has no "ci" script.');
    process.exit(2);
  }
  const steps = ci.split("&&").map((step) => step.trim());

  // A writer doesn't truncate: a shorter run would leave the last run's tail, failures included.
  await Bun.write(LOG, "");
  const log = Bun.file(LOG).writer();
  let exitCode = 0;
  for (const step of steps) {
    const started = performance.now();
    const proc = Bun.spawn(["sh", "-c", `${step} 2>&1`], {
      stdout: "pipe",
      env: { ...process.env, TMPDIR: tmp, FORCE_COLOR: "0", NO_COLOR: "1" },
    });
    const output = stripAnsi(await new Response(proc.stdout).text());
    const code = await proc.exited;
    const seconds = Math.round((performance.now() - started) / 1000);
    log.write(`\n===== ${step} (exit ${code}, ${seconds}s) =====\n${output}`);

    if (code === 0) {
      console.log(`✓ ${step} (${seconds}s)`);
      continue;
    }
    console.log(`✗ ${step} (exit ${code}, ${seconds}s)`);
    const lines = output.split("\n");
    const errors = lines.filter((line) => ERROR.test(line) && !NOISE.test(line));
    const shown = errors.length >= 3 ? errors : lines.slice(-TAIL);
    for (const line of shown.slice(0, MAX_LINES)) console.log(`  ${line}`);
    if (shown.length > MAX_LINES) console.log(`  … ${shown.length - MAX_LINES} more lines in ${LOG}`);
    const timedOut = timedOutFiles(output);
    if (timedOut) {
      const load = loadavg()[0]?.toFixed(0);
      console.log(`  Only timeouts, at load ${load} on ${availableParallelism()} cores: rerun these files alone.`);
      for (const file of timedOut) console.log(`    ${file}`);
    }
    exitCode = code;
    break;
  }
  await log.end();

  console.log(`Full log: ${LOG}`);
  console.log(`exit=${exitCode}`);
  process.exit(exitCode);
}

function stripAnsi(text: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI escapes start with ESC.
  return text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
}

if (import.meta.main) await main();
