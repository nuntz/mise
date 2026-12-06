# Coding standards

Read at review. The ADRs in `docs/adr/` and the terms in `GLOSSARY.md` are standards too. What
Biome, tsc and `check:private` already catch is not repeated here.

The web screens' rules (heading roles, rows, the five button roles, banners, what a chip's colour
means) are the comments above their rules in `apps/web/src/styles/app.css`, on top of ADR 0020.
`apps/web/test/styles.test.ts` and the one-primary check in `apps/web/test/primaries.ts` enforce the
mechanical part; review the rest against those comments.

A web test finds what a person sees or can do by role, name and text, never by class: a class is
how it looks, and a test that finds by it passes while the person's way to it is gone.

## A test fake keeps the real adapter's contract

A fake does what the real adapter does, no more: same calls, same timing, same failures. A fake
that is kinder than the real thing hides bugs in every screen that leans on it, as the fake client
that fetched on subscribe hid #24. When a fake stands in for an adapter, one test drives both
through the same contract (as `apps/web/test/client.test.ts` does for subscribing).

The screenshot script's `answering` is such a fake, standing in for the Household's answers to the
page: across calls it keeps what the Household would say. A voice start it refused because someone
is talking is followed by availability saying so; answering "available" again hid the very fix the
screen was taken to show.

## A rule the worker and the web share fails a test on each side

