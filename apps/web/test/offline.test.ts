import {
  addDays,
  currentWeek,
  DEFAULT_EFFORT_BUDGETS,
  type HouseholdClock,
  type LocalDate,
  MEALS,
  type Recipe,
  type RecipeId,
  type Slot,
  type ToolResult,
  type Week,
} from "@mise/domain";
import { createRoot } from "solid-js";
import { afterEach, describe, expect, test } from "vitest";
import { keepGroceryLists, keepPlannedRecipes, savedRecipe, savedWeeks, saveRecipe, saveWeek } from "../src/offline";
import { createFakeClient } from "./fakeClient";

const household: HouseholdClock = {
  timezone: "America/Toronto",
  weekStartsOn: "monday",
  weekStartChanges: [],
};
const thisWeek = currentWeek(new Date(), household).startDate;
const nextWeek = addDays(thisWeek, 7);

function recipe(id: RecipeId, title: string): Recipe {
  return {
    id,
    title,
    tags: [],
    effortMinutes: 20,
    cuisine: null,
    mainProtein: null,
    course: null,
    readyMade: false,
    allergens: { kind: "known", allergens: [] },
    photoKey: null,
    baseServings: 4,
    ingredients: [],
    steps: [],
    recurring: null,
    yieldsLeftovers: false,
    prepAhead: null,
    notes: null,
    source: { kind: "manual" },
    importedPreference: null,
    createdAt: "2026-10-21T12:00:00.000Z",
    updatedAt: "2026-10-21T12:00:00.000Z",
    editedInAppAt: null,
    draft: false,
    lastCookedAt: null,
    cookCount: 0,
  };
}

const dal = recipe(1, "Dal");
const tacos = recipe(2, "Tacos");
const curry = recipe(3, "Curry");
const soup = recipe(4, "Soup");
const stew = recipe(7, "Stew");

const slotRecipe = ({ id, title, baseServings, photoKey, readyMade, allergens }: Recipe) => ({
  id,
  title,
  baseServings,
  photoKey,
  readyMade,
  allergens,
});

/** A Week starting `startDate` with `planned` dinners on its first days, in order. */
function week(startDate: LocalDate, planned: Partial<Slot>[] = []): Week {
  const dinners = planned.map((slot, day) => ({ ...slot, date: addDays(startDate, day) }));
  return {
    startDate,
    endDate: addDays(startDate, 6),
    slots: Array.from({ length: 7 }, (_, day) => addDays(startDate, day)).flatMap((date) =>
      MEALS.map(
        (meal): Slot => ({
          date,
          meal,
          kind: "unplanned",
          recipe: null,
          note: null,
          diners: [],
          dinersAreDefault: true,
          guests: 0,
          guestConstraints: [],
          servings: 0,
          cookFor: 0,
          leftoversOf: null,
          leftovers: [],
          conflicts: [],
          reason: null,
          cookedAt: null,
          ratings: [],
          ...(meal === "dinner" ? dinners.find((dinner) => dinner.date === date) : {}),
        }),
      ),
    ),
    effortBudgets: DEFAULT_EFFORT_BUDGETS,
    effortBudgetOverrides: {},
    proposalSeed: null,
    useUp: [],
  };
}

const cooking = (cooked: Recipe): Partial<Slot> => ({ kind: "recipe", recipe: slotRecipe(cooked) });
const leftoversOf = (cooked: Recipe): Partial<Slot> => ({
  kind: "leftovers",
  leftoversOf: { date: "2026-01-01", meal: "dinner", recipe: slotRecipe(cooked) },
});

type Answers = {
  weeks: Record<LocalDate, Week | "fails">;
  recipes: Recipe[];
  /** Answered with an error. */
  failing?: RecipeId[];
  /** Never answered: the call rejects, as one does when it times out. */
  timingOut?: RecipeId[];
  /** Answered only once this settles. */
  weeksWait?: Promise<void>;
};

/**
 * Keeps the planned Recipes the way the app does, and with `groceryLists` the Grocery Lists too,
 * answering from `answers`, which a test may change. `calls` are the calls made, in order.
 */
function keep(answers: Answers, { groceryLists = false } = {}) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const fake = createFakeClient(async (name, input): Promise<ToolResult<unknown>> => {
    calls.push([name, input]);
    if (name === "get_grocery_list") return { ok: true, value: null };
    if (name === "get_week") {
      await answers.weeksWait;
      const found = answers.weeks[input.date as LocalDate];
      return found === "fails" || !found
        ? { ok: false, error: { code: "not_found", message: "No" } }
        : { ok: true, value: found };
    }
    if (name === "get_recipe") {
      const found = answers.recipes.find((each) => each.id === input.id);
      if (found && answers.timingOut?.includes(found.id)) throw new Error("Timed out");
      return found && !answers.failing?.includes(found.id)
        ? { ok: true, value: found }
        : { ok: false, error: { code: "not_found", message: "No" } };
    }
    throw new Error(`Unexpected tool ${name}`);
  });
  const dispose = createRoot((dispose) => {
    if (groceryLists) keepGroceryLists(fake.client, () => household);
    keepPlannedRecipes(fake.client, () => household);
    return dispose;
  });
  disposers.push(dispose);
  return { ...fake, calls };
}

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
});

