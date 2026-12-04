/**
 * Screenshots the Week for the README: builds the PWA, runs `wrangler dev` on a fresh, throwaway
 * store, seeds the fictional sample Household and its Week (its `photographed` Recipes with
 * fixtures/photos/sample-dish.jpg), and saves what a phone shows to
 * docs/screenshots/. Nothing is committed: look the images over, then commit the ones to keep.
 * With `--screens`, saves every screen instead, as a phone shows it a screenful at a time, in
 * daylight, kitchen mode and the pseudo-locale, to dist/screens/ (never committed), for a design review.
 * It seeds in stages (`STAGES`), taking each stage's screens before seeding on: the setup form, an empty
 * Week, a Week not yet proposed, then the rest once both Weeks are proposed.
 * `--only week,import` takes just the screens whose names contain one of those words, and `--variants
 * daylight` just those variants, to retake a screen quickly while working on it. Each screen
 * records the web source it was taken from, or that its last attempt failed and why. `--check` lists the
 * screens that failed, and those taken before the source last changed or never taken, without starting
 * anything; every run ends naming the screens that failed before and weren't retaken.
 * A screen that fails is skipped in the variants after it, and the run ends listing every failure and
 * exiting 1.
 * Usage: [SCREENSHOT_PORT=<port>] bun run screenshot [--screens [--only <words>] [--variants <names>] | --check].
 * A worktree taking screens beside another sets its own SCREENSHOT_PORT, or each would shoot the other's app.
 * Needs Playwright's Chromium once: bunx playwright install chromium.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  addDays,
  addedByHand,
  type ChatMessage,
  type ChatReply,
  describeDeletion,
  describeMemberChange,
  type GroceryLine,
  type GroceryList,
  HOUSEHOLD_AGENT,
  localDate,
  PAPRIKA_UPLOAD_PATH,
  recipePhotoPath,
  type ToolResult,
  type VoiceAvailability,
  type VoiceStartReply,
  type Week,
} from "@mise/domain";
import { AgentClient } from "agents/client";
import { type Browser, chromium, devices, type Locator, type Page, type WebSocketRoute } from "playwright";
import { paprikaExport } from "../../../fixtures/paprika";
import sampleHousehold from "../../../fixtures/sample-household.json";
import sampleWeek from "../../../fixtures/sample-week.json";

// Away from `bun run dev`'s 8787, so a local deployment can keep running alongside. SCREENSHOT_PORT
// moves it (and the inspector, a thousand above) so worktrees can take screens at once.
const PORT = Number(process.env.SCREENSHOT_PORT ?? 8797);
const host = `localhost:${PORT}`;
const repo = join(import.meta.dir, "../../..");
const out = join(repo, "docs/screenshots");
const screensOut = join(repo, "dist/screens");

// Anything else, `--help` included, prints the usage and takes nothing: a mistyped flag would otherwise
// retake the README's screenshot over the committed one.
const USAGE = [
  "Usage: [SCREENSHOT_PORT=<port>] bun run screenshot [--screens [--only <words>] [--variants <names>] | --check]",
  `SCREENSHOT_PORT (default 8797): set your own beside another worktree taking screens, or each shoots the other's app.`,
].join("\n");
const VALUED = ["--only", "--variants"];
const args = process.argv.slice(2);
const unknownArg = args.find(
  (arg, index) => ![...VALUED, "--screens", "--check"].includes(arg) && !VALUED.includes(args[index - 1] ?? ""),
);
if (unknownArg !== undefined) {
  console.error(unknownArg === "--help" ? USAGE : `Unknown argument ${unknownArg}. ${USAGE}`);
  process.exit(unknownArg === "--help" ? 0 : 2);
}

const everyScreen = process.argv.includes("--screens");
/** The comma-separated values after `flag`, or none. */
function listArg(flag: string): string[] {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? (process.argv[index + 1] ?? "").split(",").filter(Boolean) : [];
}
const only = listArg("--only");
const wanted = (name: string) => only.length === 0 || only.some((word) => name.includes(word));

/** Which web source each screen was last taken from, or `failed: <error>`, by "variant/screen". */
const takenFile = join(screensOut, "taken.json");
const FAILED = "failed: ";

/** A hash of every file under apps/web/src, so a screen taken from older source shows as stale. */
function webSource(): string {
  const src = join(repo, "apps/web/src");
  const hash = createHash("sha256");
  for (const file of readdirSync(src, { recursive: true, encoding: "utf8" }).sort()) {
    try {
      hash.update(file).update(readFileSync(join(src, file)));
    } catch {} // a directory
  }
  return hash.digest("hex").slice(0, 16);
}

async function readTaken(): Promise<Record<string, string>> {
  const file = Bun.file(takenFile);
  return (await file.exists()) ? file.json() : {};
}

/** Every screen in every variant, as "variant/screen", the keys of the `taken` record. */
function screenKeys(): string[] {
  const names = screens(new Map()).map((screen) => screen.name);
  return VARIANTS.flatMap((variant) => names.map((name) => `${variant.name}/${name}`));
}

/** The screens whose last attempt failed, as "variant/screen: error", less those in `except`. */
function failedBefore(taken: Record<string, string>, except: Set<string> = new Set()): string[] {
  return screenKeys()
    .filter((key) => taken[key]?.startsWith(FAILED) && !except.has(key))
    .map((key) => `${key}: ${taken[key]?.slice(FAILED.length)}`);
}

async function run(command: string[], cwd: string) {
  const child = Bun.spawn(command, { cwd, stdout: "inherit", stderr: "inherit" });
  if ((await child.exited) !== 0) throw new Error(`${command.join(" ")} failed`);
}

/**
 * Passes `wrangler dev`'s errors on, less the one the seed causes on purpose: the DNS failure of the
 * link it imports from a host that never resolves, and the stack line under it. Any later one shows.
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

async function waitForWorker() {
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      if ((await fetch(`http://${host}/`)).ok) return;
    } catch {}
    await Bun.sleep(500);
  }
  throw new Error(`wrangler dev never answered on ${host}`);
}

async function call(agent: AgentClient, name: string, input: unknown) {
  const result = (await agent.call("callTool", [name, input])) as
    | { ok: true; value: unknown }
    | { ok: false; error: { code: string; message: string } };
  if (!result.ok) throw new Error(`${name}: ${result.error.code}: ${result.error.message}`);
  return result.value;
}

/** Opens a connection to the Household for `seeding`, and closes it after; returns what `seeding` does. */
async function withAgent<T>(seeding: (agent: AgentClient) => Promise<T>): Promise<T> {
  const agent = new AgentClient({ ...HOUSEHOLD_AGENT, host });
  try {
    return await seeding(agent);
  } finally {
    agent.close();
  }
}

/** The sample Household, set up with nothing planned. */
async function setUp(agent: AgentClient) {
  await call(agent, "setup_household", sampleHousehold);
}

/** The sample Recipes and this Week's dinners from fixtures/sample-week.json, their ids put in `ids` by title. */
async function seedSample(agent: AgentClient, ids: Map<string, number>) {
  for (const recipe of sampleWeek.recipes) {
    const created = (await call(agent, "create_recipe", recipe)) as { id: number };
    ids.set(recipe.title, created.id);
  }
  // Some dinners photographed and some not, so the screens show a dish's photo and its placeholder.
  const photo = Bun.file(join(repo, "fixtures/photos/sample-dish.jpg"));
  for (const title of sampleWeek.photographed) {
    const id = ids.get(title);
    if (id === undefined) throw new Error(`No sample Recipe ${title} to photograph`);
    const response = await fetch(`http://${host}${recipePhotoPath(id)}`, {
      method: "PUT",
      headers: { "Content-Type": "image/jpeg" },
      body: photo,
    });
    if (!response.ok) throw new Error(`Photographing ${title}: ${response.status}`);
  }
  const week = (await call(agent, "get_week", {})) as Week;
  const dates = [...new Set(week.slots.map((slot) => slot.date))];
  for (const dinner of sampleWeek.dinners) {
    const slot = { date: dates[dinner.day], meal: "dinner" };
    if (dinner.recipe) {
      await call(agent, "set_slot", { ...slot, kind: "recipe", recipeId: ids.get(dinner.recipe) });
    } else if (dinner.eatOut) {
      await call(agent, "set_slot", { ...slot, kind: "eat_out", note: dinner.eatOut });
    } else if (dinner.leftovers !== undefined) {
      await call(agent, "set_slot", { ...slot, kind: "leftovers" });
      await call(agent, "link_leftovers", { ...slot, of: { date: dates[dinner.leftovers], meal: "dinner" } });
    }
  }
}

/**
 * What the screens past the Week need to show more than their empty states: a Recipe with
 * Unresolved Ingredients and, given a model, Suggestions for them, a Recipe to tag, a link-only
 * Draft to review, Staples due and run low, a Grocery List, a calendar link and a Kitchen Display;
 * and next Week, a Ready-made dish after a Monday of Leftovers whose form reaches back into this Week.
 * Neither Week is proposed yet: `proposeWeeks` does that.
 */
async function seedTheRest(agent: AgentClient, ids: Map<string, number>) {
  const resolving = (await call(agent, "create_recipe", {
    title: "Shiso Rice Bowls",
    baseServings: 2,
    effortMinutes: 20,
    cuisine: "japanese",
    mainProtein: "egg",
    ingredients: ["2 cups sushi rice", "1 bunch shiso", "2 tbsp furikake", "4 eggs", "a knob of pickled ginger"],
    steps: ["Cook the rice.", "Fry the eggs.", "Top the rice with eggs, shiso and furikake."],
  })) as { id: number };
  ids.set("Shiso Rice Bowls", resolving.id);
  // A Recipe with no main protein, for Tag Recipes to list.
  await call(agent, "create_recipe", {
    title: "Tomato Soup",
    baseServings: 4,
    effortMinutes: 30,
    cuisine: "american",
    ingredients: ["2 cans whole tomatoes", "1 onion", "2 cups vegetable stock"],
    steps: ["Soften the onion.", "Simmer with the tomatoes and stock, then blend."],
  });
  // A link Mise can't read becomes a link-only Draft; without a reachable model it may refuse instead.
  // Its host never resolves, and the error workerd logs for that is the one `passOnErrors` leaves out.
  try {
    const imported = (await call(agent, "import_url", {
      url: "https://recipes.example.invalid/grandmas-dumplings",
    })) as { recipe: { id: number } };
    ids.set(DRAFT, imported.recipe.id);
  } catch (error) {
    console.warn(`No Draft to review: ${error}`);
  }
  // Suggestions for the Unresolved Ingredients need a model; without one, Resolve shows none.
  try {
    await call(agent, "request_suggestions", {});
  } catch (error) {
    console.warn(`No Suggestions to review: ${error}`);
  }
  for (const [item, location] of [
    ["cumin", "pantry"],
    ["olive_oil", "pantry"],
    ["rice", "pantry"],
    ["milk", "fridge"],
    ["butter", "fridge"],
  ] as const) {
    await call(agent, "upsert_staple", { item, location });
  }
  await call(agent, "record_staple_status", { item: "milk", status: "low" });
  await call(agent, "build_grocery_list", {});
  await call(agent, "rotate_calendar_token", {});
  await call(agent, "add_kitchen_display", { label: "Kitchen counter" });
  // Its Allergens are none the sample Members avoid, so its Slot has no Conflict to override.
  const readyMade = (await call(agent, "create_ready_made_recipe", READY_MADE)) as { id: number };
  ids.set(READY_MADE.title, readyMade.id);
  const thisWeek = (await call(agent, "get_week", {})) as Week;
  const next = addDays(thisWeek.startDate, 7);
  await call(agent, "set_slot", { date: next, meal: "dinner", kind: "leftovers" });
  await call(agent, "set_slot", {
    date: addDays(next, 1),
    meal: "dinner",
    kind: "recipe",
    recipeId: readyMade.id,
  });
}

