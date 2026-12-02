---
name: Mise
description: A family meal planner for the phone in your hand, the aisle with no signal and the counter with wet hands.
colors:
  surface: "#fffdf9"
  surface-raised: "#f4efe7"
  line: "#e8e2d9"
  line-control: "#948b81"
  line-dashed: "#d6cec3"
  ink: "#1a1714"
  ink-muted: "#6b645c"
  plum: "#7a1f3d"
  plum-ink: "#6a1534"
  plum-soft: "#f7e4ea"
  plum-line: "#d9a9ba"
  on-plum: "#ffffff"
  chip: "#f1ebe2"
  chip-ink: "#3a332c"
  warn: "#a4201a"
  warn-soft: "#fce8e6"
  amber: "#7a4b00"
  amber-soft: "#fff3d6"
  leaf: "#2e6b33"
  leaf-soft: "#e3f2e4"
  photo-placeholder: "#c8a98a"
  on-photo: "#ffffff"
  scrim: "#000000c7"
  backdrop: "#1a171473"
typography:
  display:
    fontFamily: "Fraunces Variable, Fraunces, Georgia, Times New Roman, serif"
    fontSize: "34px"
    fontWeight: 600
    lineHeight: "36px"
    letterSpacing: "-0.01em"
  title:
    fontFamily: "Fraunces Variable, Fraunces, Georgia, Times New Roman, serif"
    fontSize: "24px"
    fontWeight: 600
    lineHeight: "28px"
  title-sm:
    fontFamily: "Fraunces Variable, Fraunces, Georgia, Times New Roman, serif"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: "24px"
  title-card:
    fontFamily: "Fraunces Variable, Fraunces, Georgia, Times New Roman, serif"
    fontSize: "18px"
    fontWeight: 600
    lineHeight: "22px"
  numeral:
    fontFamily: "Fraunces Variable, Fraunces, Georgia, Times New Roman, serif"
    fontSize: "18px"
    fontWeight: 600
    lineHeight: "20px"
  step:
    fontFamily: "Inter Variable, Inter, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "22px"
    fontWeight: 500
    lineHeight: "32px"
  item:
    fontFamily: "Inter Variable, Inter, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "17px"
    fontWeight: 600
    lineHeight: "21px"
  field:
    fontFamily: "Inter Variable, Inter, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: "22px"
  body:
    fontFamily: "Inter Variable, Inter, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: "22px"
  button:
    fontFamily: "Inter Variable, Inter, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "15px"
    fontWeight: 700
    lineHeight: "20px"
  meta:
    fontFamily: "Inter Variable, Inter, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: "19px"
  strip:
    fontFamily: "Inter Variable, Inter, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "13px"
    fontWeight: 600
    lineHeight: "18px"
  chip:
    fontFamily: "Inter Variable, Inter, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "12px"
    fontWeight: 700
    lineHeight: "16px"
  label:
    fontFamily: "Inter Variable, Inter, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "12px"
    fontWeight: 800
    lineHeight: "16px"
    letterSpacing: "0.1em"
rounded:
  sm: "6px"
  md: "12px"
  lg: "16px"
  full: "9999px"
spacing:
  space-1: "4px"
  space-2: "8px"
  space-3: "12px"
  space-4: "16px"
  space-5: "20px"
  space-6: "24px"
  space-8: "32px"