/** Lets every call in flight answer, and what it answers be saved. */
const settled = () => new Promise((resolve) => setTimeout(resolve));

test("every Recipe planned this Week and next, and each Leftovers' Recipe, is kept on this device", async () => {
  keep({
    weeks: {
      [thisWeek]: week(thisWeek, [cooking(dal), leftoversOf(tacos)]),
      [nextWeek]: week(nextWeek, [cooking(curry)]),
    },
    recipes: [dal, tacos, curry, soup],
  });
  await settled();

  expect(savedRecipe(dal.id)?.title).toBe("Dal");
  expect(savedRecipe(tacos.id)?.title).toBe("Tacos");
  expect(savedRecipe(curry.id)?.title).toBe("Curry");
  expect(savedRecipe(soup.id)).toBeUndefined();
});

test("a Recipe replanned away drops off this device, and the one planned in its place is kept", async () => {
  const answers: Answers = {
    weeks: { [thisWeek]: week(thisWeek, [cooking(dal), cooking(curry)]), [nextWeek]: week(nextWeek, [cooking(dal)]) },
    recipes: [dal, tacos, curry],
  };
  const { notify } = keep(answers);
  await settled();

  answers.weeks[thisWeek] = week(thisWeek, [cooking(tacos), cooking(soup)]);
  answers.recipes.push(soup);
  notify("plan");
  await settled();

  // Dal is still planned next Week.
  expect(savedRecipe(dal.id)?.title).toBe("Dal");
  expect(savedRecipe(curry.id)).toBeUndefined();
  expect(savedRecipe(tacos.id)?.title).toBe("Tacos");
  expect(savedRecipe(soup.id)?.title).toBe("Soup");
});

/** How many calls to each tool, and which Recipes `get_recipe` was called for, since `from`. */
function made(calls: Array<[string, Record<string, unknown>]>, from = 0) {
  const since = calls.slice(from);
  const count = (tool: string) => since.filter(([name]) => name === tool).length;
  return {
    get_week: count("get_week"),
    get_grocery_list: count("get_grocery_list"),
    get_recipe: since.flatMap(([name, input]) => (name === "get_recipe" ? [input.id] : [])).sort(),
  };
}