/**
 * This Week proposed with every dinner the Household's own, so Re-roll is disabled and says why; and
 * next Week's pencilled dinners after its Monday and Tuesday, using up broccoli and apples. This Week's
 * Sunday then has a longer Effort Budget of its own, for Effort Budgets' key to explain.
 */
async function proposeWeeks(agent: AgentClient) {
  const thisWeek = (await call(agent, "get_week", {})) as Week;
  const next = addDays(thisWeek.startDate, 7);
  // Proposing a Week chosen entirely by hand changes no dinner.
  await call(agent, "propose_week", { date: thisWeek.startDate });
  await call(agent, "set_use_up", { date: next, items: ["broccoli", "apple"] });
  await call(agent, "propose_week", { date: next });
  // Longer than every Week's, so no dinner already planned is over it.
  await call(agent, "set_week_effort_budgets", { date: thisWeek.startDate, budgets: { sunday: 150 } });
}

/**
 * This Week as the Household lives in it: its first dinner cooked, so it can be rated; Tuesday's lunch
 * Minestrone; Robin newly allergic to fish, so Salmon Teriyaki Bowls, planned before, carries a Conflict
 * nobody has overridden (ADR 0012) beside its Guest's Override; and Friday's dinner Shiso Rice Bowls, whose Unresolved Ingredients
 * may hold what anyone eating can't, planned anyway with a reason for each of them.
 */
async function liveIn(agent: AgentClient, ids: Map<string, number>) {
  const thisWeek = (await call(agent, "get_week", {})) as Week;
  await call(agent, "mark_cooked", { date: thisWeek.startDate, meal: "dinner" });
  // A lunch with a Recipe, for its line unfolded under the day's dinner.
  await call(agent, "set_slot", {
    date: addDays(thisWeek.startDate, 1),
    meal: "lunch",
    kind: "recipe",
    recipeId: ids.get("Minestrone"),
  });
  const { members } = (await call(agent, "get_household", {})) as {
    members: { id: number; name: string; constraints: unknown[] }[];
  };
  // A Guest allergic to soy at Sunday's Salmon Teriyaki Bowls, planned anyway, before Robin's fish
  // allergy: its card then carries a Conflict nobody has overridden beside an Override.
  await call(agent, "set_guests", {
    date: addDays(thisWeek.startDate, 6),
    meal: "dinner",
    guests: 1,
    guestConstraints: [{ kind: "allergy", allergen: "soy" }],
    overrides: [{ who: "guests", allergen: "soy", reason: "Theirs without the soy sauce" }],
  });
  const robin = members.find((member) => member.name === "Robin");
  if (!robin) throw new Error("No sample Member Robin");
  await call(agent, "update_member_constraints", {
    id: robin.id,
    constraints: [...robin.constraints, { kind: "allergy", allergen: "fish" }],
  });
  await planOverriding(
    agent,
    { date: addDays(thisWeek.startDate, 4), meal: "dinner", kind: "recipe", recipeId: ids.get("Shiso Rice Bowls") },
    "We checked the furikake and ginger labels",
  );
}

/** `slot` set though it's refused for its Conflicts, with `reason` for each person and Allergen. */
async function planOverriding(agent: AgentClient, slot: Record<string, unknown>, reason = "We checked the label") {
  // Refused first, for the Conflicts to override: one Override per person and Allergen.
  const refused = (await agent.call("callTool", ["set_slot", slot])) as {
    ok: boolean;
    error?: { code: string; conflicts?: { who: number | "guests"; allergen: string }[] };
  };
  if (refused.ok || refused.error?.code !== "constraint_conflict")
    throw new Error(`${JSON.stringify(slot)} was expected to be refused for its Conflicts`);
  const overrides = [
    ...new Map(
      (refused.error.conflicts ?? []).map(({ who, allergen }) => [`${who}:${allergen}`, { who, allergen, reason }]),
    ).values(),
  ];
  await call(agent, "set_slot", { ...slot, overrides });
}

/**
 * Two lunches whose garlic joins the Sheet-Pan Lemon Chicken's on one line, with every part a line
 * built from Recipes can carry: cloves and a head added up apart, some to taste, and three Recipes.
 * Neither conflicts with anyone eating.
 */
const GARLIC_LUNCHES = [
  {
    title: "Spaghetti Aglio e Olio",
    baseServings: 3,
    effortMinutes: 20,
    cuisine: "italian",
    ingredients: ["200 g spaghetti", "1 head garlic", "60 ml olive oil", "1 tsp chili flakes", "1 bunch parsley"],
    steps: ["Cook the spaghetti.", "Warm the sliced garlic and chili in the oil.", "Toss with the parsley."],
  },
  {
    title: "Roasted Garlic Potatoes",
    baseServings: 3,
    effortMinutes: 40,
    cuisine: "mediterranean",
    ingredients: ["600 g baby potatoes", "garlic, to taste", "2 tbsp olive oil", "1 bunch parsley"],
    steps: ["Toss the potatoes with the oil and garlic.", "Roast until golden, then add the parsley."],
  },
];

/**
 * This Week's Grocery List mid-shop: rebuilt with the lived-in Week and two garlic lunches on Thursday
 * and Saturday, then about the first half of it ticked in walking order, a line here and there left
 * for later. The Staple's line is left, so it still shows its chip.
 */
async function goShopping(agent: AgentClient, ids: Map<string, number>) {
  const thisWeek = (await call(agent, "get_week", {})) as Week;
  for (const [index, recipe] of GARLIC_LUNCHES.entries()) {
    const created = (await call(agent, "create_recipe", recipe)) as { id: number };
    ids.set(recipe.title, created.id);
    await call(agent, "set_slot", {
      date: addDays(thisWeek.startDate, 3 + index * 2),
      meal: "lunch",
      kind: "recipe",
      recipeId: created.id,
    });
  }
  const list = (await call(agent, "build_grocery_list", {})) as GroceryList;
  const lines = list.sections.flatMap((group) => group.lines);
  const at = new Date().toISOString();
  for (const [index, line] of lines.entries()) {
    if (index >= lines.length / 2 || index % 4 === 3 || line.origin === "staple" || line.amounts.length > 1) continue;
    await call(agent, "set_have_tick", { line: line.id, have: true, at });
  }
}

/**
 * This Week's list's notice names the plan and the Staples: Cumin out since it was built, and two Guests
 * at Tuesday's dinner. Next Week's list, built before Cumin ran out on an unchanged plan, names the Staples alone.
 */
async function changeUnderList(agent: AgentClient) {
  const thisWeek = (await call(agent, "get_week", {})) as Week;
  await call(agent, "build_grocery_list", { date: addDays(thisWeek.startDate, 7) });
  await call(agent, "record_staple_status", { item: "cumin", status: "out" });
  await call(agent, "set_guests", {
    date: addDays(thisWeek.startDate, 1),
    meal: "dinner",
    guests: 2,
    guestConstraints: [],
  });
}

/** The link-only Draft `seedTheRest` imports, by this name in `ids`. */
const DRAFT = "Draft";

/**
 * A Recipe with every part its page can show, imported from a fictional Paprika export so it has notes and
 * a source, then edited in Mise: marked Ready-made, recurring on Fridays, yielding Leftovers, a side dish so
 * no Proposal chooses it, with tags, a Prep-ahead note and a photo. Its one line names no Item, so its
 * Allergens are unknown.
 */
const FULLEST = {
  title: "Spinach Lasagna from the Deli",
  paprika: {
    uid: "3C4D5E6F-7A8B-4C9D-8E0F-1A2B3C4D5E6F",
    name: "Spinach Lasagna from the Deli",
    ingredients: "1 package deli spinach lasagna",
    directions: "Heat covered at 180 °C for 45 minutes.\nUncover for the last 10 minutes.",
    notes: "The deli makes it on Thursdays.\nAsk for the corner piece: it has the crispiest edges.",
    servings: "6",
    total_time: "55 min",
    categories: ["Sides"],
    source: "The Example Deli",
    source_url: "https://deli.example.com/lasagna",
    in_trash: false,
    hash: "5e6f7a8b9c0d1e2f3a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f9a0b",
    created: "2026-09-01 12:00:00",
  },
  edits: {
    baseServings: 6,
    ingredients: ["1 package deli spinach lasagna"],
    steps: ["Heat covered at 180 °C for 45 minutes.", "Uncover for the last 10 minutes."],
    tags: ["comfort", "vegetarian"],
    effortMinutes: 5,
    cuisine: "italian",
    mainProtein: "cheese",
    course: "side",
    recurring: { weekday: "friday" },
    yieldsLeftovers: true,
    readyMade: true,
    prepAhead: "Take it out of the freezer the night before.",
    notes: "The deli makes it on Thursdays.\nAsk for the corner piece: it has the crispiest edges.",
  },
};

/** A Recipe accepted with steps and no Ingredients, so its Allergens are unknown (ADR 0034). */
const NO_INGREDIENTS = {
  title: "Fridge Clean-out Soup",
  baseServings: 4,
  ingredients: [],
  steps: ["Simmer whatever needs using up in stock for 20 minutes."],
  course: "main",
};

/**
 * After every other stage, so no screen before it changes: `FULLEST`, imported, photographed and planned on
 * Next Week's last dinner; `NO_INGREDIENTS`; and today's dinner a Recipe, cooked, so Plan it shows a day it
 * can't pick.
 */