components:
  button-primary:
    backgroundColor: "{colors.plum}"
    textColor: "{colors.on-plum}"
    typography: "{typography.button}"
    rounded: "{rounded.full}"
    padding: "8px 16px"
    height: "52px"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.button}"
    rounded: "{rounded.full}"
    padding: "8px 16px"
    height: "52px"
  button-row:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.strip}"
    rounded: "{rounded.full}"
    padding: "8px 12px"
    height: "44px"
  button-row-current:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.surface}"
  button-quiet:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-muted}"
    typography: "{typography.button}"
    rounded: "{rounded.full}"
    padding: "8px 16px"
  button-danger:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.warn}"
    typography: "{typography.button}"
    rounded: "{rounded.full}"
    padding: "8px 16px"
    height: "52px"
  icon-button:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.ink}"
    rounded: "{rounded.full}"
    size: "44px"
  icon-button-primary:
    backgroundColor: "{colors.plum}"
    textColor: "{colors.on-plum}"
    rounded: "{rounded.full}"
    size: "44px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.field}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
    height: "48px"
  segmented:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.ink}"
    typography: "{typography.button}"
    rounded: "{rounded.md}"
    padding: "4px"
  segmented-selected:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.surface}"
  chip:
    backgroundColor: "{colors.chip}"
    textColor: "{colors.chip-ink}"
    typography: "{typography.chip}"
    rounded: "{rounded.full}"
    padding: "4px 12px"
    height: "28px"
  chip-plum:
    backgroundColor: "{colors.plum-soft}"
    textColor: "{colors.plum-ink}"
  chip-leaf:
    backgroundColor: "{colors.leaf-soft}"
    textColor: "{colors.leaf}"
  chip-amber:
    backgroundColor: "{colors.amber-soft}"
    textColor: "{colors.amber}"
  chip-warn:
    backgroundColor: "{colors.warn-soft}"
    textColor: "{colors.warn}"
  banner-plum:
    backgroundColor: "{colors.plum-soft}"
    textColor: "{colors.plum-ink}"
    typography: "{typography.meta}"
    rounded: "{rounded.md}"
    padding: "12px 16px"
  banner-warn:
    backgroundColor: "{colors.warn-soft}"
    textColor: "{colors.warn}"
    typography: "{typography.meta}"
    rounded: "{rounded.md}"
    padding: "12px 16px"
  nav:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-muted}"
    typography: "{typography.label}"
    height: "64px"
  sheet:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: "16px"
  thumb:
    backgroundColor: "{colors.photo-placeholder}"
    textColor: "{colors.on-photo}"
    rounded: "{rounded.md}"
    size: "64px"
---

# Design System: Mise

<!-- `apps/web/src/styles/tokens.css` is the source of truth for every value here (ADR 0020, ADR 0033). A
token changes there first; this file and the Design System artifact follow it. Where they disagree,
tokens.css wins. -->

## Overview

**Creative North Star: "The Neighbourhood Bistro"**