A domain rule with more than one caller (the worker's tools and a screen's flags, as `heldRecipe`
and `overrideCovers` in `packages/domain/src/conflicts.ts` are) has, for each of its branches, a
test in each caller that goes red when that branch changes. Otherwise one side can drift while its
suite stays green: with `heldRecipe` ignoring Leftovers, every worker test still passed (#172).
Review breaks each branch the diff touches and names the test that goes red on each side, or asks
for one.

## A check's line can fail

Each assertion in a test or check goes red when the behaviour it names is taken away. A line that
passes either way claims coverage it doesn't give: in #263 the check's "came from the service worker"
line passed with the cache lookup deleted, since any `respondWith` counts, and reading a renamed cache
opened an empty one, so "a 404 dropped its entries" passed on nothing. Review takes away what each new
assertion names (deletes the line it checks, renames what it reads) and names the line that goes red,
or asks for it to be sharpened.

## A check waits for what it reads

A line that reads state another process writes (a service worker's cache or registration, wrangler's
log) waits for that state itself: it polls for what it expects, with a deadline. A wait on a stand-in
(an answer arriving, `controller` being set, a fixed sleep) passes on a fast machine and fails on
CI's: a worker answers a photo before its `waitUntil` writes the cache, and `controller` is set before
activation ends. A line that checks nothing changed can't poll, since the unchanged state is there at
once: it waits for a marker that can only come after the write it guards. A marker covers only what
came before it: `check:photo-cache`'s `settled` proves wrangler logged every request answered so far,
not one a worker sends later. A check that leaves behind something the app treats as a change waits
that change out before its next step: in #272 its `?next` registration made the app's own
`register("/sw.js")` one more new version, which took over mid-navigation in 1 run in 20 until the
check waited for it to settle. Review asks of each wait what it stands for, and whether the line after
it can run before that is true.

## Tightening a parser is a change to stored data

A parser that newly refuses a value (a field made required, an enum narrowed, a format made
stricter) refuses rows already stored, and then every read of the Household throws (#23). Such a
change comes with a migration that brings stored rows into line, or with a stated reason why no
stored row can hold the refused value. `check:export` runs before each deploy as a backstop, not
as the plan.

The same holds for a value newly derived another way (ADR 0034 made a Recipe with no Ingredients
Allergens unknown) and for the copies each device keeps to show offline (`apps/web/src/offline.ts`):
a copy saved before the change is read into line there, or the change says why none can be out of
line. Otherwise a device offline shows what the household no longer says.

## A refresh keeps what someone is typing

New data reaches a mounted screen as props or signals; a refresh never remounts a form. A keyed
`<Show>` or `<Match>` on an object that every refetch replaces throws away unsaved input (#22).

## CI never calls a model

Code that asks an LLM does it through an interface (`Llm`, or pi-ai's `Models` for the agent), and
every test, in `bun test` and the Worker and web suites, runs on a fake (`FakeLlm`, pi-ai's faux
provider). A model's answer varies from run to run and costs money, so a test that calls one is
neither repeatable nor free. Real models are checked by hand with `bun run eval` on the recorded
fixtures in `fixtures/eval/`, whenever a prompt or a model changes; the agent's turns, with
`bun run eval:agent` on the cases in `apps/worker/eval/`.

## A tool's description agrees with the brief

When a brief says how the agent acts through a tool, review reads that tool's entry in `AGENT_TOOLS`
(`apps/worker/src/agent.ts`) and the system prompt against it. The model follows a description over
a brief it never sees, and only `eval:agent` would show the difference: in #160 `set_slot` said to
ask before replacing any dinner, while the brief said a pencilled one is planned at once.

## A late answer acts only on what asked for it

A save, fetch or navigation that finishes after the person has moved on touches only the row, form,
page or focus it started from, and only if that is still the one in view. Shared "which row is being
edited" state closed on completion closes whatever is open by then and throws away its input (#78);
a one-off target kept after its opening sends a later visit to a stale place (#77); a walking-order
move that refocused its arrow when answered pulled the focus back from where the person had taken it
meanwhile (#228). Each change looks right alone; check what else can be current when the promise or
the history entry resolves.

## Focus has somewhere to go

When a keyboard action takes away the focused element (a remove, a move, a refetch that redraws a
`<For>`), the code says where the focus goes, and a test asserts `document.activeElement` in each
case: a neighbour is left, none is (the last line removed, #228), and the answer comes after the
person moved the focus themselves, which it leaves alone. A dropped focus lands on the page, where a
keyboard or screen-reader user has lost their place (#229).

## A partial refresh owes what the last one missed

A full reload heals whatever went wrong before it; a refresh that fetches only what a notice
named does not. Once a load can skip work, what a failed, overtaken or skipped load was asked
for carries into the next one, as `keepFresh`'s owed request and `keepPlannedRecipes`'s
`behind` set do (#165). A filter that decides from state another module saves also accounts
for that module's loads still in flight.

## A screen kept hidden still loads, and misses what was done

A view kept mounted but hidden (`hidden`, `display: none`), so it comes back as it was, keeps
running. Its `keepFresh` loads on every notice while nobody sees it, and loads on mount even when it
is never shown. What the person does in the view on top (a delete, a rename) reaches it only when
that notice's load lands, so for a moment it shows a row that is gone and lets them tap it (#277).
Such a view mounts the first time it shows, turns notices away with `wanted` while hidden and loads
once when it shows again, and drops at once what the view on top deleted, as the Recipes list does.
Review asks of each kept-hidden view what it loads unseen, and what it shows that is no longer true
when it comes back.

## Writes that stand or fall together are one tool call

A tool call runs in one transaction, the only all-or-nothing unit there is. When one write means
nothing without another (an Item created for the Recipe that names it), one tool does both, its
handler calling the others' handlers, and the server decides what the browser would otherwise guess
(#76). Writes that each stand alone, like a Slot's change and then its Leftovers link, may be
chained from a screen.

## A loading placeholder keeps the shape it stands in for

A placeholder promises the layout that replaces it, so nothing jumps when content lands. A change to a
card's thumb, indent or rows changes its placeholder in the same diff, as the Week's cards and
`WeekLoading` do (#147).

## Words on a screen and the briefs doc change together

`docs/agents/agent-briefs.md` names the words a screen shows, and briefs quote it word for word. A
change to a control's label or where it shows updates every bullet there that names it (#147).

## A token or a design rule changed puts the Design System behind

The Design System is synced from `tokens.css` and nothing in CI can read it (ADR 0033). A change to a
token, or to where a design rule applies (which screens carry the large photo, what a colour marks),
says in its report that the Design System is due a re-sync, and which of its README's sections no
longer reads true.

## An upgrade accounts for what upstream changed

A dependency upgrade names, for every behaviour change in the upstream changelog and release
notes, the Mise code that reads the changed state or does what changed, or says that none does. A
release note true of the library can be false of Mise: Pi 1.5 ends a run cut off too often "visibly", but Mise read only failed
answers, so the turn still looked answered until the fix in #153. `bun run upstream-notes <package>
<from> <to>` prints the package's changelog and release notes in between, cut to the entries that
concern the package. A note's own wording doesn't settle what it reaches: judge that from the diff
of the package Mise installs, which `--source` lists and writes to a file. Pi 1.5.2 named an output-cap fix for OpenRouter, but the change was in
pi-ai's shared code and capped Mise's calls too.

A test the upgrade adds runs Mise's own code, its tools and its Household, so it fails when the
change stops reaching Mise: Pi 1.6's `additionalProperties` test first checked a tool the test
built, which passes whatever Mise's tools send (#171). Where the account says tests cover a
change, it names the test. A comment that gives upstream's old behaviour as its reason changes
with the upgrade: `conversation()` credited agents 0.33 for a root that 0.34 leaves to `onStart`.

## A value the deploy log must not show is a secret

The deploy log is public. GitHub masks a secret everywhere, but `::add-mask::` hides only what
prints after it, and a step's `env:` and `with:` print in its header before its script runs: so a
plain variable that a step masks has already shown in that step's header. A value that leads to
the deployment or signs in to it (a hostname, a Pulumi user, an account id) goes in a secret. A
variable is for what is fine to show, or what a job-level `if:` must read, as secrets can't be
read there. The Pulumi stack and its organization are variables: they grant nothing, the job's
`if:` reads the stack, and a mask would cover them only after the first header showed them (#155).
Don't mask a variable: a mask that half-works claims a secrecy the log doesn't keep.