async function fillRecipes(agent: AgentClient, ids: Map<string, number>) {
  const empty = (await call(agent, "create_recipe", NO_INGREDIENTS)) as { id: number };
  ids.set(NO_INGREDIENTS.title, empty.id);
  const upload = await fetch(`http://${host}${PAPRIKA_UPLOAD_PATH}`, {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream" },
    body: await paprikaExport([FULLEST.paprika]),
  });
  if (!upload.ok) throw new Error(`Uploading the Paprika export: ${upload.status}`);
  await call(agent, "run_paprika_import", { upload: ((await upload.json()) as { upload: string }).upload });
  const [found] = (await call(agent, "search_recipes", { query: FULLEST.title })) as { id: number }[];
  if (!found) throw new Error(`No imported ${FULLEST.title}`);
  ids.set(FULLEST.title, found.id);
  await call(agent, "update_recipe", { id: found.id, title: FULLEST.title, ...FULLEST.edits });
  const photo = await fetch(`http://${host}${recipePhotoPath(found.id)}`, {
    method: "PUT",
    headers: { "Content-Type": "image/jpeg" },
    body: Bun.file(join(repo, "fixtures/photos/sample-dish.jpg")),
  });
  if (!photo.ok) throw new Error(`Photographing ${FULLEST.title}: ${photo.status}`);
  const thisWeek = (await call(agent, "get_week", {})) as Week;
  // Its Allergens are unknown, so it conflicts with every Hard Constraint: planned with a reason for each.
  await planOverriding(agent, {
    date: addDays(thisWeek.startDate, 13),
    meal: "dinner",
    kind: "recipe",
    recipeId: found.id,
  });
  const { timezone } = (await call(agent, "get_household", {})) as { timezone: string };
  const today = { date: localDate(new Date(), timezone), meal: "dinner" };
  const slot = thisWeek.slots.find((each) => each.date === today.date && each.meal === "dinner");
  if (slot?.cookedAt) return;
  if (slot?.recipe === null || slot?.recipe === undefined)
    await call(agent, "set_slot", { ...today, kind: "recipe", recipeId: ids.get("Minestrone") });
  await call(agent, "mark_cooked", today);
}

/**
 * How far the sample Household is seeded when a screen is taken, in the order the run seeds them:
 * `setup` before the Household exists, `empty` set up with nothing planned, `before-propose` with every
 * sample Recipe, dinner and the rest in but neither Week proposed, `proposed` with both proposed,
 * `lived-in` with a dinner cooked and Conflicts on the Week, `shopping` with this Week's Grocery List
 * rebuilt and half ticked, `changed` with the plan and the Staples changed under it, and `filled` as the
 * seed ends, with a Recipe showing every part its page has and today's dinner cooked.
 */
const STAGES = ["setup", "empty", "before-propose", "proposed", "lived-in", "shopping", "changed", "filled"] as const;
type Stage = (typeof STAGES)[number];

/** What seeding on to each stage from the one before it adds. */
const SEED_TO: Record<Exclude<Stage, "setup">, (agent: AgentClient, ids: Map<string, number>) => Promise<void>> = {
  empty: setUp,
  "before-propose": async (agent, ids) => {
    await seedSample(agent, ids);
    await seedTheRest(agent, ids);
  },
  proposed: proposeWeeks,
  "lived-in": liveIn,
  shopping: goShopping,
  changed: changeUnderList,
  filled: fillRecipes,
};

/** The Ready-made dish seeded, whose product the add-dish form then finds already an Item. */
const READY_MADE = {
  title: "Frozen Dumplings",
  product: "frozen vegetable dumplings",
  baseServings: 4,
  allergens: ["wheat", "soy", "sesame"],
  section: "frozen",
  steps: ["Steam from frozen for 12 minutes."],
  effortMinutes: 5,
  yieldsLeftovers: true,
};

async function screenshot(browser: Browser) {
  const context = await browser.newContext({ ...devices["iPhone 15"], colorScheme: "light" });
  const page = await context.newPage();
  await page.goto(`http://${host}/`);
  const firstDinner = page.getByText(sampleWeek.dinners[0]?.recipe ?? "").first();
  await firstDinner.waitFor();
  // Fonts and the Week's last fetch settle.
  await page.waitForLoadState("networkidle");
  // From the top: the Week's title and controls are short enough to show with its first dinners.
  await page.screenshot({ path: join(out, "week-phone.png") });
  console.log(`Saved ${join(out, "week-phone.png")}`);
}

/** The Import page's ways to import, in the order of its rows (Import.tsx's IMPORT_METHODS). */
const IMPORT_METHODS = ["link", "paste", "screenshots", "paprika", "drive"];

/** The Household page's settings, in the order of its rows (App.tsx's SETTING_GROUPS). */
const SETTINGS = [
  "members",
  "settings",
  "calendar",
  "displays",
  "notifications",
  "review",
  "import",
  "resolve",
  "items",
  "tag",
];

/**
 * Every screen, each opened from a fresh page by its link and then by position, not by label, so
 * the pseudo-locale opens the same ones.
 */
type Screen = {
  name: string;
  /** How far the Household is seeded when it's taken: `proposed` unless it says. */
  stage?: Stage;
  path?: string;
  /** Run on the fresh page before it opens the screen's path, such as to route its connection. */
  before?: (page: Page) => Promise<void>;
  /** Run once it's taken, or has failed: puts back what `before` changed, so the screens after it are as they were. */
  after?: () => Promise<void>;
  open?: (page: Page) => Promise<void>;
  /** A sheet or kitchen mode over the page: one screenful, as scrolling moves what's underneath. */
  overlay?: boolean;
  /** The part of a long page to show: one screenful, from its top. */
  focus?: (page: Page) => Locator;
};

/**
 * The household's answer to one call the page makes: `HOLD` gives none, as a call still running, and
 * `PASS` lets the call reach the local household after all.
 */
const HOLD = Symbol("hold");
const PASS = Symbol("pass");
type Answer = (args: unknown[], page: Page) => unknown;
/** By the client's method, or `callTool:<tool>` for one tool. */
type Answers = Record<string, Answer>;

/** A call the page sends the household over its socket, as the agents client words it. */
function rpcRequest(message: string | Buffer): { id: string; method: string; args: unknown[] } | undefined {
  try {
    const parsed = JSON.parse(String(message)) as { type?: unknown; id?: unknown; method?: unknown; args?: unknown };
    if (parsed.type !== "rpc" || typeof parsed.id !== "string" || typeof parsed.method !== "string") return undefined;
    return { id: parsed.id, method: parsed.method, args: Array.isArray(parsed.args) ? parsed.args : [] };
  } catch {
    return undefined;
  }
}

/** An SDP answer to the page's own offer, from a second peer in the page: enough for the call to connect. */
function answerOffer(page: Page, offer: string): Promise<string> {
  return page.evaluate(async (sdp) => {
    const peer = new RTCPeerConnection();
    await peer.setRemoteDescription({ type: "offer", sdp });
    const answer = await peer.createAnswer();
    await peer.setLocalDescription(answer);
    // Kept, so the call it answers isn't left with a peer collected away.
    (window as unknown as { answering: RTCPeerConnection }).answering = peer;
    return answer.sdp ?? "";
  }, offer);
}

/**
 * A conversation of the sample Household's, fictional: two Members' turns, Robin's their own as the
 * household marks them for the local Caller, one Mise couldn't answer and the same sent again, a change
 * that expired and one tapped through, and a long answer last. The confirmations are worded as the
 * household words them.
 */
const CONVERSATION: ChatMessage[] = [
  { role: "member", speaker: "Alex", text: "What's for dinner Thursday?" },
  { role: "agent", text: "Leftovers of Wednesday's Beef and Broccoli Stir-Fry." },
  { role: "member", speaker: "Robin", text: "We're out of cumin", own: true, unanswered: true },
  { role: "member", speaker: "Robin", text: "We're out of cumin", own: true },
  { role: "agent", text: "Cumin is out. It goes on the next Grocery List." },
  { role: "member", speaker: "Alex", text: "Delete the Tomato Soup, nobody eats it" },
  { role: "confirmation", id: 1, summary: describeDeletion("Tomato Soup"), status: "expired" },
  { role: "member", speaker: "Alex", text: "I'm fine with milk now, take my intolerance off" },
  {
    role: "confirmation",
    id: 2,
    summary: describeMemberChange(
      { name: "Alex", email: "alex@example.com" },
      { loosened: [{ kind: "intolerance", allergen: "milk", term: "lactose" }], after: [] },
    ),
    status: "done",
  },
  {
    role: "member",
    speaker: "Robin",
    text: "What could we cook next week with the broccoli and apples? Keep Monday.",
    own: true,
  },
  {
    role: "agent",
    text: [
      "Next Week already uses up both:",
      "",
      "- Tuesday: Pork Chops with Apples, 35 minutes.",
      "- Wednesday: Beef and Broccoli Stir-Fry, 25 minutes, and enough left for Thursday.",
      "",
      "Monday stays Leftovers. Friday is still pencilled, so a Re-roll may change it. Shall I plan Sheet-Pan Lemon Chicken on Friday instead?",
    ].join("\n"),
  },
];

/** The conversation, then a change Mise holds for a tap: the newest turn. */
const HELD: ChatMessage[] = [
  ...CONVERSATION,
  { role: "member", speaker: "Robin", text: "Yes, and delete the Tomato Soup", own: true },
  { role: "agent", text: "Friday is Sheet-Pan Lemon Chicken. Deleting a Recipe needs your tap." },
  { role: "confirmation", id: 3, summary: describeDeletion("Tomato Soup"), status: "pending" },
];

