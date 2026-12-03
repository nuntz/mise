import { expect, test } from "bun:test";
import { timedOutFiles, tmpDir } from "./ci-summary";

test("CI keeps its temporary files on disk in the checkout, unless TMPDIR names a place", () => {
  expect(tmpDir({})).toEndWith("/node_modules/.cache/tmp");
  expect(tmpDir({ TMPDIR: "" })).toEndWith("/node_modules/.cache/tmp");
  expect(tmpDir({ TMPDIR: "/var/tmp" })).toBe("/var/tmp");
});

// vitest's report of a failing run, as `bun run --filter` prefixes it.
const report = (...failures: string[][]) =>
  ["@mise/worker test:  ❯ test/calendar.test.ts (12 tests | 12 skipped)", ...failures.flat()]
    .map((line) => (line.startsWith("@") ? line : `@mise/worker test: ${line}`))
    .join("\n");

const hookTimeout = [
  " FAIL  test/calendar.test.ts [ test/calendar.test.ts ]",
  "Error: Hook timed out in 10000ms.",
  'If this is a long-running hook, pass a timeout value as the last argument or configure it globally with "hookTimeout".',
  " ❯ test/calendar.test.ts:14:1",
];
const testTimeout = [
  " FAIL  test/daySheet.test.ts > a day's sheet lists its meals",
  "Error: Test timed out in 5000ms.",
  " ❯ test/daySheet.test.ts:40:1",
];
const assertion = [
  " FAIL  test/recipes.test.ts > a Recipe keeps its title",
  "AssertionError: expected 'Pasta' to be 'Soup'",
  " ❯ test/recipes.test.ts:22:5",
];

test("a run that failed only on timeouts names each file that timed out, once", () => {
  expect(timedOutFiles(report(hookTimeout, testTimeout, testTimeout))).toEqual([
    "@mise/worker test/calendar.test.ts",
    "@mise/worker test/daySheet.test.ts",
  ]);
});

test("a run with any failure besides a timeout is not put down to load", () => {
  expect(timedOutFiles(report(hookTimeout, assertion))).toBeUndefined();
});

test("a step that failed with no test failing, as a build does, is not put down to load", () => {
  expect(timedOutFiles("error TS2304: Cannot find name 'waitFor'.")).toBeUndefined();
});