describe("a change to Recipes named in its notice", () => {
  /** Curry (3) planned this Week, and Leftovers of Stew (7) next Week. */
  const planned = (): Answers => ({
    weeks: { [thisWeek]: week(thisWeek, [cooking(curry)]), [nextWeek]: week(nextWeek, [leftoversOf(stew)]) },
    recipes: [dal, curry, stew],
  });

  test("costs the keepers no load when neither Week plans one of them", async () => {
    const answers: Answers = {
      ...planned(),
      weeks: { [thisWeek]: week(thisWeek, [cooking(curry)]), [nextWeek]: week(nextWeek) },
    };
    const { notify, calls } = keep(answers, { groceryLists: true });
    await settled();
    const before = calls.length;

    notify("recipes", [stew.id]);
    notify("recipes", [dal.id, stew.id]);
    await settled();

    expect(made(calls, before)).toEqual({ get_week: 0, get_grocery_list: 0, get_recipe: [] });
  });

  test("reloads both Weeks and Grocery Lists when one is planned, and only the planned Recipes named", async () => {
    const answers = planned();
    const { notify, calls } = keep(answers, { groceryLists: true });
    await settled();
    const before = calls.length;

    answers.recipes = [dal, { ...curry, title: "Green curry" }, { ...stew, title: "Beef stew" }];
    notify("recipes", [dal.id, stew.id]);
    await settled();

    expect(made(calls, before)).toEqual({ get_week: 2, get_grocery_list: 2, get_recipe: [stew.id] });
    expect(savedRecipe(stew.id)?.title).toBe("Beef stew");
    // Its notice named Stew alone, so Curry's saved copy stands.
    expect(savedRecipe(curry.id)?.title).toBe("Curry");
  });

  test("reloads the Grocery Lists when one is planned in a Week still loading", async () => {
    const answers: Answers = {
      ...planned(),
      weeks: { [thisWeek]: week(thisWeek, [cooking(curry)]), [nextWeek]: week(nextWeek) },
    };
    const { notify, calls } = keep(answers, { groceryLists: true });
    await settled();
    const before = calls.length;

    let answerWeeks!: () => void;
    answers.weeksWait = new Promise((resolve) => {
      answerWeeks = resolve;
    });
    answers.weeks[nextWeek] = week(nextWeek, [cooking(stew)]);
    notify("plan");
    await settled();
    notify("recipes", [stew.id]);
    await settled();
    answerWeeks();
    await settled();

    expect(made(calls, before)).toMatchObject({ get_grocery_list: 4 });
  });

  test("reloads a planned Recipe that failed to load last time, named or not", async () => {
    const answers = planned();
    const { notify } = keep(answers, { groceryLists: true });
    await settled();

    answers.recipes = [dal, { ...curry, title: "Green curry" }, stew];
    answers.timingOut = [curry.id];
    notify("recipes");
    await settled();
    expect(savedRecipe(curry.id)?.title).toBe("Curry");

    answers.timingOut = [];
    notify("recipes", [stew.id]);
    await settled();
    expect(savedRecipe(curry.id)?.title).toBe("Green curry");
  });

  test("reloads everything when another notice names none, alone or in the same burst", async () => {
    const answers = planned();
    const { notify } = keep(answers, { groceryLists: true });
    await settled();

    answers.recipes = [dal, { ...curry, title: "Green curry" }, stew];
    notify("recipes");
    await settled();
    expect(savedRecipe(curry.id)?.title).toBe("Green curry");

    answers.recipes = [dal, { ...curry, title: "Red curry" }, stew];
    notify("recipes", [stew.id]);
    notify("recipes");
    notify("recipes", [dal.id]);
    await settled();
    expect(savedRecipe(curry.id)?.title).toBe("Red curry");
  });

  test("leaves a reconnect reloading everything", async () => {
    const answers = planned();
    const { goOffline, goOnline, calls } = keep(answers, { groceryLists: true });
    await settled();
    goOffline();
    const before = calls.length;

    answers.recipes = [dal, { ...curry, title: "Green curry" }, { ...stew, title: "Beef stew" }];
    goOnline();
    await settled();

    expect(made(calls, before)).toEqual({ get_week: 2, get_grocery_list: 2, get_recipe: [curry.id, stew.id] });
    expect(savedRecipe(curry.id)?.title).toBe("Green curry");
  });
});

test("a Recipe no longer planned but last viewed still opens", async () => {
  const answers: Answers = {
    weeks: { [thisWeek]: week(thisWeek, [cooking(dal)]), [nextWeek]: week(nextWeek) },
    recipes: [dal],
  };
  const { notify } = keep(answers);
  await settled();
  saveRecipe(dal);

  answers.weeks[thisWeek] = week(thisWeek);
  notify("plan");
  await settled();

  expect(savedRecipe(dal.id)?.title).toBe("Dal");
});

test("a Recipe that fails to load keeps its earlier copy", async () => {
  const answers: Answers = {
    weeks: { [thisWeek]: week(thisWeek, [cooking(dal), cooking(tacos)]), [nextWeek]: week(nextWeek) },
    recipes: [dal, tacos],
  };
  const { notify } = keep(answers);
  await settled();

  answers.recipes = [
    { ...dal, title: "Red lentil dal" },
    { ...tacos, title: "Fish tacos" },
  ];
  answers.failing = [dal.id];
  notify("recipes");
  await settled();

  expect(savedRecipe(dal.id)?.title).toBe("Dal");
  expect(savedRecipe(tacos.id)?.title).toBe("Fish tacos");
});

test("a Recipe whose load times out keeps its earlier copy, and the rest are kept as they are now", async () => {
  const answers: Answers = {
    weeks: { [thisWeek]: week(thisWeek, [cooking(dal), cooking(tacos)]), [nextWeek]: week(nextWeek) },
    recipes: [dal, tacos, curry],
  };
  const { notify } = keep(answers);
  await settled();

  answers.weeks[nextWeek] = week(nextWeek, [cooking(curry)]);
  answers.timingOut = [dal.id];
  notify("plan");
  await settled();

  expect(savedRecipe(dal.id)?.title).toBe("Dal");
  expect(savedRecipe(curry.id)?.title).toBe("Curry");
});

test("a Week that fails to load leaves the kept Recipes as they were", async () => {
  const answers: Answers = {
    weeks: { [thisWeek]: week(thisWeek, [cooking(dal)]), [nextWeek]: week(nextWeek) },
    recipes: [dal],
  };
  const { notify } = keep(answers);
  await settled();

  answers.weeks[thisWeek] = week(thisWeek);
  answers.weeks[nextWeek] = "fails";
  notify("plan");
  await settled();

  expect(savedRecipe(dal.id)?.title).toBe("Dal");
});