function screens(ids: Map<string, number>): Screen[] {
  const recipe = ids.get(sampleWeek.dinners[0]?.recipe ?? "");
  const nav = (index: number) => (page: Page) => page.locator("nav.nav button").nth(index).click();
  // Ran out and Chat: icons on the Week, rows that say what they are elsewhere.
  const header = (index: number) => (page: Page) =>
    page.locator(".app-header :is(.button-row, .icon-button)").nth(index).click();
  // The add-dish form, its title and product filled in.
  const readyMadeForm = (title: string, product: string) => async (page: Page) => {
    await nav(1)(page);
    // The list's second add button: the first adds a Recipe.
    await page.locator("main .recipes-add button").nth(1).click();
    await page.locator("form input").nth(0).fill(title);
    await page.locator("form input").nth(1).fill(product);
  };
  // From the product's field, so the banner under it shows with what it's about.
  const productField = (page: Page) => page.locator("form label").nth(1);
  // Next Week's Monday, of Leftovers, and its Slot form.
  const nextMonday = (page: Page) => page.locator("section.day").first().locator("section.slot").first();
  // A dinner with a Recipe, opened, and its sheet's last row: Edit, after Keep and Mark as cooked.
  const editDinner = (slot: (page: Page) => Locator) => async (page: Page) => {
    await slot(page).locator(".dish-open").first().click();
    await page.locator(".sheet button.button-row").last().click();
  };
  // The first of next Week's pencilled dinners that Keep is offered for, and the first with a Recipe, by its Cook.
  const keepable = (page: Page) => page.locator("section.slot:has(.chip-plum):has(.slot-keep)").first();
  const keepableRecipe = (page: Page) =>
    page.locator("section.slot:has(.chip-plum):has(.slot-keep):has(.slot-cook)").first();
  // A dinner marked Ready-made: the chip beside its day that is neither Pencilled nor a Conflict.
  const readyMade = (page: Page) =>
    page.locator("section.slot:has(.slot-day .chip:not(.chip-plum):not(.chip-warn))").first();
  // The Week's controls, from its title down.
  const weekControls = (page: Page) => page.locator(".week-screen .page-header");
  const openUseUp = (page: Page) => page.locator(".proposal-use-up").click();
  // The Week's second tab, Next Week, by its place: the pseudo-locale renames it.
  const nextTab = (page: Page) => page.locator(".week-screen .segmented button").nth(1).click();
  // This Week's first dinner's Slot form with `title` picked in Choose a Recipe, after a Guest with
  // `guestAllergy` if given; Recipe titles are the seed's, the same in every variant.
  const picked = (title: string, guestAllergy?: string) => async (page: Page) => {
    await editDinner((page) => page.locator("section.slot").first())(page);
    if (guestAllergy) {
      await page.locator(".stepper input").fill("1");
      await page.locator("fieldset > button").click();
      await page.locator("fieldset .row-fields select").nth(1).selectOption(guestAllergy);
    }
    await page.locator(".recipe-field").click();
    await page.locator(".recipe-picker .row-open", { hasText: title }).click();
  };
  // Saved, and refused for the Conflicts it would bring: the refusal's sheet over the form.
  const refused = (title: string, guestAllergy?: string) => async (page: Page) => {
    await picked(title, guestAllergy)(page);
    await page.locator('.sheet form .sheet-foot button[type="submit"]').click();
    await page.locator(".sheet-header-warn").waitFor();
  };
  // A dinner with a Conflict nobody has overridden, by its chip beside the day; and one overridden, by
  // the note under its card.
  const flagged = (page: Page) => page.locator("section.slot:has(.slot-day .chip-warn)").first();
  const overridden = (page: Page) => page.locator("section.slot-card:has(> .override-note)").first();
  // This Week's first dinner, cooked once the Week is lived in: Rate it, its card's one action.
  const rateIt = (page: Page) => page.locator("section.day").first().locator(".compact .row-end button").click();
  // Once set, nothing the household says reaches the page: its connection is routed through
  // `holdAnswers`, as `setOffline` alone leaves an open WebSocket working.
  const held = { on: false };
  const sockets: WebSocketRoute[] = [];
  // Each screen's page is new, so the sockets of the screen before, closed with its page, are let go. Its
  // answers flow until the screen sets `held.on`, whatever the screen before left held.
  const holdAnswers = (page: Page) => {
    held.on = false;
    sockets.length = 0;
    return page.routeWebSocket(/./, (ws) => {
      sockets.push(ws);
      const server = ws.connectToServer();
      server.onMessage((message) => {
        if (!held.on) ws.send(message);
      });
    });
  };
  // Offline as a phone is: the open connection drops, and no new one gets through.
  const cutOff = async (page: Page) => {
    await page.routeWebSocket(/./, (ws) => ws.close());
    for (const socket of sockets) await socket.close();
    await page.context().setOffline(true);
  };
  // The local household has no model, so it can hold no conversation or Voice Session: the calls named
  // are answered here instead, with fictional turns, and every other call reaches it. Nothing is stored.
  const answering = (answers: Answers) => (page: Page) => {
    sockets.length = 0;
    return page.routeWebSocket(/./, (ws) => {
      sockets.push(ws);
      const server = ws.connectToServer();
      ws.onMessage(async (message) => {
        const request = rpcRequest(message);
        const key = request?.method === "callTool" ? `callTool:${String(request.args[0])}` : request?.method;
        const answer = key === undefined ? undefined : answers[key];
        const result = request && answer ? await answer(request.args, page) : PASS;
        if (result === PASS) return server.send(message);
        if (result !== HOLD)
          ws.send(JSON.stringify({ type: "rpc", id: request?.id, success: true, done: true, result }));
      });
    });
  };
  // The page's first screenful, where the shell's banners and header are.
  const pageTop = (page: Page) => page.locator("body");
  // The chat, opened over the Week from its header.
  const openChat = header(1);
  // A message typed into the chat's box and sent.
  const sendInChat = async (page: Page) => {
    await openChat(page);
    await page.locator(".sheet textarea").fill("Swap Friday for something quicker");
    await page.locator(".sheet form button[type='submit']").click();
  };
  // A conversation, and the mic as the household says voice stands: `available` unless given.
  const chatting = (
    conversation: ChatMessage[],
    availability: VoiceAvailability = { status: "available" },
    more: Answers = {},
  ): Answers => ({
    conversation: () => conversation,
    voiceAvailability: () => availability,
    ...more,
  });
  // A Voice Session the household starts: once it has, it says this device's session runs.
  const voiceStarts = (conversation: ChatMessage[]) => {
    let started = false;
    return chatting(
      conversation,
      { status: "available" },
      {
        voiceAvailability: (): VoiceAvailability =>
          started ? { status: "in_use", by: "Robin", yours: true } : { status: "available" },
        startVoice: async ([offer], page): Promise<VoiceStartReply> => {
          started = true;
          return { ok: true, value: { sdp: await answerOffer(page, String(offer)) } };
        },
        moveVoice: () => ({ ok: true }),
        endVoice: () => ({ ok: true }),
      },
    );
  };
  const refuseStart =
    (error: Extract<VoiceStartReply, { ok: false }>["error"]): Answer =>
    (): VoiceStartReply => ({ ok: false, error });
  // A start refused because `by` is talking: after it, the household says so when asked.
  const refusedFor = (by: string) => {
    let refused = false;
    return chatting(CONVERSATION, undefined, {
      voiceAvailability: (): VoiceAvailability =>
        refused ? { status: "in_use", by, yours: false } : { status: "available" },
      startVoice: (): VoiceStartReply => {
        refused = true;
        return { ok: false, error: { code: "in_use", by, message: "In use" } };
      },
    });
  };
  // The chat's mic, tapped.
  const talk = async (page: Page) => {
    await openChat(page);
    await page.locator(".sheet button.mic").click();
  };
  // When the day's minutes come back: the household's next local midnight, near enough for a screen.
  const tomorrow = () => new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  // Whether the household's answer to a refresh is refused, once the page has loaded.
  const refreshFails = { on: false };
  // A tool the household refuses, as it refuses a tick on a line it no longer has.
  const refuse = (): ToolResult<never> => ({
    ok: false,
    error: { code: "not_found", message: "Refused for a screen" },
  });
  // The Grocery List's first line, ticked as had.
  const tickFirst = (page: Page) => page.locator(".tick-row input[type='checkbox']").first().click();
  // The Grocery List, from the nav; its This Week and Next Week tabs by place; and its walking order, opened
  // where the list ends.
  const groceries = nav(2);
  const groceryTab = (index: number) => (page: Page) => page.locator("main .segmented button").nth(index).click();
  const walkingOrderToggle = (page: Page) => page.locator("main .walking-order-toggle");
  const openWalkingOrder = async (page: Page) => {
    await groceries(page);
    await walkingOrderToggle(page).click();
  };
  // Add a line, the progress bar's "+", and its sheet.
  const openAddLine = (page: Page) => page.locator("main .progress .icon-button-primary").click();
  // A line added from Add a line's sheet; online, once Mise has answered it and the list under the sheet shows
  // it, so the sheet says where it went. `removeByHand` takes it off this Week's list once taken.
  const addFromSheet = async (page: Page, text: string, { answered = true } = {}) => {
    await page.locator(".sheet form input").fill(text);
    await page.locator(".sheet form button[type='submit']").click();
    if (!answered) return;
    await page.waitForFunction(() => localStorage.getItem("mise.changes") === "[]");
    await page.locator("main .tick-row", { hasText: text }).waitFor();
  };
  // A line added by hand to this Week's list for one screen; and each line added by hand as `text`, by a screen
  // or its sheet, taken off this Week's list again once the screen is taken.
  const addByHand = (text: string) => () =>
    withAgent(async (agent) => {
      const { startDate } = (await call(agent, "get_week", {})) as Week;
      await call(agent, "add_grocery_line", { date: startDate, text });
    });
  const removeByHand = (text: string) => () =>
    withAgent(async (agent) => {
      const { sections } = (await call(agent, "get_grocery_list", {})) as GroceryList;
      for (const line of sections.flatMap((group) => group.lines)) {
        if (addedByHand(line) && line.name === text) await call(agent, "remove_grocery_line", { line: line.id });
      }
    });
  const lineByHand = (page: Page) => page.locator("main .tick-row:has(.line-remove)");
  // The Week's list with every line had, as the household answers once each is ticked. Ticked in the household
  // instead, a line of a Staple's Item would restock it, which no untick takes back, and Next Week's list is
  // built from the Staples after this stage.
  const everyLineHad: Answer = async ([, input]) => {
    const list = (await withAgent((agent) => call(agent, "get_grocery_list", input))) as GroceryList | null;
    const at = new Date().toISOString();
    const had = (line: GroceryLine) => (line.have ? line : { ...line, have: true, haveAt: at });
    return {
      ok: true,
      value: list && { ...list, sections: list.sections.map((group) => ({ ...group, lines: group.lines.map(had) })) },
    };
  };
  // The Week's list as the household answers it once built for a Week with no dinner planned and no Staple due:
  // built, with nothing on it and nothing changed under it.
  const builtEmpty: Answer = async ([, input]) => {
    const list = (await withAgent((agent) => call(agent, "get_grocery_list", input))) as GroceryList | null;
    return { ok: true, value: list && { ...list, planChanged: false, staplesChanged: false, sections: [] } };
  };
  // A newer build taking over the open page: the first claim is the first install, the second a newer build.
  const newerBuild = (page: Page) =>
    page.evaluate(() => {
      for (let claim = 0; claim < 2; claim++) navigator.serviceWorker.dispatchEvent(new Event("controllerchange"));
    });
  // A Recipe's Plan it, the article's one secondary, and its day list once the Week has loaded.
  const planIt = async (page: Page) => {
    await page.locator("article button.button-secondary").first().click();
    await page.locator(".plan-row").first().waitFor();
    // The sheet's rise ends: tapped while it moves, Playwright scrolls the sheet to what it taps.
    await page.waitForTimeout(400);
  };
  // The Recipes list with `query` typed in its search, once the search has answered.
  const searchRecipes = (query: string) => async (page: Page) => {
    await nav(1)(page);
    await page.locator(".recipe-row").first().waitFor();
    await page.locator("main input[type='search']").fill(query);
  };
  // New Recipe, the list's first add button.
  const newRecipe = async (page: Page) => {
    await nav(1)(page);
    await page.locator("main .recipes-add button").first().click();
  };
  // A Recipe's Edit, the first of the row of actions after its notes.
  const editRecipe = (page: Page) => page.locator("article .recipe-actions button").first().click();
  // Numbered from 00, by place in this list.
  return [
    { name: "setup", stage: "setup" },
    { name: "week" },
    // Before any Recipe, Proposing the Week is the one thing to do.
    { name: "week-empty", stage: "empty" },
    // Dinners chosen by hand, the Week not yet proposed: Propose in place of Re-roll and Use it up.
    { name: "week-unproposed", stage: "before-propose", focus: weekControls },
    { name: "week-dinner", open: (page) => page.locator(".dish-open").first().click(), overlay: true },
    { name: "week-next", path: "/?week=next" },
    { name: "week-offline", open: (page) => page.context().setOffline(true) },
    {
      name: "week-day-open",
      // The first day's breakfast and lunch unfolded, from the top of that day.
      open: (page) => page.locator("section.day .strip-plan").first().click(),
      focus: (page) => page.locator("section.day").first(),
    },
    {
      name: "week-effort",
      open: (page) => page.locator(".effort-budgets > summary").click(),
      focus: (page) => page.locator(".effort-budgets"),
    },
    { name: "ran-out", open: header(0), overlay: true },
    { name: "chat", open: header(1), overlay: true },
    {
      name: "ran-out-search",
      open: async (page) => {
        await header(0)(page);
        await page.locator(".sheet input[type='search']").fill("mil");
      },
      overlay: true,
    },
    {
      name: "ran-out-no-match",
      open: async (page) => {
        await header(0)(page);
        await page.locator(".sheet input[type='search']").fill("saffron");
      },
      overlay: true,
    },
    // The chat's states past an empty conversation, from fictional turns (see `answering`).
    { name: "chat-conversation", before: answering(chatting(CONVERSATION)), open: openChat, overlay: true },
    {
      name: "chat-conversation-start",
      // Scrolled back to its first turns: one Mise couldn't answer, and the changes that expired and went through.
      before: answering(chatting(CONVERSATION)),
      open: async (page) => {
        await openChat(page);
        await page.locator(".sheet .chat-log").evaluate((log) => {
          log.scrollTop = 0;
        });
      },
      overlay: true,
    },
    { name: "chat-held", before: answering(chatting(HELD)), open: openChat, overlay: true },
    {
      name: "chat-draft",
      before: answering(chatting(CONVERSATION)),
      open: async (page) => {
        await openChat(page);
        // Three lines at a phone's width, in each theme's type: the box grows to show them whole.
        await page.locator(".sheet textarea").fill("Can Friday be something quicker? Sam has practice until six.");
      },
      overlay: true,
    },
    {
      name: "chat-thinking",
      before: answering(chatting(CONVERSATION, undefined, { chat: () => HOLD })),
      open: sendInChat,
      overlay: true,
    },
    {
      name: "chat-unanswered",
      // The message sent, and the household couldn't answer it: it goes back in the box.
      before: answering(
        chatting(CONVERSATION, undefined, {
          chat: (): ChatReply => ({ ok: false, error: { code: "unanswered", message: "No answer for a screen" } }),
        }),
      ),
      open: sendInChat,
      overlay: true,
    },
    {
      name: "chat-tap-refused",
      // The held change tapped after it had changed: the household refuses it as expired.
      before: answering(
        chatting(HELD, undefined, {
          confirm: (): ToolResult<never> => ({ ok: false, error: { code: "expired", message: "Changed" } }),
        }),
      ),
      open: async (page) => {
        await openChat(page);
        await page.locator(".sheet .chat-confirmation-actions button").first().click();
      },
      overlay: true,
    },
    {
      name: "chat-voice-starting",
      before: answering(chatting(HELD, undefined, { startVoice: () => HOLD })),
      open: talk,
      overlay: true,
    },
    {
      name: "chat-voice",
      // A Voice Session running, with a change held for a tap: the large button tapped from across the kitchen.
      before: answering(voiceStarts(HELD)),
      open: async (page) => {
        await talk(page);
        await page.locator(".sheet .voice-listening").waitFor();
      },
      overlay: true,
    },
    {
      name: "chat-voice-refused",
      // Alex started a moment before, and no notice had reached this device: once it refuses, the
      // household says Alex is talking when the mic asks again.
      before: answering(refusedFor("Alex")),
      open: talk,
      overlay: true,
    },
    {
      name: "chat-voice-failed",
      before: answering(
        chatting(CONVERSATION, undefined, { startVoice: refuseStart({ code: "unavailable", message: "Failed" }) }),
      ),
      open: talk,
      overlay: true,
    },
    {
      name: "chat-mic-in-use",
      before: answering(chatting(CONVERSATION, { status: "in_use", by: "Alex", yours: false })),
      open: openChat,
      overlay: true,
    },
    {
      name: "chat-mic-spent",
      before: answering(chatting(CONVERSATION, { status: "spent", until: tomorrow() })),
      open: openChat,
      overlay: true,
    },
    {
      name: "chat-mic-off",
      before: answering(chatting(CONVERSATION, { status: "off" })),
      open: openChat,
      overlay: true,
    },
    {
      name: "chat-mic-offline",
      // The connection lost with the chat open, as it can't be opened offline, and a message typed:
      // the mic and Send disabled under one line saying why.
      before: answering(chatting(CONVERSATION)),
      open: async (page) => {
        await openChat(page);
        await page.locator(".sheet button.mic").waitFor();
        await page.locator(".sheet textarea").fill("Swap Friday for something quicker");
        await cutOff(page);
        await page.locator(".sheet button.chat-send:disabled").waitFor();
      },
      overlay: true,
    },
    // The app's shell: its header and banners on a page other than the Week, its load states, and the confirm sheet.
    {
      name: "shell-offline",
      focus: pageTop,
      open: async (page) => {
        await nav(2)(page);
        await page.context().setOffline(true);
      },
    },
    {
      name: "shell-update",
      focus: pageTop,
      open: async (page) => {
        await nav(2)(page);
        await newerBuild(page);
      },
    },
    {
      name: "shell-pending",
      focus: pageTop,
      // A line ticked offline waits to sync.
      before: answering({}),
      open: async (page) => {
        await nav(2)(page);
        await cutOff(page);
        await tickFirst(page);
      },
    },
    {
      name: "shell-refused",
      focus: pageTop,
      // A tick the household refuses, as it refuses one made offline whose line went with a rebuilt list.
      before: answering({ "callTool:set_have_tick": refuse }),
      open: async (page) => {
        await nav(2)(page);
        await tickFirst(page);
      },
    },
    {
      name: "shell-banners",
      focus: pageTop,
      // Every banner the shell can show at once: a newer build, offline, and a change waiting to sync.
      before: answering({}),
      open: async (page) => {
        await nav(2)(page);
        await newerBuild(page);
        await cutOff(page);
        await tickFirst(page);
      },
    },
    {
      name: "shell-loading",
      // A first visit, with nothing kept on this device, while nothing the household says reaches the page.
      before: (page) => page.routeWebSocket(/./, (ws) => ws.connectToServer().onMessage(() => {})),
    },
    { name: "shell-load-failed", before: answering({ "callTool:get_household": refuse }) },
    {
      name: "shell-refresh-failed",
      focus: pageTop,
      // The Household kept on this device from a first visit, then a refresh the household refuses.
      before: answering({ "callTool:get_household": () => (refreshFails.on ? refuse() : PASS) }),
      open: async (page) => {
        refreshFails.on = false;
        await page.locator(".week-screen section.day").first().waitFor();
        refreshFails.on = true;
        await page.reload();
        await page.locator("main .banner-amber").waitFor();
      },
    },
    {
      name: "shell-confirm",
      // Removing the Kitchen Display seeded asks in the confirm sheet.
      open: async (page) => {
        await nav(4)(page);
        await page.locator("button.row-open").nth(SETTINGS.indexOf("displays")).click();
        await page.locator("main .rows .button-row").first().click();
      },
      overlay: true,
    },
    { name: "recipes", open: nav(1) },
    { name: "recipe", path: `/?recipe=${recipe}` },
    { name: "recipe-resolving", path: `/?recipe=${ids.get("Shiso Rice Bowls")}` },
    {
      name: "recipe-on-the-plan",
      // The Week's last dinner, never before today: its On the plan line, from the title down.
      path: `/?recipe=${ids.get(sampleWeek.dinners.at(-1)?.recipe ?? "")}`,
      focus: (page) => page.locator("article .page-heading"),
    },
    { name: "recipe-plan", path: `/?recipe=${recipe}`, open: planIt, overlay: true },
    {
      name: "recipe-plan-unsafe",
      // Its Unresolved Ingredients might hold what Alex and Sam can't eat, so every day is flagged.
      path: `/?recipe=${ids.get("Shiso Rice Bowls")}`,
      open: planIt,
      overlay: true,
    },
    {
      name: "recipe-plan-replace",
      path: `/?recipe=${recipe}`,
      // The sample dinners are the Household's own, so the first day that can be picked asks first.
      open: async (page) => {
        await planIt(page);
        await page.locator(".plan-row:enabled").first().click();
      },
      overlay: true,
    },
    {
      name: "kitchen",
      path: `/?recipe=${recipe}`,
      open: (page) => page.locator(".page button.button-primary").first().click(),
      overlay: true,
    },
    {
      name: "kitchen-update",
      path: `/?recipe=${recipe}`,
      // A newer build taking over while cooking: the first claim is the first install, the second a newer build.
      open: async (page) => {
        await page.locator(".page button.button-primary").first().click();
        await page.evaluate(() => {
          for (let claim = 0; claim < 2; claim++) navigator.serviceWorker.dispatchEvent(new Event("controllerchange"));
        });
      },
      overlay: true,
    },
    { name: "recipes-ready-made-new", open: readyMadeForm("Frozen Pierogi", "frozen potato pierogi") },
    // Added with no Allergens ticked: the refusal under the picker, which takes the focus.
    {
      name: "recipes-ready-made-refused",
      open: async (page) => {
        await readyMadeForm("Frozen Pierogi", "frozen potato pierogi")(page);
        await page.locator('form button[type="submit"]').click();
      },
      focus: (page) => page.locator("form fieldset"),
    },
    {
      name: "recipes-ready-made-known",
      open: readyMadeForm("Dumpling Night", READY_MADE.product),
      focus: productField,
    },
    // A product naming an Item Mise ships: its Allergens AI-drafted, and the label to check.
    {
      name: "recipes-ready-made-shipped",
      open: readyMadeForm("Sardines on Toast", "sardines"),
      focus: productField,
    },
    {
      name: "recipes-ready-made-weighed",
      open: readyMadeForm("Grilled Chicken", "chicken breasts"),
      focus: productField,
    },
    {
      name: "recipes-ready-made-leftovers",
      open: async (page) => {
        await readyMadeForm("Frozen Pierogi", "frozen potato pierogi")(page);
        await page.locator('form input[type="checkbox"]').last().check();
      },
      // From the field above it, so the box shows with the buttons under it.
      focus: (page) => page.locator('form input[type="number"]').last(),
    },
    {
      name: "recipes-ready-made-chip",
      open: nav(1),
      focus: (page) => page.locator(".recipe-row:has(.chip:not(.chip-amber))").first(),
    },
    { name: "recipe-ready-made", path: `/?recipe=${ids.get(READY_MADE.title)}` },
    // The Recipes surface's states past a lived-in list, each opened by markup, as the pseudo-locale renames
    // every control.
    { name: "recipes-empty", stage: "empty", open: nav(1) },
    { name: "recipes-search", open: searchRecipes("bowls") },
    { name: "recipes-search-none", open: searchRecipes("saffron") },
    {
      name: "recipes-loading",
      // The list opened with the household's answers held back: what shows before the Recipes land.
      before: holdAnswers,
      open: async (page) => {
        await page.locator(".week-screen section.day").first().waitFor();
        held.on = true;
        await nav(1)(page);
      },
    },
    {
      name: "recipe-loading",
      // A Recipe opened from the list with the household's answers held back, once the list has shown:
      // Tomato Soup, planned nowhere, so this device keeps no copy of it to show at once.
      before: holdAnswers,
      open: async (page) => {
        await nav(1)(page);
        await page.locator(".recipe-row").first().waitFor();
        held.on = true;
        await page.locator(".recipe-row", { hasText: "Tomato Soup" }).click();
      },
    },
    // New Recipe, the list's first button, blank.
    { name: "recipe-new", open: newRecipe },
    // Its Save pressed with nothing typed: Mise says what's missing under the Title, which takes the focus.
    {
      name: "recipe-new-refused",
      open: async (page) => {
        await newRecipe(page);
        await page.locator('form button[type="submit"]').click();
      },
      overlay: true,
    },
    // Its Save pressed with Serves and Time out of range: Mise says each range under its field, and Serves
    // takes the focus.
    {
      name: "recipe-new-range",
      open: async (page) => {
        await newRecipe(page);
        // By place, not name: the pseudo variant renames every field. Serves, then Time.
        await page.locator("form input").first().fill("Dal");
        await page.locator('form input[type="number"]').nth(0).fill("101");
        await page.locator('form input[type="number"]').nth(1).fill("-5");
        await page.locator('form button[type="submit"]').click();
      },
      overlay: true,
    },
    // The edit view of a Recipe with Unresolved lines, a screenful at a time down to its Items and Delete.
    { name: "recipe-edit", path: `/?recipe=${ids.get("Shiso Rice Bowls")}`, open: editRecipe },
    {
      name: "recipe-edit-delete",
      path: `/?recipe=${ids.get("Shiso Rice Bowls")}`,
      open: async (page) => {
        await editRecipe(page);
        await page.locator("main .button-danger").click();
      },
      overlay: true,
    },
    { name: "recipe-no-photo", path: `/?recipe=${ids.get("Black Bean Burrito Bowls")}` },
    { name: "recipe-draft", path: `/?recipe=${ids.get(DRAFT)}` },
    {
      name: "recipe-offline",
      // Offline on a Recipe's page: Plan it disabled with its reason.
      path: `/?recipe=${recipe}`,
      before: answering({}),
      open: async (page) => {
        await page.locator("article button.button-secondary:enabled").first().waitFor();
        await cutOff(page);
        await page.locator("article button.button-secondary:disabled").first().waitFor();
      },
      // From Cook, so Plan it and its reason show under it.
      focus: (page) => page.locator("article .button-primary"),
    },
    {
      name: "recipe-offline-actions",
      // Offline at a Recipe's page's foot: Edit Recipe and Add or replace photo disabled, one line under their row.
      path: `/?recipe=${recipe}`,
      before: answering({}),
      open: async (page) => {
        await page.locator("article .recipe-actions button:enabled").first().waitFor();
        await cutOff(page);
        await page.locator("article .recipe-actions button:disabled").first().waitFor();
      },
      focus: (page) => page.locator("article .steps"),
    },
    {
      name: "recipe-edit-offline",
      // The connection lost in the edit view of a Recipe with a photo, its title changed: what was typed kept,
      // Remove photo, Save Recipe and Delete Recipe disabled, each with "Needs a connection." under it.
      stage: "filled",
      path: `/?recipe=${ids.get(FULLEST.title)}`,
      before: answering({}),
      open: async (page) => {
        await editRecipe(page);
        await page.locator("form input").first().fill(`${FULLEST.title}, the weeknight one`);
        await cutOff(page);
        await page.locator('form button[type="submit"]:disabled').waitFor();
      },
    },
    {
      name: "recipes-offline",
      // The list offline, after a Recipe was viewed: it offers that Recipe, kept on this device, and New Recipe
      // and Add a Ready-made dish are disabled under one line saying why.
      path: `/?recipe=${recipe}`,
      before: answering({}),
      open: async (page) => {
        await page.locator("article .steps li").first().waitFor();
        await cutOff(page);
        await page.locator("main button.back").click();
      },
      focus: pageTop,
    },
    {
      name: "recipe-plan-next",
      path: `/?recipe=${recipe}`,
      open: async (page) => {
        await planIt(page);
        await page.locator(".sheet .segmented").first().locator("button").nth(1).click();
      },
      overlay: true,
    },
    {
      name: "recipe-plan-override",
      // A flagged day on Next Week tapped, asked first if it's the Household's own, and refused: the
      // Override sheet over the days.
      path: `/?recipe=${ids.get("Shiso Rice Bowls")}`,
      open: async (page) => {
        await planIt(page);
        await page.locator(".sheet .segmented").first().locator("button").nth(1).click();
        await page.locator(".plan-row:enabled:has(.chip-warn)").first().click();
        const replace = page.locator(".plan-confirm .button-primary");
        if (await replace.isVisible()) await replace.click();
        await page.locator(".sheet-header-warn").waitFor();
      },
      overlay: true,
    },
    {
      name: "recipe-plan-override-no-ingredients",
      // The same for a Recipe with no Ingredients: its Conflicts say it has none yet (ADR 0034).
      stage: "filled",
      path: `/?recipe=${ids.get(NO_INGREDIENTS.title)}`,
      open: async (page) => {
        await planIt(page);
        await page.locator(".sheet .segmented").first().locator("button").nth(1).click();
        await page.locator(".plan-row:enabled:has(.chip-warn)").first().click();
        const replace = page.locator(".plan-confirm .button-primary");
        if (await replace.isVisible()) await replace.click();
        await page.locator(".sheet-header-warn").waitFor();
      },
      overlay: true,
    },
    // A Recipe showing every part its page has, a screenful at a time, and in the order a page reads.
    { name: "recipe-fullest", stage: "filled", path: `/?recipe=${ids.get(FULLEST.title)}` },
    {
      name: "recipe-fullest-banners",
      // Its three banners together, from the chips over them down: the screenfuls above cut between them.
      stage: "filled",
      path: `/?recipe=${ids.get(FULLEST.title)}`,
      focus: (page) => page.locator("article > .chips"),
    },
    {
      name: "recipe-plan-cooked",
      // Today's dinner cooked: its day can't be picked.
      stage: "filled",
      path: `/?recipe=${ids.get(FULLEST.title)}`,
      open: async (page) => {
        await planIt(page);
        // Its Course is a side, so the days shown are dinners.
        await page.locator(".sheet .segmented").first().locator("button").nth(0).click();
      },
      overlay: true,
    },
    {
      name: "recipe-photo-chosen",
      // A photo chosen with Mise's file picker and saved: beside its button, "Photo saved.", and the file's
      // name gone. It uploads the Recipe's own photo again.
      stage: "filled",
      path: `/?recipe=${ids.get(FULLEST.title)}`,
      open: async (page) => {
        await page.locator(".file-picker input").setInputFiles(join(repo, "fixtures/photos/sample-dish.jpg"));
        await page.locator(".recipe-actions .photo-status", { hasText: /\S/ }).waitFor();
        await page.locator(".file-picker .meta").waitFor({ state: "detached" });
      },
      focus: (page) => page.locator(".steps"),
    },
    {
      // The edit view of a Recipe with a photo, its Remove photo tapped: asked first in the confirm sheet.
      name: "recipe-edit-photo-remove",
      stage: "filled",
      path: `/?recipe=${ids.get(FULLEST.title)}`,
      open: async (page) => {
        await editRecipe(page);
        await page.locator("main .photo-edit button").click();
      },
      overlay: true,
    },
    {
      name: "week-cook-for-leftovers",
      // From the title of the Wednesday cooked for Thursday's Leftovers, so the two show together.
      focus: (page) => page.locator("section.slot", { hasText: sampleWeek.dinners[2]?.recipe ?? "" }).locator(".dish"),
    },
    {
      name: "week-next-ready-made",
      path: "/?week=next",
      focus: readyMade,
    },
    {
      name: "week-next-ready-made-sheet",
      path: "/?week=next",
      open: (page) => readyMade(page).locator(".dish-open").click(),
      overlay: true,
    },
    {
      name: "week-next-leftovers-of",
      path: "/?week=next",
      open: async (page) => {
        // Change dinner, after Keep when the Leftovers are pencilled.
        await nextMonday(page).locator("button.button-row").last().click();
        // Its meals from the Week before arrive a moment after the form opens.
        const list = page.locator(".sheet form select").filter({ has: page.locator('option[value*="/"]') });
        await list.waitFor();
        // A select's list is drawn by the system, which a screenshot leaves out: shown in the page instead.
        await list.evaluate((select: HTMLSelectElement) => {
          select.size = select.options.length;
        });
      },
      overlay: true,
    },
    { name: "week-kept", focus: weekControls },
    {
      name: "week-kept-form",
      open: editDinner((page) => page.locator("section.slot").first()),
      overlay: true,
    },
    {
      name: "week-kept-choose-recipe",
      // Choose a Recipe, opened from the Slot form's Recipe field, once the Recipes have arrived. A Guest
      // allergic to sesame, added to the form unsaved, flags Frozen Dumplings in view: the seed's only
      // other Recipe that conflicts, Shiso Rice Bowls, sorts below the fold. By markup, not by name, as
      // the pseudo variant renames every control.
      open: async (page) => {
        await editDinner((page) => page.locator("section.slot").first())(page);
        await page.locator(".stepper input").fill("1");
        await page.locator("fieldset > button").click();
        await page.locator("fieldset .row-fields select").nth(1).selectOption("sesame");
        await page.locator(".recipe-field").click();
        await page.locator(".recipe-picker .row-open").first().waitFor();
      },
      overlay: true,
    },
    { name: "week-next-keep", path: "/?week=next", focus: keepable },
    { name: "week-next-pencilled-form", path: "/?week=next", open: editDinner(keepableRecipe), overlay: true },
    { name: "week-next-use-up", path: "/?week=next", open: openUseUp, overlay: true },
    {
      name: "week-next-use-up-unchanged",
      path: "/?week=next",
      // Saved as it was, the Use it up changes no dinner.
      open: async (page) => {
        await openUseUp(page);
        await page.locator(".sheet .button-primary").click();
        await page.locator(".page-header p.banner-plum").waitFor();
      },
      focus: weekControls,
    },
    {
      name: "week-loading",
      // Next Week opened with the household's answers held back: the still blocks it shows while it loads.
      before: holdAnswers,
      open: async (page) => {
        held.on = true;
        await nextTab(page);
      },
      overlay: true,
    },
    {
      name: "week-next-offline-none",
      // Offline before next Week was ever kept on this device: This Week, with Next Week's tab
      // disabled. The Weeks' keeper saves both on loading, so next Week is taken out of what this
      // device keeps, once no answer can save it again and before the connection drops.
      before: holdAnswers,
      open: async (page) => {
        // Cut off once This Week has shown, or the page has no Week to switch from.
        await page.locator(".week-screen section.day").first().waitFor();
        held.on = true;
        await page.evaluate(() => {
          const kept = JSON.parse(localStorage.getItem("mise.weeks") ?? "[]") as { startDate: string }[];
          kept.sort((a, b) => a.startDate.localeCompare(b.startDate));
          localStorage.setItem("mise.weeks", JSON.stringify(kept.slice(0, 1)));
        });
        await cutOff(page);
        await page.locator(".week-screen .segmented button:disabled").waitFor();
      },
      overlay: true,
    },
    {
      name: "week-day-diners",
      // The first day's Day's Diners sheet, opened from its strip's count.
      open: (page) => page.locator("section.day button.strip-diners").first().click(),
      overlay: true,
    },
    // Two people a Recipe with Unresolved Ingredients may not suit, and the Guests one contains theirs.
    { name: "week-conflict-refused", open: refused("Shiso Rice Bowls"), overlay: true },
    { name: "week-conflict-refused-guests", open: refused(READY_MADE.title, "sesame"), overlay: true },
    {
      name: "week-conflict-override",
      // The refusal's reasons typed in, ready to save anyway.
      open: async (page) => {
        await refused("Shiso Rice Bowls")(page);
        for (const field of await page.locator(".sheet-header-warn ~ .sheet-body input").all())
          await field.fill("We checked the furikake and ginger labels");
      },
      overlay: true,
    },
    { name: "week-conflict-card", stage: "lived-in", focus: flagged },
    {
      name: "week-conflict-sheet",
      stage: "lived-in",
      open: (page) => flagged(page).locator(".dish-open").click(),
      overlay: true,
    },
    { name: "week-overridden-card", stage: "lived-in", focus: overridden },
    { name: "week-cooked-card", stage: "lived-in", focus: (page) => page.locator("section.day").first() },
    {
      name: "week-day-lunch",
      stage: "lived-in",
      // The second day unfolded: a lunch with a Recipe, whose title opens it.
      open: (page) => page.locator("section.day .strip-plan").nth(1).click(),
      focus: (page) => page.locator("section.day").nth(1),
    },
    { name: "week-cooked-rate", stage: "lived-in", open: rateIt, overlay: true },
    {
      name: "week-cooked-rate-picked",
      stage: "lived-in",
      // A rating picked: its note and Rate follow.
      open: async (page) => {
        await rateIt(page);
        await page.locator(".rating-choices label").first().click();
      },
      overlay: true,
    },
    { name: "grocery", open: nav(2) },
    // The Grocery List's states past a freshly built list, each opened by markup, as the pseudo-locale
    // renames every control.
    { name: "grocery-empty", stage: "empty", open: groceries },
    {
      name: "grocery-empty-next",
      open: async (page) => {
        await groceries(page);
        await groceryTab(1)(page);
      },
      focus: pageTop,
    },
    {
      name: "grocery-empty-next-offline",
      // Offline on Next Week, whose having no list this device kept: Build the Grocery List disabled.
      before: answering({}),
      open: async (page) => {
        await groceries(page);
        await page.locator(".tick-row").first().waitFor();
        await cutOff(page);
        await groceryTab(1)(page);
      },
      focus: pageTop,
    },
    {
      // A list built with nothing on it: laid out as a Week with no list, with Add a line its primary.
      name: "grocery-built-empty",
      stage: "shopping",
      before: answering({ "callTool:get_grocery_list": builtEmpty }),
      open: groceries,
      focus: pageTop,
    },
    {
      // A line just added: the sheet says which Store Section it went in.
      name: "grocery-add-line",
      after: removeByHand("eggs"),
      open: async (page) => {
        await groceries(page);
        await openAddLine(page);
        await addFromSheet(page, "eggs");
      },
      overlay: true,
    },
    {
      // Offline, a line just added waits to sync, and the sheet says it goes in its section once it does.
      name: "grocery-add-line-offline",
      before: answering({}),
      open: async (page) => {
        await groceries(page);
        await page.locator("main .tick-row").first().waitFor();
        await cutOff(page);
        await openAddLine(page);
        await addFromSheet(page, "eggs", { answered: false });
      },
      overlay: true,
    },
    {
      name: "grocery-walking-order",
      open: openWalkingOrder,
      focus: walkingOrderToggle,
    },
    {
      name: "grocery-walking-order-offline",
      before: answering({}),
      open: async (page) => {
        await openWalkingOrder(page);
        await cutOff(page);
      },
      focus: walkingOrderToggle,
    },
    {
      name: "grocery-loading",
      // Groceries opened with no list kept on this device, while nothing the household says reaches the page.
      before: holdAnswers,
      open: async (page) => {
        await page.locator(".week-screen section.day").first().waitFor();
        held.on = true;
        await page.evaluate(() => localStorage.removeItem("mise.groceryLists"));
        await groceries(page);
      },
      focus: pageTop,
    },
    {
      name: "grocery-offline-not-kept",
      // Offline before this device kept either Week's list: taken out of what it keeps once no answer can
      // save it again, and before the connection drops.
      before: holdAnswers,
      open: async (page) => {
        await page.locator(".week-screen section.day").first().waitFor();
        held.on = true;
        await page.evaluate(() => localStorage.removeItem("mise.groceryLists"));
        await cutOff(page);
        await groceries(page);
      },
      focus: pageTop,
    },
    // The plan changed since the list was built: the lived-in Week cooks a lunch and Shiso Rice Bowls.
    { name: "grocery-plan-changed", stage: "lived-in", open: groceries, focus: pageTop },
    // Mid-shop, a screenful at a time to its foot; the foot alone, under the progress bar; and the line
    // with the most parts, the garlic of three Recipes.
    { name: "grocery-shopping", stage: "shopping", open: groceries },
    {
      name: "grocery-shopping-foot",
      stage: "shopping",
      open: groceries,
      focus: (page) => page.locator("main .store-section").last(),
    },
    {
      name: "grocery-line-parts",
      stage: "shopping",
      open: groceries,
      focus: (page) => page.locator("main .tick-row", { has: page.locator(".qty", { hasText: "+" }) }),
    },
    // Every line ticked: the progress bar says nothing's left to get, and each Store Section's chip is its check.
    {
      name: "grocery-done",
      stage: "shopping",
      before: answering({ "callTool:get_grocery_list": everyLineHad }),
      open: groceries,
      focus: pageTop,
    },
    {
      name: "grocery-offline-shopping",
      stage: "shopping",
      // Offline mid-shop: a line ticked and one unticked beside the synced ticks, one ticked in the
      // last Store Section, and a line added, each waiting to sync. The one line of a Store Section
      // ticked too, so its chip shows nothing left to get.
      before: answering({}),
      open: async (page) => {
        await groceries(page);
        const ticks = page.locator("main .tick-row input[type='checkbox']");
        await ticks.first().waitFor();
        await cutOff(page);
        await page.locator("main .store-section:has(.tick-row:only-child) input[type='checkbox']").first().click();
        await ticks.nth(3).click();
        await ticks.nth(1).click();
        await page.locator("main .store-section").last().locator("input[type='checkbox']").first().click();
        await openAddLine(page);
        await page.locator(".sheet form input").fill("Birthday candles and a card for Grandma");
        await page.locator(".sheet form button[type='submit']").click();
        await page.locator(".sheet .sheet-header .icon-button").click();
      },
    },
    // A line added by hand, with its remove at its end; then offline and ticked, its remove disabled with
    // why under the line. Each screen adds the line itself and takes it off once taken.
    {
      name: "grocery-line-by-hand",
      stage: "shopping",
      before: addByHand("2 lemons"),
      after: removeByHand("2 lemons"),
      open: groceries,
      focus: (page) => page.locator("main .store-section:has(.line-remove)"),
    },
    {
      name: "grocery-line-by-hand-offline",
      stage: "shopping",
      before: async (page) => {
        await addByHand("2 lemons")();
        await answering({})(page);
      },
      after: removeByHand("2 lemons"),
      open: async (page) => {
        await groceries(page);
        await lineByHand(page).waitFor();
        await cutOff(page);
        await lineByHand(page).locator("input[type='checkbox']").click();
      },
      focus: (page) => page.locator("main .store-section:has(.line-remove)"),
    },
    // The notice naming the plan and the Staples both; offline, its Rebuild disabled with its reason
    // under it; then Next Week's, whose list has only the Staples changed (`changeUnderList`).
    { name: "grocery-notices", stage: "changed", open: groceries, focus: pageTop },
    {
      name: "grocery-notices-offline",
      stage: "changed",
      before: answering({}),
      open: async (page) => {
        await groceries(page);
        await page.locator("main .tick-row").first().waitFor();
        await cutOff(page);
        await page.locator("main .banner .control-reason").waitFor();
      },
      focus: (page) => page.locator("main .banner", { has: page.locator(".control-reason") }),
    },
    {
      name: "grocery-next-staples-changed",
      stage: "changed",
      open: async (page) => {
        await groceries(page);
        await groceryTab(1)(page);
        await page.locator("main .tick-row").first().waitFor();
      },
      focus: pageTop,
    },
    { name: "pantry", path: "/?pantry" },
    { name: "household", open: nav(4) },
    ...SETTINGS.map((setting, index) => ({
      name: `household-${setting}`,
      open: async (page: Page) => {
        await nav(4)(page);
        await page.locator("button.row-open").nth(index).click();
      },
    })),
    ...IMPORT_METHODS.map((method, index) => ({
      name: `household-import-${method}`,
      open: async (page: Page) => {
        await nav(4)(page);
        await page.locator("button.row-open").nth(SETTINGS.indexOf("import")).click();
        await page.locator("button.row-open").nth(index).click();
      },
    })),
    {
      // A Draft opened for editing on Review: the Recipe form, in the Draft's card.
      name: "household-review-edit",
      open: async (page: Page) => {
        await nav(4)(page);
        await page.locator("button.row-open").nth(SETTINGS.indexOf("review")).click();
        await page.locator(".draft-actions .button-secondary").first().click();
      },
    },
    {
      // Review offline: each Draft's Accept, Edit and Discard disabled, one line under them saying why; a
      // link-only Draft's screenshots and Fill in the Draft disabled too, each saying why.
      name: "household-review-offline",
      before: answering({}),
      open: async (page: Page) => {
        await nav(4)(page);
        await page.locator("button.row-open").nth(SETTINGS.indexOf("review")).click();
        await page.locator(".draft-actions button:enabled").first().waitFor();
        await cutOff(page);
        await page.locator(".draft-actions button:disabled").first().waitFor();
      },
    },
    {
      name: "household-resolve-create",
      open: async (page: Page) => {
        await nav(4)(page);
        await page.locator("button.row-open").nth(SETTINGS.indexOf("resolve")).click();
        // The first group with a name: a blank one has no buttons. Its second is Create an Item.
        await page.locator(".rows .row-end").first().locator("button").nth(1).click();
      },
    },
    {
      name: "household-member-edit",
      open: async (page: Page) => {
        await nav(4)(page);
        await page.locator("button.row-open").first().click();
        await page.locator(".rows .row-end button").first().click();
      },
    },
  ];
}

