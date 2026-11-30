# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

The adults of one Household. They share the planning: more than one of them edits the Week, imports
Recipes, shops the Grocery List, cooks in Kitchen mode and talks to the agent, by text or by voice. Each
signs in with their own Google account through Cloudflare Access, so Mise always knows which Caller is
acting. A Member who never signs in (a young child, say) is still a Diner whose Constraints count, but
has no screens of their own.

Mise is built for one real family first. Other families may self-host it from the open-source
repository, but design decisions do not bend for them.

## Product Purpose

Mise (as in *mise en place*) covers everything that happens in the kitchen: Recipes, the Week's plan,
the Grocery List and the pantry. Nothing else (school, appointments, chores) lives here.

Success, from `SPEC.md`:

- The Week's dinners are decided in under five minutes, by hand or by asking.
- No Recipe is ever lost, whatever its source.
- The Grocery List is correct for who is actually eating.
- It works in the store with no signal, and in the kitchen with busy hands.

## Positioning

Two things a neighbouring meal planner could not honestly claim:

1. **Recipes from anywhere land in one place and are never lost.** Paprika exports, a shared Google
   Drive folder, pasted links, TikTok and Instagram shares from an iPhone, screenshots and pasted text all
   go through one import pipeline. What an LLM read from an unreliable source waits as a Draft Recipe for a
   person to accept. A link Mise cannot read is kept as a Link-only Draft rather than dropped.
2. **The agent changes things only through the same tools the screens use.** Chat and voice call the
   deterministic tools the PWA calls (`propose_week`, `set_slot`, …) and narrate their results, so what
   the agent says and what the screens show can't drift apart. Deletes, Overrides and anything that
   loosens a Hard Constraint come back as a Pending Confirmation that only a person's tap runs. The model
   can never confirm (ADR 0024).

## Operating Context

- **Planning the Week**: a Proposal arrives by web push two days before the Week starts. The Household
  reviews it, Keeps or Re-rolls pencilled dinners, sets Diners and Guests per day, and asks the agent for
  changes ("swap Thursday for something with the chicken we have").
- **In the store**: the Grocery List is grouped by Store Section in the Household's walking order,
  works offline, and queues Have Ticks until the connection is back.
- **In the kitchen**: Kitchen mode shows one step at a time, keeps the screen awake, scales Ingredients
  to the Slot, and takes voice ("next step", "how much garlic"). A Kitchen Display (an e-ink device)
  shows the day's Day Sheet read-only.
- **Pantry**: a short Check-in of the Staples that are due, by tapping cards or by voice; "Ran out" sits in
  every screen's header.
- **Elsewhere**: the plan as a read-only Calendar Feed, and Notifications per device.
- Mostly used on iPhones, as an installed PWA. Android isn't used.

## Capabilities and Constraints

- One Household per deployment, at its own hostname, behind Cloudflare Access. Not multi-household,
  not SaaS.
- Out of scope: inventory quantities, nutrition and calorie tracking, and editing the plan from the
  calendar.
- Proposals are deterministic (no LLM). A Hard Constraint excludes a Recipe outright, and an Ingredient
  whose Allergens are unknown counts as conflicting (fail closed). Manual edits are held to the same rules,
  with a blocking warning that names the person and the Allergen, and an Override that needs a reason.
- An LLM only ever suggests (Suggestions, Draft Recipes). A person accepts.
- Voice is a front end to the same agent, with a daily minute cap per Household; Confirmations are tapped,
  never spoken.
- The UI's words all come from `apps/web/src/messages.ts`. It is English only for now, and other locales
  add a catalogue with the same keys.
- The domain's terms are defined in `GLOSSARY.md`, and the UI uses them as written there (Week, Slot,
  Pencilled dinner, Staple, Have Tick, …).
- The incumbent visual system lives in `apps/web/src/styles/tokens.css` and `app.css`, with Kitchen mode as
  a theme (ADR 0020, ADR 0033). It is not yet recorded in a DESIGN.md.
- Open: whether "Mise" stays the name (`SPEC.md` §7 calls it a working title).

## Brand Commitments

- Name: **Mise**.
- Voice, as `messages.ts` writes it: plain, calm sentences that say what happened or what will happen,
  name the person and the thing, and never blame the user ("Something went wrong talking to Mise. It will
  retry when the connection comes back."). A button says what it does.
- Allergen information is a planning aid, not a guarantee. The Item catalogue was drafted by an AI and
  is reviewed by a maintainer. Wherever the UI shows allergen data, it must not imply the data is complete
  or certified (see the README's Allergens section).

## Evidence on Hand

- A fictional sample Household and Week in `fixtures/` (`sample-week.json`), and a sample dish photo,
  `fixtures/photos/sample-dish.jpg`. These are for screenshots and boards, never to be presented as real
  usage.
- Screenshots of the app as built, in `docs/screenshots/`; `bun run screenshot --screens` renders every
  screen into `dist/screens/`.
- App icon: `apps/web/public/icons/`.
- No testimonials, user counts, press or benchmarks exist; none may be invented. The real Household's
  data stays out of the repository.

## Product Principles

1. **Safety fails closed.** When Mise doesn't know whether a dish is safe for someone, it treats the dish
   as unsafe and says why. Convenience never outranks a Hard Constraint.
2. **A person decides; Mise proposes.** Proposals, Suggestions and Drafts are offers that are easy to
   accept, keep or undo. Only a person's tap makes the consequential ones happen.
3. **One truth, many ways in.** Screens, chat and voice act on the same state through the same tools, so
   any change made one way is visible every other way at once.
4. **Nothing gets lost.** A Recipe from any source, a tick made offline and a turn that failed are all
   kept and shown, never silently dropped.
5. **Built for the place it's used.** The aisle with no signal, the counter with wet hands and the
   two-minute check of the pantry shape each screen more than the desk does.

## Accessibility & Inclusion

From the Drop 0 constraints in `SPEC.md` and ADR 0020:

- Legible in bright light, usable one-handed, with large touch targets.
- Kitchen mode is a high-contrast theme that a device can turn on everywhere. It changes colour, type and
  size tokens, never the layout.
- `prefers-reduced-motion` sets every duration to zero.
- There must be room for long translated strings. Screens are checked against the `?pseudo` locale, where
  every message is 40% longer.
- Usable by every Member of the Household who signs in.
