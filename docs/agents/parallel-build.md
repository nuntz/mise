# Parallel builds

Building a spec's tickets at the same time, each in its own worktree (`/implement-spec`, or agents
started with `isolation: "worktree"`). The ticket says what to build; this doc says what the repo
needs from a worktree, so the orchestrator's brief can point here instead of restating it.

## A worktree

- It starts at `master`, not at the integration branch. Bring it up with
  `git merge --ff-only <integration branch>`, then `bun install`.
- It takes screens on its own `SCREENSHOT_PORT` (8800 plus the ticket's last two digits), or it
  shoots another worktree's app.
- Its shell runs only commands it can tell stay inside the worktree. Edit with the file tools, not
  Python or heredocs; run one plain git command per call; wait on a background run with Monitor, not
  `sleep` or `timeout bash -c`. Each refused command costs a turn.

## Screens

Any change under `apps/web/src` makes every screen stale, and every ticket merged into the
integration branch is such a change. In a worktree, `screenshot --check` can't stay clean while other
tickets land. An implementer that keeps retaking every screen to get it clean is chasing the tip: a
full retake is about 330 screens and 20 minutes on a loaded machine, and in #228 two implementers
each took five before reporting.

- An implementer retakes only its ticket's screens
  (`--only <words> --variants daylight,kitchen,pseudo`), reads them, and leaves `--check` alone.
- After the last merge, the orchestrator retakes every screen once on the integration branch and
  runs `--check`. The check is a hash of `apps/web/src`, so a worktree's screens can be copied into
  the main checkout's `dist/screens` when its `apps/web/src` matches the integration head.

## Merging

- An implementer merges the integration tip once, when its ticket is done, runs
  `bun run ci:summary` there, and reports. When the tip moves after that, the orchestrator merges the
  branch and settles any conflict, then runs lint, the typecheck and the web tests on the result.
- Tickets of one spec often share files (a screen's component, `messages.ts`, `app.css`, its test
  file, `screenshot.ts`). New code and tests go beside the code they belong with, never at the end of
  a file, so a conflict is two blocks side by side and keeping both resolves it.

## Load

Seven implementers at once overload a workstation, and worker tests then time out. `ci:summary`
says when a step failed only on timeouts: rerun those files alone. CI and screenshots keep their
temporary files under `node_modules/.cache/tmp` unless `TMPDIR` is set, so parallel runs don't fill
a RAM-disk `/tmp` (`SQLITE_FULL`).