/** Daylight, kitchen mode, and the long pseudo-locale. */
const VARIANTS = [
  { name: "daylight", query: "", kitchen: false },
  { name: "kitchen", query: "", kitchen: true },
  { name: "pseudo", query: "pseudo", kitchen: false },
];

/** The variants to take: those `--variants` names, or all three. */
const variantNames = listArg("--variants");
const unknownVariant = variantNames.find((name) => !VARIANTS.some((variant) => variant.name === name));
if (unknownVariant) throw new Error(`No variant ${unknownVariant}: ${VARIANTS.map((v) => v.name).join(", ")}`);
const variants = VARIANTS.filter((variant) => variantNames.length === 0 || variantNames.includes(variant.name));

/** A phone in daylight, kept in kitchen mode for that variant as the Household page's switch keeps it. */
async function phone(browser: Browser, variant: (typeof VARIANTS)[number]) {
  // The mic granted, for the chat's Voice Session screens: the browser's fake device stands in for it.
  const context = await browser.newContext({
    ...devices["iPhone 15"],
    colorScheme: "light",
    permissions: ["microphone"],
  });
  if (variant.kitchen) await context.addInitScript(() => localStorage.setItem("mise.kitchenMode", "on"));
  return context;
}

/** Screenfuls past this are left out: the Items page lists the whole catalogue. */
const MAX_SCREENFULS = 6;