test("a kept Recipe that no longer fits is ignored without losing the others", async () => {
  // As an older Mise kept them: Tacos from before Ready-made dishes, Dal broken.
  const { readyMade: _, ...oldTacos } = tacos;
  localStorage.setItem("mise.plannedRecipes", JSON.stringify({ [dal.id]: { id: dal.id }, [tacos.id]: oldTacos }));

  expect(savedRecipe(dal.id)).toBeUndefined();
  expect(savedRecipe(tacos.id)).toMatchObject({ title: "Tacos", readyMade: false });
});

test("a Recipe kept with no Ingredients from before that made its Allergens unknown reads them unknown, never No Allergens (ADR 0034)", () => {
  // As an older Mise kept them, planned and last viewed: no Ingredients, and no Allergens known.
  const none = { kind: "known", allergens: [] };
  localStorage.setItem("mise.plannedRecipes", JSON.stringify({ [soup.id]: { ...soup, allergens: none } }));
  localStorage.setItem("mise.recipe", JSON.stringify({ ...stew, allergens: none }));

  const unknown = { kind: "unknown", atLeast: [], unresolved: 0 };
  expect(savedRecipe(soup.id)?.allergens).toEqual(unknown);
  expect(savedRecipe(stew.id)?.allergens).toEqual(unknown);
});

test("this Week and next are kept on this device, earliest first, as last loaded", async () => {
  const answers: Answers = {
    weeks: { [thisWeek]: week(thisWeek, [cooking(dal)]), [nextWeek]: week(nextWeek) },
    recipes: [dal, curry],
  };
  const { notify } = keep(answers);
  await settled();
  answers.weeks[nextWeek] = week(nextWeek, [cooking(curry)]);
  notify("plan");
  await settled();

  expect(savedWeeks().map((kept) => [kept.startDate, kept.slots.flatMap((slot) => slot.recipe?.title ?? [])])).toEqual([
    [thisWeek, ["Dal"]],
    [nextWeek, ["Curry"]],
  ]);
});

test("a Week that fails to load leaves the kept Weeks as they were", async () => {
  const answers: Answers = {
    weeks: { [thisWeek]: week(thisWeek, [cooking(dal)]), [nextWeek]: week(nextWeek) },
    recipes: [dal],
  };
  const { notify } = keep(answers);
  await settled();

  answers.weeks[thisWeek] = week(thisWeek);
  answers.weeks[nextWeek] = "fails";
  notify("plan");
  await settled();

  expect(savedWeeks().map((kept) => kept.startDate)).toEqual([thisWeek, nextWeek]);
  expect(savedWeeks()[0]?.slots.some((slot) => slot.recipe?.title === "Dal")).toBe(true);
});

test("the current Week saved again keeps next Week, and lets go of those ended", () => {
  localStorage.setItem("mise.weeks", JSON.stringify([week(addDays(thisWeek, -7)), week(thisWeek), week(nextWeek)]));

  saveWeek(week(thisWeek, [cooking(dal)]));

  expect(savedWeeks().map((kept) => kept.startDate)).toEqual([thisWeek, nextWeek]);
  expect(savedWeeks()[0]?.slots.some((slot) => slot.recipe?.title === "Dal")).toBe(true);
});

test("a kept Week that no longer fits is ignored without losing the other", () => {
  // As an older Mise kept them: next Week from before Weeks could run past seven days, this one broken.
  const { endDate: _, ...oldNext } = week(nextWeek);
  localStorage.setItem("mise.weeks", JSON.stringify([{ startDate: thisWeek }, oldNext]));

  expect(savedWeeks().map((kept) => [kept.startDate, kept.endDate])).toEqual([[nextWeek, addDays(nextWeek, 6)]]);
});

test("a kept Week from before its Recipes carried their Allergens still shows, their Allergens unknown", () => {
  // As an older Mise kept it: Dal planned, then eaten as Leftovers, neither with its Allergens.
  const old = week(thisWeek, [cooking(dal), leftoversOf(dal)]);
  for (const slot of old.slots) {
    for (const recipe of [slot.recipe, slot.leftoversOf?.recipe])
      if (recipe) delete (recipe as { allergens?: unknown }).allergens;
  }
  localStorage.setItem("mise.weeks", JSON.stringify([old]));

  const [kept] = savedWeeks();
  const unknown = { kind: "unknown", atLeast: [], unresolved: 1 };
  expect(kept?.slots.find((slot) => slot.recipe)?.recipe?.allergens).toEqual(unknown);
  expect(kept?.slots.find((slot) => slot.leftoversOf)?.leftoversOf?.recipe?.allergens).toEqual(unknown);
});
