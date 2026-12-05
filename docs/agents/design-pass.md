# Design passes

A design pass reviews one surface's UX/UI, fixes what breaks a written rule, and files what needs a
decision. Each pass's brief names its surface: its files, what's in and out of scope, and what
earlier reviews decided. This doc holds what every pass shares. Read `git log` for the passes
before it and leave other surfaces alone.

## Skills

- `impeccable` for the critique: its rubric, and its detector on the surface's markup (it reads no
  layout, so an empty result is not a clean one). Add one independent reviewer subagent, given the
  screens and the rules but not your findings.
- `mobile-native` and `break-ui` for what a phone and worst-case data do.
- `mattpocock-skills:tdd` for each fix.

Where a skill's advice conflicts with a rule in this repo, the repo wins: report the conflict.

## What binds a pass

- The comments above the rules in `apps/web/src/styles/app.css`: heading roles, rows, the five
  button roles with one primary per screen or sheet, a control disabled for an outside reason says
  why, banners, what each chip colour means, a sheet's close at its right edge and its foot in view.
- `tokens.css` and ADR 0020 and 0033: tokens only; kitchen mode changes colour and size, never layout.
- `CODING_STANDARDS.md`, the ADRs and SPEC sections the brief names, `docs/agents/agent-briefs.md`
  (a changed label changes there in the same diff) and `GLOSSARY.md` for every word a screen shows.
- The AI disclosure under the composer and every confirmation's wording keep their exact words.

## Seeing it

`bun run screenshot --screens --only <words> --variants daylight,kitchen,pseudo` is the only
real-browser view. Judge at phone width in all three variants. Add the surface's missing states to
`screens()` in `apps/worker/scripts/screenshot.ts`, opened by markup, not by label, with
`focus: pageTop` for a page's first screenful. To read several screens at once, tile them:
`magick montage a.png b.png c.png -tile 3x1 -geometry 590x+8+0 out.png`.

The local Household has no model, so the chat's states come from `answering`: a screen answers the
page's own calls over its socket with fictional Turns, and every other call reaches the local
Household. Its answers keep the Household's contract across calls (see CODING_STANDARDS, "A test
fake keeps the real adapter's contract"). Never use `bun run transcript` output in a screen, commit
or issue.

## Steps

1. Read the surface's files, the binding documents and the earlier reviews the brief names.
2. Add the missing screens; take every screen of the surface in all three variants.
3. Critique each screen against the rules, then for what a person meets: what each control says it
   is, where focus lands, how states are told apart, what a refusal says would make it work, tap
   targets against `--touch-min`, contrast in both themes, wrapping in the pseudo-locale, and each
   label and sentence against `GLOSSARY.md`: the term it names, as defined there, and none of an
   _Avoid_ list's words.
4. Sort every finding, each with the screen it shows in (or "read, not seen"), the rule or reason it
   breaks, and the smallest change that fixes it:
   - **Defect**: breaks a written rule or is plainly broken (clipping, a target under 44px,
     contrast, a banner covering a control, focus in the wrong place). Fix it.
   - **Decision**: moving a control, new wording, a new pattern, or anything an ADR or any issue,
     open or closed, speaks to. Search the open issues first (`gh issue list --search`): one that
     already asks the question gets a comment, not a fix and not a new issue. Otherwise file one
     issue each, labelled `needs-triage`, with the screen and the options.
5. For each fix, a test in the matching file under `apps/web/test` that asserts what a person sees or
   can do, found the way `CODING_STANDARDS.md` says a web test finds it. A fix only layout shows (a
   width, a height, a wrap) is a rule in `styles.test.ts`, since jsdom lays nothing out; say so in the report.
6. Done when `bun run ci:summary` and `bun run screenshot --check` are both clean. Any change under
   `apps/web/src` makes every screen stale, so retake the affected screens while fixing and every
   screen once at the end.

## Constraints

- Work on a branch and commit; `master` takes changes only through a pull request.
- No new dependency, no CSS framework, no hex colour or pixel type size in `app.css`. A new colour or
  size is a new token, and the report says the Design System is due a re-sync.
- Never skip or weaken a test to get green. CI never calls a model, and neither does a pass.
- The Design System artifact and earlier review canvases are outside the repo; never claim to have
  checked against them.

## Report

The screens added and the states only read; each defect fixed with its screen and its test; each
decision filed with its link; which other surfaces' screens were retaken because a shared file
changed; what was judged fine that a later pass might question; what could not be seen.

After the report, the decisions are grilled with the user (`/grill-with-docs`), which records the
words they settle in `GLOSSARY.md` and the ADRs, and each issue's decision as its `## Agent Brief`,
labelled `ready-for-agent`. `/to-spec` then writes the pass's spec issue ("Spec: the {surface}'s
design pass N, the decided findings", as #225 and #247 are), with the tickets as its sub-issues, their
blockers as native blocking links, and each brief's summary ending "Part of #N (stories …)". The pass's
branch is pushed, and `/implement-spec` builds the spec from it (`docs/agents/parallel-build.md`).