/**
 * Opens the screen's path (with the variant's query), lets it settle, and saves it a screenful at a
 * time as `<base>-1.png`, `<base>-2.png`…; returns the files saved.
 */
async function capture(page: Page, screen: Screen, query: string, base: string): Promise<string[]> {
  const url = new URL(screen.path ?? "/", `http://${host}`);
  if (query) url.searchParams.set(query, "");
  await screen.before?.(page);
  await page.goto(url.toString());
  await page.locator("main").first().waitFor();
  await page.waitForTimeout(1500);
  if (screen.open) {
    await screen.open(page);
    await page.waitForTimeout(1000);
  }
  const { scroll, view } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollHeight,
    view: window.innerHeight,
  }));
  if (screen.focus) {
    await screen
      .focus(page)
      .first()
      .evaluate((element) => {
        element.scrollIntoView({ block: "start" });
        window.scrollBy(0, -24);
      });
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${base}-1.png` });
    return [`${base}-1.png`];
  }
  const screenfuls = screen.overlay ? 1 : Math.min(MAX_SCREENFULS, Math.ceil(scroll / view));
  const saved: string[] = [];
  for (let index = 0; index < screenfuls; index++) {
    await page.evaluate((y) => window.scrollTo(0, y), index * view);
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${base}-${index + 1}.png` });
    saved.push(`${base}-${index + 1}.png`);
  }
  return saved;
}

