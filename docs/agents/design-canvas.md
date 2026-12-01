# Drawing a Mise screen on a design canvas

For exploring how a screen should look on a Claude Design canvas (directions to choose between, before
`app.css` changes). The boards draw the screen as the app builds it, so the chosen direction's CSS is
most of the diff.

1. **Install the Mise design system** on the canvas: the design quickstart lists it by name, "Mise design
   system". Its `tokens.json` drives the canvas's colour pickers and text styles; it is re-synced from
   `tokens.css` (ADR 0033), so a token the app has and it lacks means it is due a re-sync.
2. **Copy the app's stylesheets in as support files**, verbatim: `apps/web/src/styles/tokens.css` and
   `apps/web/src/styles/app.css` at `project/tokens.css` and `project/app.css`, sent in the canvas's first
   publish, its `files` naming the repository paths as their sources. Neither imports anything. Each
   board links them after its `support.js` line, then Google Fonts' Fraunces (500, 600, italic 500) and
   Inter (400 to 800), which the token font stacks fall back to where the app self-hosts the variable
   faces.
3. **Draw with the app's markup.** Copy the elements and class names from the component (`Week.tsx` for
   the Week), and every word from `messages.ts`, so a board reads as the screen does. Board-specific
   data stays in the board's script. A dish's photo is `fixtures/photos/sample-dish.jpg`, uploaded to the
   canvas as an asset.
   A sheet or other overlay drawn on a board measures against the board's frame: give the board's root
   `position: relative` and its size, and the board's `<style>` `.sheet-backdrop { position: absolute }`
   and `.sheet { max-height: 92% }` in place of the app's `fixed` and `92dvh`, the same on every board.
4. **Two tweaks on every board**: a theme enum (Daylight, Kitchen mode) that puts `data-theme="kitchen"`
   on the board's root, which is all `tokens.css` needs, and an enum for the case that changes most (for
   a Week card, what kind of Slot it is: Recipe, pencilled, Leftovers, Nothing planned). Every direction is
   judged in both themes and every case.
5. **One board per direction, plus "Now, as built"**: each direction's board is the baseline's markup with
   its own rules in the board's `<style>`. Those rules, named by the app's selectors, are what goes into
   `app.css` once a direction is chosen, and a new colour they need is a new token in `tokens.css`.

Done when every direction is a board, each differing from "Now" only by its own `<style>` rules and any
markup change it names, and each reads in both themes.

## The app icon

The icon isn't a screen: it has no markup or `app.css`, and kitchen mode never shows it, so steps 2 to 5
give way to these. Each direction is its own 512 board, the full-bleed drawing that becomes `icon.svg`,
taking a `size` and a corner `radius` as props. One comparison board `<dc-import>`s every direction, "Now,
as built" first, at the sizes it ships at: a home screen's 60 with its label, iOS's 180, Android's circle
crop (the maskable safe zone is the middle 80%), and the 32 and 16 favicons. Its tweak is the
surroundings, a light and a dark wallpaper and tab bar, in place of the theme. Colours are tokens'
values: `icon.svg` takes daylight hexes, as `styles.test.ts` checks.

Building the chosen one: put its drawing in `apps/web/public/icons/icon.svg` (a font's letters as
outlines), run `bun run icons` to render the PNGs, and commit them together.

## Building the chosen board

The board's markup is the spec as much as its `<style>` rules. Build it class by class: a component the
app already has, reused where the board drew an element, keeps the classes the board puts on it, or
adds a wrapper that carries them. The layout rules key on those classes: a `.row`'s child without
`row-lead`, `row-body` or `row-end` wraps under it at full width, which is how Plan it's day thumb once
filled its row (#159). The issue's words win over the board's, which can predate the last decision.
Check it with `bun run screenshot --screens --only <screen>` beside the board, in each of its variants.

## Re-syncing the Design System

Values come from `tokens.css`; the README's prose is kept across a re-sync (ADR 0033), so what it owes
is in commit messages. Its `tokens.json` records the commit it was last synced at:
`git log --grep='is due a re-sync' <that commit>..origin/master` lists the merges since that owe one.
Each change's note names the README sections that no longer read true, and a squash-merged pull
request holds one note per commit in it. Rewrite every section named, then record the new commit.