Mise looks like the menu at the place round the corner that the family goes back to: a cream card, dish
names set in a warm serif, one damson accent like the wine list, and service that never makes you wait.
The Household chose this direction ("Bistro", Direction B, issue #3) on its first design canvas. Its
warmth comes from the paper, the serif and the photos of the food, never from ornament. Everything else
is plain on purpose. The screens are used with one hand in a bright aisle and with wet hands at arm's
length, so the system is sure-footed and plain: large, obvious targets, one plum action per screen, and
nothing that needs a second look.

It is a phone column (600px at most) of hairline-ruled rows, pill controls and bottom sheets. The density
is moderate: a Week shows a few days per screen, each a dinner card with its photo square, and lists are
rows tall enough to tap without aiming. Colour other than plum appears only where it means something
(a status, a safety conflict, Mise's own marks), so a glance at the screen reads the state.

Kitchen mode is not a dark mode. It is the same bistro after closing: near-black ground, the damson
lifted to a bright pink so it reads across the kitchen, type a size larger and a weight heavier, and
hairlines doubled. It changes colours and sizes, never the layout, and it is a choice the device makes
for the kitchen, so it never follows `prefers-color-scheme`.

**Key Characteristics:**

- Warm cream paper with near-black ink; one damson accent.
- Fraunces for what you'd read on a menu (screen titles, dish names, quantities); Inter for everything
  you operate.
- Pill-shaped controls, 44px minimum, with the primary action in plum and low on the screen.
- Hairlines separate; only the bottom sheet and the focus ring float.
- Status colours each mean one thing: leaf, amber, warn, plum.
- A Kitchen mode theme that swaps tokens and never moves a thing.

## Colors

A warm, low-saturation paper-and-ink palette with a single deep damson accent and three small status
families. Every screen colours by token, never by hex.

### Primary

- **Damson** (`plum`): the one accent. It fills the screen's single primary button, the card's Cook
  icon, the checked checkbox and the active nav item, and it is the colour of links and the focus ring.
  On Mise's own marks (a Pencilled chip, an AI-drafted note) it appears as **Damson Cream** (`plum-soft`)
  under **Damson Skin** (`plum-ink`), a deeper damson that keeps text at contrast on the tint. Today's day
  on the Week is a Damson Cream ground in a Damson ring, with **Damson Line** (`plum-line`) for its dashed
  outlines.
- **On Damson** (`on-plum`): text and icons on a plum fill.

### Neutral

- **Menu Card** (`surface`): the page, the sheet and every field's ground. It is also the browser's
  `theme-color`, so it is written in `index.html` and the web manifest too.
- **Menu Card Shade** (`surface-raised`): a raised ground: the segmented control's track, icon buttons,
  skeleton blocks and the AI-drafted note.
- **Char** (`ink`): text, the secondary button's outline, and the fill of anything selected that is not
  an action (the current segment, a ticked toggle chip, the current row button).
- **Smoked Ink** (`ink-muted`): metadata, overlines, quiet buttons, inactive nav items and disabled text,
  and the ring of a Grocery List line still to get.
- **Ruled Line** (`line`): the hairline between rows and days, and the nav's top edge.
- **Control Edge** (`line-control`): what a control is drawn in, at 3:1 or more on the page: field and
  row-button borders and unchecked boxes.
- **Dotted Line** (`line-dashed`): the dashed square of a Nothing planned dinner.
- **Oat** (`chip`) under **Oat Ink** (`chip-ink`): a neutral chip.
- **Crust** (`photo-placeholder`): where a dish's photo would be, with **On Photo** (`on-photo`) white
  for anything drawn over it.
- **Scrim** (`scrim`) and **Backdrop** (`backdrop`): a dark wash for text over a photo, and the dimmed
  page under a sheet.

### Status

Each status family is a soft ground with a strong ink of the same hue, used together on chips and
banners:

- **Bay Leaf** (`leaf`, `leaf-soft`): done, stocked, cooked. A ticked Grocery List line's disc is the
  soft ground with a check in the ink, so it steps back from the lines still to get.
- **Burnt Honey** (`amber`, `amber-soft`): caution without danger, or unknown, such as a voice refusal.
  Of the errors, each of the app shell's and the chat's where nothing was lost or it will be tried again:
  a failed refresh that keeps what was last loaded, Ran out failing to list or record a Staple, a turn
  Mise couldn't answer, a tap or a voice start refused. Each is amber on every screen it shows on, Kitchen
  mode's and the Pantry's included.
- **Chili** (`warn`, `warn-soft`): a safety Conflict, an Out Staple, a change lost (a refused offline
  change) and no Mise at all (a failed first load), and for now every error on the other screens (issue
  #116 tracks separating errors from safety). A Conflict someone has overridden is settled, so its ink
  alone says it, on no ground of its own: a note in meta type, quieter than a warning.

### Kitchen mode

`[data-theme="kitchen"]` redefines the same tokens: Menu Card becomes near-black (`#0f0d0b`), Char
becomes white, Damson lifts to `#ff9ebb` with dark text on it (`#1a0a10`), and each status family
becomes a bright ink on a dark wash (Bay Leaf `#9fe0a4`, Burnt Honey `#ffd27a`, Chili `#ffb4ab`). The
scrim turns opaque and lighter (`#6b645c`), because a black scrim vanishes on a near-black page.

### Named Rules

**The One Damson Rule.** A screen or sheet has exactly one plum-filled action. The one exception is the
Week, where each dinner card's Cook is its card's primary, an icon in the same fill. A banner's button,
on whatever ground, is an outline in the banner's ink and never that action.

**The One Meaning Rule.** A status colour means one thing everywhere: leaf is done or stocked, amber is
caution or unknown, warn is a safety Conflict or Out, or something lost, plum is Mise's own mark. A colour never decorates.

**The No Hex Rule.** `app.css` uses the tokens only. A colour a screen needs and lacks becomes a new
token in `tokens.css`, defined in both themes.

## Typography

**Display Font:** Fraunces (variable; Georgia, Times New Roman, serif as fallbacks)
**Body Font:** Inter (variable; system-ui, -apple-system, Segoe UI, sans-serif as fallbacks)

**Character:** Fraunces is the menu: soft, warm, slightly old-fashioned serifs for what you'd read
aloud ("Sheet-Pan Lemon Chicken", "Week of Nov 23"). Inter is the service: neutral, sturdy and legible
at small sizes in bright light. Both are self-hosted from Fontsource and precached, so they work offline
and no request goes to a third party.

Every style is one `font` shorthand token (`--type-title`). Kitchen mode redefines each with a kitchen
twin about 1.15x larger for the serif styles, and 1.2x larger and one weight heavier for Inter.

### Hierarchy

- **Display** (Fraunces 600, 34px/36px, -0.01em): a screen's title, once, at the top.
- **Title** (Fraunces 600, 24px/28px): a dish's name on its own page or sheet.
- **Title small** (Fraunces 600, 20px/24px): a section head (h2), such as a Store Section.
- **Title card** (Fraunces 600, 18px/22px): a dish's name on a Week card, smaller so a day stays one
  card and its strip.
- **Numeral** (Fraunces 600, 18px/20px): a quantity on the Grocery List, set like a price on a menu.
- **Step** (Inter 500, 22px/32px): the step being cooked, read at arm's length.
- **Item** (Inter 600, 17px/21px): a thing's name in a list, and the answers that name its state.
- **Field** (Inter 400, 16px/22px): what's typed in a field, never under 16px, or iOS Safari zooms.
- **Body** (Inter 400, 15px/22px): running text and explanations.
- **Button** (Inter 700, 15px/20px): primary, secondary, quiet and danger buttons.
- **Meta** (Inter 400, 14px/19px): the line under a name (servings, sources, counts).
- **Strip** (Inter 600, 13px/18px): row buttons and the meal strip under a Week card.
- **Chip** (Inter 700, 12px/16px): chip text.
- **Label** (Inter 800, 12px/16px, 0.1em, uppercase): overlines (h3) and nav labels. Uppercase is
  applied in CSS, never written into a message.

### Named Rules

**The Menu Voice Rule.** Fraunces is only for titles, dish names and quantities. Never set two serif
heads in a row: h2 is the section head, h3 an uppercase overline, h4 body type at 600.

**The Wrap, Never Clamp Rule.** Titles wrap and never truncate or clamp, so a long dish name or a
translation 40% longer (the `?pseudo` locale) still fits.

## Layout

One column, phone first. The app is at most 600px wide and centred; the gutter is `space-4` (16px). A
fixed bottom nav of five equal tabs (Week, Recipes, Groceries, Pantry, Household) sits above the safe
area, and every screen's header carries "Ran out" and "Ask Mise" at its top end (Kitchen mode aside).

Spacing comes from a 4px scale (`space-1` to `space-8`) and nothing else, bar a 0–2px optical nudge;
`styles.test.ts` enforces this. The vertical rhythm is `space-2` from a heading to its body, `space-4`
between blocks and `space-6` between sections, so a button never runs into the next heading.

Primary actions sit low, within reach of a thumb: a sheet's main action is held in its sticky foot while
the sheet scrolls under it. Groups of buttons share a line in equal columns (`.actions`, at least 9.5em
each) and stack when a translation needs the room.

Collections are lists of rows with no markers: each row at least 52px tall, padded `space-2`, ruled by a
hairline. A row's lead, body and end sit on one line; anything else in it wraps under at full width.

### Named Rules

**The Touch Floor Rule.** Nothing tappable is under 44px (`touch-min`), and a control is 52px
(`control`, 56px in Kitchen mode). A small chip that leads somewhere sits inside a full-size tap target.

## Elevation & Depth

Flat, with hairlines doing the separating. Surfaces sit on the page with no shadow; a raised ground is
a tint (Menu Card Shade), not a lift. Only two things float: the bottom sheet, which casts a soft shadow
upward over a dimmed backdrop, and the focus ring, a 2px page-coloured gap then a 2px damson ring, which
must show on any ground.

### Shadow Vocabulary

- **Sheet** (`box-shadow: 0 -8px 24px #1a171433`; `#000000b3` in Kitchen mode): the bottom sheet only.
- **Focus ring** (`box-shadow: 0 0 0 2px #fffdf9, 0 0 0 4px #7a1f3d`; page and pink in Kitchen mode):
  every focusable control, on `:focus-visible`, in place of the browser's outline.

### Named Rules

**The Hairline Rule.** Hairlines separate; only a sheet and the focus ring float. A card that wants
depth gets a tint or a hairline box, never a shadow.

## Shapes

Round where you touch, gently curved where you look. Every button, chip and toggle is a full pill
(`radius-full`), bar the remove at the end of a Grocery List line, a small rounded square so its corners
don't tick the line (see Buttons); fields, banners, segmented tracks and photo squares are softly rounded
(`radius-md`, 12px); sheets, photos and grouped blocks take the larger curve (`radius-lg`, 16px), a sheet
only on its top corners; checkboxes and that remove are small rounded squares (`radius-sm`, 6px), and the
Grocery List's ticks are circles. Lines are 1px hairlines (2px in Kitchen mode); controls are outlined at 2px. A dashed outline
always means absence: a disabled control or a Nothing planned dinner.

Icons are the app's own set: a 24px box, 2px stroke, round caps and joins, drawn in the text colour.
They are always decorative; a button with only an icon carries a label.

## Components

### Buttons

Sure-footed and plain: an obvious pill with a clear verb, and only one of them in plum.

- **Shape:** a full pill (`radius-full`), never under 44px; a remove on a line is the one square.
- **Primary:** a Damson fill with white text in button type, 52px tall, padded 16px across. One per
  screen or sheet.
- **Secondary:** a 2px Char outline on the page, the same size as primary (Ingredients, a form's
  Cancel).
- **Row:** the hairline pill in Control Edge, strip type, 44px. A bare button takes it. When it marks
  the current page it fills Char.
- **Quiet / Link:** no outline; quiet in Smoked Ink, link in Damson.
- **Danger:** a Chili hairline and text in button type, the same size as primary, never a Chili fill.
- **In a banner:** a 2px outline in the banner's own ink (Damson Skin, Burnt Honey or Chili) on its
  ground, in button type, 44px tall. Never the primary's fill, so a banner's action never counts as its
  screen's one primary: the Grocery List's Rebuild, in its amber notice of what changed.
- **Icon button:** a 44px circle on Menu Card Shade with a Control Edge hairline; Char-filled while it
  holds something open. Its plum-filled variant is a primary drawn as an icon: the Week card's Cook, and
  the Grocery List's Add a line, the "+" at the end of its progress bar and that screen's one primary.
- **Remove on a line:** a line added by hand on the Grocery List ends in a quiet icon button, its × in
  Smoked Ink on no ground or outline, and square at 6px corners (`radius-sm`) rather than round. It sits
  over the line's tap area: a circle would leave its corners to the line under them, so a press there
  would tick the line instead of removing it. The square removes anywhere in its 44px.
- **Disabled:** a dashed Control Edge outline in Smoked Ink, never a fill or faded opacity. Its reason
  is written under it; offline, the app header's Ran out and Ask Mise take theirs from the offline
  banner above them, which they name as their description. In the chat, offline, one line under the
  composer is the reason for its Send and mic and for the example question in the conversation above.
  A Grocery List line's remove, at the line's end, has its reason in the line's notes row, under its name.
- **States:** background and colour change over 120ms (`duration-control`); focus shows the focus ring.

### Chips

- **Style:** a 28px pill of chip type on a soft ground: Oat for neutral facts; Damson Cream, Bay,
  Honey or Chili washes for status, each with its own strong ink.
- **On a Week card:** smaller (2px by 8px padding, 12px icons) beside the day: Pencilled, Ready-made,
  Cooked, a Conflict.
- **Toggle chip:** a large pill over a hidden checkbox, 2px Control Edge outline, filling Char when
  chosen (an Allergen on a new Item).

### Cards / Containers

- **Corner Style:** 16px (`radius-lg`).
- **Background:** the page; a raised note (AI-drafted) takes Menu Card Shade.
- **Shadow Strategy:** none (see Elevation & Depth).
- **Border:** a hairline box (`.block`) for an action set apart with its result, or no border at all.
- **Internal Padding:** 16px.

### Inputs / Fields

- **Style:** a 48px field on the page, 2px Control Edge outline, 12px corners, field type (16px).
  Text areas are 2.5 fields tall.
- **Focus:** the outline turns Damson.
- **Checkbox:** drawn from the tokens, never the browser's grey square: a 24px box at 3:1 that fills
  Damson with a white check.
- **Switch:** for a setting that applies at once: a track that fills Damson as its thumb moves across.
- **Segmented control:** equal segments in a Menu Card Shade track, 4px inset; the chosen one fills
  Char (This Week / Next Week).

### Navigation

A fixed bottom bar of five equal tabs, 64px tall (72px in Kitchen mode), on Menu Card under a hairline.
Each tab is a 24px icon over its name in label type at 700, not uppercased, in Smoked Ink; the current tab
turns Damson at 800. The header above every screen holds row buttons, and a screen's back link is a
Damson link with a chevron.

### Bottom Sheet

The one floating surface: up to 92% of the screen's height and 600px wide, with 16px top corners, the
sheet shadow and a dimmed backdrop. It rises 24px and fades in over 200ms (`duration-sheet`). Its header
can take a Chili wash when it warns of a Conflict, and its main action stays in view in a sticky foot:
smaller actions share a row above the foot's one primary, but a form's Save (the primary) and Cancel
share the foot's line as a form's actions do. A field focused in the body scrolls clear of the foot,
however tall the foot is. Chat is a sheet that keeps its height while only the log scrolls.

### Week Card (signature)

A day is one dinner card and a strip under it. The card is the 48px photo square (Crust while there is
no photo; a dashed square for Nothing planned), then the day overline with its chips, the dish name in
title-card serif, and a meta line only for what changes the cooking (its Leftovers, else its Guests;
how the Recipe is scaled is said in its sheet), with Keep and the plum Cook circle at its end. Under it,
a warning for each Conflict nobody has overridden, then its Overrides as one Chili note, a sentence a
line, never a chip. Tapping anywhere on the card opens the Recipe. Today's day sits on a Damson Cream ground inside a 2px Damson ring that
reaches into the gutter by as much as it is inset, so its contents stay aligned with the other days.

### Kitchen Mode Screen (signature)

One step at a time in step type, with an uppercase "STEP 1 OF 2" overline, progress dots, and at the
bottom Ingredients (secondary) over Next step (primary, pink on near-black). The screen stays awake, and
a mic beside the close button starts a Voice Session.

### Loading and Empty States

Skeletons are still blocks of Menu Card Shade in the final layout's shape, so nothing jumps when content
lands; no shimmer. A block standing for a control or a line of text holds its words unseen, so it is
as wide and wraps as the words will, in Kitchen mode and any language: a loading Week's Re-roll, Use it
up and Re-roll's hint, in their place under the switch. An empty state is a sentence and the action that fills it. Done is not empty: a Bay
Leaf check and one sentence.

## Do's and Don'ts

### Do:

- **Do** colour, size and space only with tokens from `tokens.css`, and add a token there (in both
  themes) before using a new value.
- **Do** keep one plum action per screen or sheet, low on the screen.
- **Do** keep every tap target at 44px or more, and controls at 52px.
- **Do** set dish names, screen titles and quantities in Fraunces, and everything operable in Inter.
- **Do** separate with hairlines (`line`) and raise with a tint (`surface-raised`).
- **Do** check every screen in Daylight, Kitchen mode and the `?pseudo` locale
  (`bun run screenshot --screens --variants daylight,kitchen,pseudo`).
- **Do** write a disabled control's reason under it (the app header's actions, offline, excepted: the
  offline banner is their reason; and the chat's example question, offline: the line under the
  composer is its reason).

### Don't:

- **Don't** write a hex, rgb or px value in `app.css` that a token covers.
- **Don't** let Kitchen mode change the layout, or follow `prefers-color-scheme`: it is a choice for the
  kitchen, not a dark mode.
- **Don't** use a status colour to decorate; leaf, amber, warn and plum each mean one thing.
- **Don't** add shadows to cards; only the sheet and the focus ring float.
- **Don't** clamp or truncate a title, or write uppercase into a message.
- **Don't** fill a disabled control or fade it with opacity; it is a dashed outline.
- **Don't** show the browser's checkbox, list markers or focus outline.
- **Don't** shimmer a skeleton.
- **Don't** load fonts or anything else from a third party, or add CSS-in-JS or a utility framework.
- **Don't** set typed text under 16px.