/**
 * Removes a screen's files from earlier runs: its number is its place in the list, which moves as
 * screens are added, and a file left under an old number reads as the screen as it is now.
 */
async function removeEarlier(dir: string, name: string) {
  const earlier = new RegExp(`^\\d+-${name}-\\d+\\.png$`);
  for (const file of await readdir(dir)) if (earlier.test(file)) await rm(join(dir, file));
}

/**
 * Seeds the Household a stage at a time, as far as the last wanted screen needs, and after each saves
 * that stage's wanted screens in each variant taken; returns the ones not saved, as "variant/screen: error".
 */
async function screenshotEveryScreen(browser: Browser): Promise<string[]> {
  const taken = await readTaken();
  const source = webSource();
  const failures: string[] = [];
  // A screen that failed once fails the same way in every variant: its wait would only time out again.
  // By screen name, the `taken` entry its first failure recorded, for the variants it's skipped in.
  const failed = new Map<string, string>();
  const attempted = new Set<string>();
  const saved: string[] = [];
  // Filled as the sample Recipes are seeded, for the screens that open one by its link.
  const ids = new Map<string, number>();
  const stageOf = (screen: Screen) => screen.stage ?? "proposed";
  const stagesWanted = new Set(
    screens(ids)
      .filter((screen) => wanted(screen.name))
      .map(stageOf),
  );
  const last = Math.max(-1, ...[...stagesWanted].map((stage) => STAGES.indexOf(stage)));
  // One line per screen as it's taken, so a long run shows where it is and a failure shows when it happens.
  const total = screens(ids).filter((screen) => wanted(screen.name)).length * variants.length;
  let done = 0;
  const progress = (key: string, outcome = "") => console.log(`[${++done}/${total}] ${key}${outcome}`);
  for (const stage of STAGES.slice(0, last + 1)) {
    if (stage !== "setup") await withAgent((agent) => SEED_TO[stage](agent, ids));
    if (!stagesWanted.has(stage)) continue;
    for (const variant of variants) {
      const dir = join(screensOut, variant.name);
      await mkdir(dir, { recursive: true });
      for (const [index, screen] of screens(ids).entries()) {
        if (stageOf(screen) !== stage || !wanted(screen.name)) continue;
        const key = `${variant.name}/${screen.name}`;
        attempted.add(key);
        const failure = failed.get(screen.name);
        if (failure !== undefined) {
          taken[key] = failure;
          progress(key, " skipped: failed in an earlier variant");
          continue;
        }
        const context = await phone(browser, variant);
        const page = await context.newPage();
        const base = join(dir, `${String(index).padStart(2, "0")}-${screen.name}`);
        try {
          await removeEarlier(dir, screen.name);
          saved.push(...(await capture(page, screen, variant.query, base)));
          taken[key] = source;
          progress(key);
        } catch (error) {
          // Its first line: a Playwright error goes on with its call log.
          taken[key] = `${FAILED}${String(error).split("\n")[0]}`;
          failed.set(screen.name, taken[key]);
          failures.push(`${key}: ${error}`);
          progress(key, ` failed: ${taken[key].slice(FAILED.length)}`);
        } finally {
          await context.close();
          await screen.after?.();
        }
      }
    }
    await Bun.write(takenFile, JSON.stringify(taken, null, 2));
  }
  const which = only.length > 0 ? `the screens matching ${only.join(", ")}` : "every screen";
  console.log(`Saved ${failures.length > 0 ? `the rest of ${which}` : which}:`);
  // Absolute: the workspace filter prefixes each line with the worker's name, so a relative path misleads.
  for (const file of saved) console.log(`  ${file}`);
  // What a run of a few screens can't show: others broken since, by a change to what they open.
  const earlier = failedBefore(taken, attempted);
  if (earlier.length > 0) {
    console.error(`Failed on their last attempt, and not retaken now (${earlier.length}):`);
    for (const failure of earlier) console.error(`  ${failure}`);
  }
  return failures;
}

/**
 * Lists the screens whose last attempt failed, then those taken from older web source than now or never
 * taken, and fails if there are any.
 */
async function checkScreens() {
  const taken = await readTaken();
  const source = webSource();
  const failed = failedBefore(taken);
  const stale = screenKeys().filter((key) => taken[key] !== source && !taken[key]?.startsWith(FAILED));
  if (failed.length === 0 && stale.length === 0) {
    console.log("Every screen in dist/screens shows the current web source.");
    return;
  }
  if (failed.length > 0) {
    console.error(`Failed on their last attempt (${failed.length}):`);
    for (const failure of failed) console.error(`  ${failure}`);
  }
  if (stale.length > 0) {
    console.error(`Taken before the web source last changed, or never taken (${stale.length}):`);
    for (const key of stale) console.error(`  ${key}`);
  }
  console.error("Retake them with: bun run screenshot --screens --only <words>");
  process.exit(1);
}

if (process.argv.includes("--check")) {
  await checkScreens();
  process.exit(0);
}

// The store and wrangler's temporary files go on disk unless TMPDIR is set, as in `ci:summary`: a
// RAM-disk /tmp fills when several worktrees take screens at once.
const tmp = process.env.TMPDIR || join(repo, "node_modules", ".cache", "tmp");
await mkdir(tmp, { recursive: true });
const store = await mkdtemp(join(tmp, "mise-screenshot-"));
await run(["bun", "run", "--filter", "@mise/web", "build"], repo);
const worker = Bun.spawn(
  [
    "bunx",
    "wrangler",
    "dev",
    "--port",
    String(PORT),
    "--inspector-port",
    String(PORT + 1000),
    "--persist-to",
    store,
    "--var",
    "DEV_CALLER_EMAIL:cook@example.com",
  ],
  { cwd: join(import.meta.dir, ".."), env: { ...process.env, TMPDIR: tmp }, stdout: "ignore", stderr: "pipe" },
);
void passOnErrors(worker.stderr);
let failures: string[] = [];
try {
  await waitForWorker();
  // A fake mic and camera, so a Voice Session can start with no device and no prompt.
  const browser = await chromium.launch({
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  });
  try {
    if (everyScreen) failures = await screenshotEveryScreen(browser);
    else {
      await withAgent(async (agent) => {
        await setUp(agent);
        await seedSample(agent, new Map());
      });
      await screenshot(browser);
    }
  } finally {
    await browser.close();
  }
} finally {
  worker.kill();
  await worker.exited;
  await rm(store, { recursive: true, force: true });
}
if (failures.length > 0) {
  console.error(`Not saved (${failures.length}):`);
  for (const failure of failures) console.error(`  ${failure}`);
  process.exit(1);
}
