import {
  DEFAULT_EFFORT_BUDGETS,
  type Household,
  ITEMS,
  type Item,
  normaliseItemName,
  type Recipe,
  type RecipeSummary,
  recipeAllergens,
  STORE_SECTIONS,
  type UnresolvedGroup,
} from "@mise/domain";
import { cleanup, render, screen, waitFor, within } from "@solidjs/testing-library";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, onTestFinished, test } from "vitest";
import { App } from "../src/App";
import type { MiseClient } from "../src/client";
import { createFakeClient } from "./fakeClient";
import { primaries } from "./primaries";

const household: Household = {
  name: "The Tremblays",
  timezone: "America/Vancouver",
  dinnerTime: "18:00",
  weekStartsOn: "monday",
  weekStartChanges: [],
  units: "metric",
  locale: "en-CA",
  voiceMinutesPerDay: 30,
  members: [],
  effortBudgets: DEFAULT_EFFORT_BUDGETS,
  storeSections: [...STORE_SECTIONS],
};

const toast: Recipe = {
  id: 1,
  title: "Toast",
  baseServings: 2,
  ingredients: [
    { raw: "2 slices bread", amount: { min: 2, max: 2 }, unit: "slice", name: "bread", note: null, item: null },
    {
      raw: "1 tbsp butter, softened",
      amount: { min: 1, max: 1 },
      unit: "tbsp",
      name: "butter",
      note: "softened",
      item: "butter",
    },
  ],
  steps: ["Toast the bread.", "Butter it."],
  tags: ["breakfast"],
  effortMinutes: 5,
  cuisine: null,
  mainProtein: null,
  course: null,
  readyMade: false,
  recurring: "weekly",
  yieldsLeftovers: false,
  prepAhead: null,
  notes: null,
  photoKey: null,
  allergens: { kind: "unknown", atLeast: ["milk"], unresolved: 1 },
  source: { kind: "manual" },
  importedPreference: null,
  createdAt: "2026-10-21T12:00:00.000Z",
  updatedAt: "2026-10-21T12:00:00.000Z",
  editedInAppAt: null,
  draft: false,
  lastCookedAt: null,
  cookCount: 0,
};

const rice: Recipe = {
  ...toast,
  id: 2,
  title: "Rice",
  ingredients: [{ raw: "1 cup rice", amount: { min: 1, max: 1 }, unit: "cup", name: "rice", note: null, item: "rice" }],
  tags: [],
  recurring: null,
  allergens: { kind: "known", allergens: [] },
};

const summaryOf = ({
  id,
  title,
  tags,
  effortMinutes,
  cuisine,
  mainProtein,
  course,
  readyMade,
  allergens,
  photoKey,
}: Recipe) =>
  ({
    id,
    title,
    tags,
    effortMinutes,
    cuisine,
    mainProtein,
    course,
    readyMade,
    allergens,
    photoKey,
  }) satisfies RecipeSummary;

/** The Recipes' Unresolved lines grouped by name, most frequent first, as `list_unresolved_ingredients` gives them. */
function unresolvedGroups(recipes: Recipe[]): UnresolvedGroup[] {
  const groups = new Map<string, UnresolvedGroup>();
  for (const recipe of recipes) {
    for (const ingredient of recipe.ingredients.filter((line) => line.item === null)) {
      const text = normaliseItemName(ingredient.name);
      const group = groups.get(text) ?? { text, count: 0, lines: [], recipes: [] };
      group.count += 1;
      group.lines.push(ingredient.raw);
      if (!group.recipes.some((r) => r.id === recipe.id)) group.recipes.push({ id: recipe.id, title: recipe.title });
      groups.set(text, group);
    }
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || a.text.localeCompare(b.text));
}

/**
 * A client over a fixed set of Recipes that records every tool call made and every photo uploaded;
 * offline, every call fails.
 */
function fakeClient(
  stored: Recipe[],
  {
    online = true,
    home = household,
    held = [] as string[],
    items = ITEMS as readonly Item[],
    photoSaved = async () => true,
    photoRemoved = async () => true,
  } = {},
) {
  let recipes = stored;
  const calls: { name: string; input: unknown }[] = [];
  const photos: { recipeId: number; photo: Blob }[] = [];
  // The calls to the tools `held` wait here until `release` lets them through.
  const waiting: (() => void)[] = [];
  const release = () => {
    for (const go of waiting.splice(0)) go();
  };
  const { client, notify, goOffline, goOnline } = createFakeClient(
    async (name: string, input: Record<string, unknown>) => {
      calls.push({ name, input });
      if (held.includes(name)) await new Promise<void>((resolve) => waiting.push(resolve));
      switch (name) {
        case "get_household":
          return { ok: true, value: home };
        case "get_caller":
          return { ok: true, value: null };
        case "search_recipes": {
          const query = String(input.query ?? "").toLowerCase();
          return {
            ok: true,
            value: recipes.filter((recipe) => recipe.title.toLowerCase().includes(query)).map(summaryOf),
          };
        }
        case "get_recipe": {
          const recipe = recipes.find((r) => r.id === input.id);
          return recipe ? { ok: true, value: recipe } : { ok: false, error: { code: "not_found", message: "" } };
        }
        case "list_items":
          return { ok: true, value: items };
        case "list_unresolved_ingredients":
          return { ok: true, value: unresolvedGroups(recipes) };
        case "list_drafts":
          return {
            ok: true,
            value: recipes.filter((recipe) => recipe.draft).map((recipe) => ({ recipe, duplicateOf: [] })),
          };
        case "list_suggestions":
        case "list_import_flags":
        case "list_import_runs":
        case "list_untagged_recipes":
          return { ok: true, value: [] };
        case "create_recipe":
        case "create_ready_made_recipe":
          return { ok: true, value: { ...rice, id: 3, title: String(input.title) } };
        case "update_recipe":
          return { ok: true, value: { ...toast, ...input } };
        case "delete_recipe": {
          const recipe = recipes.find((r) => r.id === input.id);
          if (!recipe) return { ok: false, error: { code: "not_found", message: "" } };
          recipes = recipes.filter((r) => r !== recipe);
          queueMicrotask(() => notify("recipes"));
          return { ok: true, value: recipe };
        }
        default:
          throw new Error(`Unexpected tool ${name}`);
      }
    },
    {
      online,
      uploadPhoto: async (recipeId, photo) => {
        photos.push({ recipeId, photo });
        return photoSaved();
      },
      removePhoto: async (recipeId) => {
        calls.push({ name: "removePhoto", input: { recipeId } });
        return photoRemoved();
      },
    },
  );
  return { client, calls, photos, release, notify, goOffline, goOnline };
}

test("the Recipes are listed, and searching narrows them", async () => {
  const user = userEvent.setup();
  const { client, calls } = fakeClient([toast, rice]);
  await openRecipes(client);

  await screen.findByRole("button", { name: "Toast" });
  expect(screen.getByRole("button", { name: "Rice" })).toBeTruthy();

  await user.type(screen.getByRole("searchbox", { name: "Search Recipes" }), "ric");

  await waitForGone(() => screen.queryByRole("button", { name: "Toast" }));
  expect(screen.getByRole("button", { name: "Rice" })).toBeTruthy();
  expect(calls.filter((call) => call.name === "search_recipes").at(-1)?.input).toEqual({ query: "ric" });
});

test("All Recipes goes back to the list as it was left: its search and Recipes, not loaded again", async () => {
  const user = userEvent.setup();
  const { client, calls } = fakeClient([toast, rice]);
  await openRecipes(client);
  await user.type(await screen.findByRole("searchbox", { name: "Search Recipes" }), "ric");
  await waitForGone(() => screen.queryByRole("button", { name: "Toast" }));
  const searches = calls.filter((call) => call.name === "search_recipes").length;

  await user.click(screen.getByRole("button", { name: "Rice" }));
  await screen.findByRole("heading", { name: "Rice" });
  await user.click(screen.getByRole("button", { name: "All Recipes" }));

  expect((screen.getByRole("searchbox", { name: "Search Recipes" }) as HTMLInputElement).value).toBe("ric");
  expect(screen.getByRole("button", { name: "Rice" })).toBeTruthy();
  expect(calls.filter((call) => call.name === "search_recipes")).toHaveLength(searches);
});

test("All Recipes goes back to where the list was scrolled, wherever the Recipe and its edit view were left", async () => {
  const user = userEvent.setup();
  // The browser's word on the page's scroll, since the test's page lays nothing out.
  let scrollY = 0;
  const scrolledTo: unknown[] = [];
  const original = Object.getOwnPropertyDescriptor(window, "scrollY");
  const scrollTo = window.scrollTo;
  onTestFinished(() => {
    if (original) Object.defineProperty(window, "scrollY", original);
    window.scrollTo = scrollTo;
  });
  Object.defineProperty(window, "scrollY", { configurable: true, get: () => scrollY });
  window.scrollTo = ((options: ScrollToOptions) => {
    scrolledTo.push(options.top);
    scrollY = options.top ?? scrollY;
  }) as typeof window.scrollTo;
  await openRecipes(fakeClient([toast, rice]).client);

  scrollY = 1200;
  await user.click(await screen.findByRole("button", { name: "Rice" }));
  await screen.findByRole("heading", { name: "Rice" });
  scrollY = 300;
  // The edit view's All Recipes goes back to the Recipe; the Recipe's, to the list.
  await user.click(screen.getByRole("button", { name: "Edit Recipe" }));
  await user.click(await screen.findByRole("button", { name: "All Recipes" }));
  await screen.findByRole("heading", { name: "Rice" });
  await user.click(screen.getByRole("button", { name: "All Recipes" }));

  expect(scrolledTo.at(-1)).toBe(1200);
});

test("a link to a Recipe loads no list until All Recipes shows it", async () => {
  const user = userEvent.setup();
  window.history.replaceState(null, "", `/?recipe=${toast.id}`);
  onTestFinished(() => window.history.replaceState(null, "", "/"));
  const { client, calls } = fakeClient([toast, rice]);
  render(() => <App client={client} />);
  await screen.findByRole("heading", { name: "Toast" });
  const searches = () => calls.filter((call) => call.name === "search_recipes").length;
  expect(searches()).toBe(0);

  await user.click(screen.getByRole("button", { name: "All Recipes" }));

  expect(await screen.findByRole("button", { name: "Rice" })).toBeTruthy();
  expect(searches()).toBe(1);
});

test("the Recipes changing while one shows load the list once, as All Recipes shows it", async () => {
  const user = userEvent.setup();
  const { client, calls, notify } = fakeClient([toast, rice]);
  await openRecipes(client);
  await user.click(await screen.findByRole("button", { name: "Rice" }));
  await screen.findByRole("heading", { name: "Rice" });
  const searches = () => calls.filter((call) => call.name === "search_recipes").length;
  const before = searches();

  notify("recipes");
  notify("recipes");
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(searches()).toBe(before);

  await user.click(screen.getByRole("button", { name: "All Recipes" }));
  await waitFor(() => expect(searches()).toBe(before + 1));
});

test("a Recipe deleted is gone from the list it goes back to, before the list loads again", async () => {
  const user = userEvent.setup();
  const { client, release } = fakeClient([toast, rice], { held: ["search_recipes"] });
  await openRecipes(client);
  release();
  await user.click(await screen.findByRole("button", { name: "Toast" }));
  await user.click(await screen.findByRole("button", { name: "Edit Recipe" }));
  await user.click(screen.getByRole("button", { name: "Delete Recipe" }));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete Recipe" }));

  await screen.findByRole("searchbox", { name: "Search Recipes" });
  expect(screen.queryByRole("button", { name: "Toast" })).toBeNull();
  expect(screen.getByRole("button", { name: "Rice" })).toBeTruthy();
  release();
});

test("the two ways to add a Recipe come before the search, and the Recipes follow the search directly", async () => {
  const { client } = fakeClient([toast, rice]);
  await openRecipes(client);

  await screen.findByRole("button", { name: "Toast" });
  const main = screen.getByRole("main");
  const search = within(main).getByRole("searchbox", { name: "Search Recipes" });
  const list = within(main).getByRole("list");
  const order = [...within(main).getAllByRole("button"), search, list]
    .filter((element) => element === list || !list.contains(element))
    .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
    .map((element) => (element === search ? "search" : element === list ? "list" : element.textContent));
  expect(order).toEqual(["New Recipe", "Add a Ready-made dish", "search", "list"]);
});

test("offline, New Recipe and Add a Ready-made dish are disabled, with one line under the pair saying why", async () => {
  const fake = fakeClient([toast, rice]);
  await openRecipes(fake.client);
  await screen.findByRole("button", { name: "Toast" });
  fake.goOffline();

  const add = [
    screen.getByRole("button", { name: "New Recipe" }),
    screen.getByRole("button", { name: "Add a Ready-made dish" }),
  ] as HTMLButtonElement[];
  await waitFor(() => expect(add.map((button) => button.disabled)).toEqual([true, true]));
  expect(add.map(description)).toEqual(["Needs a connection.", "Needs a connection."]);
  expect(screen.getAllByText("Needs a connection.")).toHaveLength(1);

  fake.goOnline();
  await waitFor(() => expect(add.map((button) => button.disabled)).toEqual([false, false]));
  expect(add.map((button) => button.getAttribute("aria-describedby"))).toEqual([null, null]);
});

test("with no Recipes, the list says where they come from and its one primary, Import, opens Import", async () => {
  const user = userEvent.setup();
  const { client } = fakeClient([]);
  await openRecipes(client);

  expect(await screen.findByText("No Recipes yet. Import them, or add one.")).toBeTruthy();
  expect(primaries()).toEqual(["Import"]);

  await user.click(screen.getByRole("button", { name: "Import" }));

  expect(await screen.findByText("Household · Import")).toBeTruthy();
});

test("a search that matches nothing can be cleared, which lists the Recipes again with the focus back in the search", async () => {
  const user = userEvent.setup();
  const { client } = fakeClient([toast, rice]);
  await openRecipes(client);
  await screen.findByRole("button", { name: "Toast" });
  const search = screen.getByRole("searchbox", { name: "Search Recipes" });

  await user.type(search, "saffron");
  expect(await screen.findByText("No Recipes match.")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Clear search" }));

  expect(search).toHaveProperty("value", "");
  expect(await screen.findByRole("button", { name: "Toast" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Rice" })).toBeTruthy();
  expect(document.activeElement).toBe(search);
});

test("the Recipes list loads its photos only as they scroll into view", async () => {
  const { client } = fakeClient([{ ...toast, photoKey: "photos/toast" }, rice]);
  await openRecipes(client);

  const photo = (await screen.findByRole("button", { name: "Toast" })).querySelector(".thumb img");
  expect(photo?.getAttribute("loading")).toBe("lazy");
  expect(photo?.getAttribute("decoding")).toBe("async");
});

test("tapping anywhere on a Recipe row opens the Recipe", async () => {
  const user = userEvent.setup();
  const { client } = fakeClient([toast, rice]);
  await openRecipes(client);

  await user.click(await screen.findByText("Breakfast · 5 minutes"));

  expect(await screen.findByRole("heading", { name: "Toast" })).toBeTruthy();
});

test("a Recipe row with Unresolved Ingredients shows an amber Allergens unknown chip and its sentence", async () => {
  const { client } = fakeClient([toast, rice]);
  await openRecipes(client);

  const row = await screen.findByRole("button", { name: "Toast" });
  expect(within(row).getByText("Allergens unknown").classList.contains("chip-amber")).toBe(true);
  expect(within(row).getByText("Allergens unknown: 1 Ingredient is Unresolved. Contains at least: Milk.")).toBeTruthy();
  const known = screen.getByRole("button", { name: "Rice" });
  expect(within(known).queryByText("Allergens unknown")).toBeNull();
  expect(within(known).getByText("No Allergens.")).toBeTruthy();
});

test("a Recipe marks its Unresolved lines, not the Items the others map to, and its Allergens unknown banner leads to resolving its first", async () => {
  const user = userEvent.setup();
  // Another Recipe's Unresolved line comes first in Resolve Ingredients, which opens at Toast's, not its top.
  const caesar: Recipe = {
    ...rice,
    id: 3,
    title: "Caesar salad",
    ingredients: [
      { raw: "4 anchovy", amount: { min: 4, max: 4 }, unit: null, name: "anchovy", note: null, item: null },
    ],
    allergens: { kind: "unknown", atLeast: [], unresolved: 1 },
  };
  const { client } = fakeClient([toast, rice, caesar]);
  await openRecipes(client);

  await user.click(await screen.findByRole("button", { name: "Toast" }));

  await screen.findByRole("heading", { name: "Toast" });
  const lines = within(screen.getByRole("list", { name: "Ingredients" })).getAllByRole("listitem");
  expect(lines.map((line) => line.textContent)).toEqual(["2 slices bread" + "Unresolved", "1 tbsp butter, softened"]);
  expect(screen.getByText("Every week")).toBeTruthy();
  const banner = screen
    .getByText("Allergens unknown: 1 Ingredient is Unresolved. Contains at least: Milk.")
    .closest(".banner") as HTMLElement;
  expect(banner.classList.contains("banner-amber")).toBe(true);
  await user.click(within(banner).getByRole("button", { name: "Resolve them" }));

  expect(await screen.findByText("Household · Resolve Ingredients")).toBeTruthy();
  const bread = await screen.findByRole("article", { name: "Bread" });
  expect(screen.getByRole("article", { name: "Anchovy" }).compareDocumentPosition(bread)).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
  await waitFor(() => expect(document.activeElement).toBe(bread));
});

/** A Recipe with no Ingredients, its Allergens as the household derives them from none (ADR 0034). */
const soup: Recipe = { ...rice, id: 6, title: "Mystery soup", ingredients: [], allergens: recipeAllergens([]) };
/** A link-only Draft: a link Mise couldn't read, so no Ingredients and no Steps. */
const dumplings: Recipe = { ...soup, id: 4, title: "Grandma's dumplings", steps: [], draft: true };

test("a Recipe with no Ingredients has Allergens unknown, never No Allergens, and Add them opens its edit view", async () => {
  const user = userEvent.setup();
  const { client } = fakeClient([soup]);
  await openRecipes(client);

  const row = await screen.findByRole("button", { name: "Mystery soup" });
  expect(within(row).getByText("Allergens unknown").classList.contains("chip-amber")).toBe(true);
  expect(within(row).getByText("Allergens unknown: it has no Ingredients yet.")).toBeTruthy();
  await user.click(row);

  await screen.findByRole("heading", { level: 1, name: "Mystery soup" });
  expect(screen.queryByText("No Allergens.")).toBeNull();
  const banner = screen.getByText("Allergens unknown: it has no Ingredients yet.").closest(".banner") as HTMLElement;
  expect(banner.classList.contains("banner-amber")).toBe(true);
  expect(within(banner).queryByRole("button", { name: "Resolve them" })).toBeNull();
  await user.click(within(banner).getByRole("button", { name: "Add them" }));

  const title = await screen.findByRole("heading", { level: 1, name: "Mystery soup" });
  expect(screen.getByText("Edit Recipe").nextElementSibling).toBe(title);
  expect(screen.getByRole("textbox", { name: /Ingredients/ })).toBeTruthy();
  // The banner's button went with the page: the focus starts again at the edit view's heading.
  expect(document.activeElement).toBe(title);
});

test("offline, a Recipe's Add them is disabled, saying why, as Edit Recipe is: where it leads can't save", async () => {
  const fake = fakeClient([soup]);
  await openRecipes(fake.client);
  await userEvent.click(await screen.findByRole("button", { name: "Mystery soup" }));
  const add = (await screen.findByRole("button", { name: "Add them" })) as HTMLButtonElement;
  fake.goOffline();

  await waitFor(() => expect(add.disabled).toBe(true));
  expect(description(add)).toBe("Needs a connection.");

  fake.goOnline();
  await waitFor(() => expect(add.disabled).toBe(false));
  expect(add.getAttribute("aria-describedby")).toBeNull();
});

test("a Draft's page says it's a Draft, and Review it opens Review at that Draft", async () => {
  const user = userEvent.setup();
  const scrolled = watchScrolling();
  const other: Recipe = { ...dumplings, id: 7, title: "Aunt May's pie" };
  window.history.replaceState(null, "", `/?recipe=${dumplings.id}`);
  onTestFinished(() => window.history.replaceState(null, "", "/"));
  render(() => <App client={fakeClient([other, dumplings]).client} />);

  const title = await screen.findByRole("heading", { level: 1, name: "Grandma's dumplings" });
  // The overline over the title names it a Draft.
  expect(screen.getByText("Draft").nextElementSibling).toBe(title);
  const banner = screen
    .getByText("That Recipe is a Draft: accept it on the Review screen to plan it.")
    .closest(".banner") as HTMLElement;
  expect(banner.classList.contains("banner-plum")).toBe(true);
  // Its Allergens straight under the title's meta line, whether it's safe first; then the banner.
  const meta = screen.getByText("Serves 2 · 5 minutes");
  expect(meta.previousElementSibling).toBe(title);
  const allergens = screen.getByText("Allergens unknown: it has no Ingredients yet.").parentElement;
  expect(meta.parentElement?.nextElementSibling).toBe(allergens);
  expect(allergens?.nextElementSibling).toBe(banner);
  expect(screen.queryByRole("button", { name: "Plan it" })).toBeNull();
  await user.click(within(banner).getByRole("button", { name: "Review it" }));

  expect(await screen.findByText("Household · Review")).toBeTruthy();
  const draft = await screen.findByRole("article", { name: "Grandma's dumplings" });
  await waitFor(() => expect(document.activeElement).toBe(draft));
  expect(scrolled).toContain(draft);
  expect(scrolled).not.toContain(screen.getByRole("article", { name: "Aunt May's pie" }));
});

test("a Draft's Add them opens Review at that Draft, where its Ingredients are added", async () => {
  const user = userEvent.setup();
  window.history.replaceState(null, "", `/?recipe=${dumplings.id}`);
  onTestFinished(() => window.history.replaceState(null, "", "/"));
  render(() => <App client={fakeClient([dumplings]).client} />);

  await screen.findByRole("heading", { level: 1, name: "Grandma's dumplings" });
  const banner = screen.getByText("Allergens unknown: it has no Ingredients yet.").closest(".banner") as HTMLElement;
  await user.click(within(banner).getByRole("button", { name: "Add them" }));

  expect(await screen.findByText("Household · Review")).toBeTruthy();
  const draft = await screen.findByRole("article", { name: "Grandma's dumplings" });
  await waitFor(() => expect(document.activeElement).toBe(draft));
});

test("tapping an Unresolved chip opens Resolve Ingredients with that Ingredient in view", async () => {
  const user = userEvent.setup();
  const scrolled = watchScrolling();
  const flour: Recipe = {
    ...rice,
    id: 3,
    title: "Pancakes",
    ingredients: [
      { raw: "2 cups flour", amount: { min: 2, max: 2 }, unit: "cup", name: "flour", note: null, item: null },
    ],
  };
  const { client } = fakeClient([flour, toast]);
  await openRecipes(client);

  await user.click(await screen.findByRole("button", { name: "Toast" }));
  const list = await screen.findByRole("list", { name: "Ingredients" });
  const line = (raw: string) => within(list).getByText(raw).closest("li") as HTMLElement;
  expect(within(line("1 tbsp butter, softened")).queryByRole("button", { name: "Unresolved" })).toBeNull();
  const chip = within(line("2 slices bread")).getByRole("button", { name: "Unresolved" });
  expect(within(chip).getByText("Unresolved").classList.contains("chip-amber")).toBe(true);
  expect(chip.getAttribute("aria-describedby")).toBe(within(list).getByText("2 slices bread").id);
  await user.click(chip);

  expect(await screen.findByText("Household · Resolve Ingredients")).toBeTruthy();
  const nav = screen.getByRole("navigation");
  expect(within(nav).getByRole("button", { name: "Household" }).getAttribute("aria-current")).toBe("page");
  const group = await screen.findByRole("article", { name: "Bread" });
  await waitFor(() => expect(document.activeElement).toBe(group));
  expect(scrolled).toContain(group);
  expect(scrolled).not.toContain(screen.getByRole("article", { name: "Flour" }));
});

test("Resolve Ingredients opened again from the Household, after an Unresolved chip opened it, opens at the top", async () => {
  const user = userEvent.setup();
  const scrolled = watchScrolling();
  const { client } = fakeClient([toast]);
  await openRecipes(client);
  await user.click(await screen.findByRole("button", { name: "Toast" }));
  await user.click(await screen.findByRole("button", { name: "Unresolved" }));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("article", { name: "Bread" })));

  await user.click(screen.getByRole("button", { name: "Household", current: false }));
  scrolled.length = 0;
  (document.activeElement as HTMLElement).blur();
  await user.click(await screen.findByRole("button", { name: /^Resolve Ingredients/ }));

  const group = await screen.findByRole("article", { name: "Bread" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(scrolled).not.toContain(group);
  expect(document.activeElement).not.toBe(group);
});

/** The elements scrolled into view; jsdom has no scrolling of its own. */
function watchScrolling() {
  const scrolled: Element[] = [];
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this);
  };
  return scrolled;
}

afterEach(() => {
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
});

test("a Recipe row on the Recipes screen is never flagged for a Conflict: only Choose a Recipe, over a Slot, flags", async () => {
  const home: Household = {
    ...household,
    members: [{ id: 1, name: "Robin", email: null, constraints: [{ kind: "allergy", allergen: "milk" }] }],
  };
  const { client } = fakeClient([toast, rice], { home });
  await openRecipes(client);

  const row = await screen.findByRole("button", { name: "Toast" });
  expect(row.querySelector(".chip-warn")).toBeNull();
  expect(String(row.getAttribute("aria-describedby")).split(" ")).toHaveLength(2);
});

test("a Recipe's tags and cuisine are sentence-cased, and its lines are not", async () => {
  const user = userEvent.setup();
  const tagged = { ...rice, tags: ["weeknight"], cuisine: "mediterranean" };
  const { client } = fakeClient([tagged]);
  await openRecipes(client);

  expect(await screen.findByText("Weeknight · 5 minutes")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Rice" }));

  expect(await screen.findByText("Serves 2 · 5 minutes · Mediterranean")).toBeTruthy();
  expect(screen.getByText("Weeknight")).toBeTruthy();
  const lines = within(screen.getByRole("list", { name: "Ingredients" })).getAllByRole("listitem");
  expect(lines[0]?.textContent).toMatch(/^1 cup rice/);
});

test("a Recipe's Main protein is left out of its page's meta line, so it never reads as an Allergen, and stays in its edit view", async () => {
  const user = userEvent.setup();
  const egg: Recipe = {
    ...rice,
    cuisine: "japanese",
    mainProtein: "egg",
    allergens: { kind: "known", allergens: ["egg"] },
  };
  await openRecipes(fakeClient([egg]).client);

  await user.click(await screen.findByRole("button", { name: "Rice" }));
  const heading = await screen.findByRole("heading", { name: "Rice" });

  expect(heading.nextElementSibling?.textContent).toBe("Serves 2 · 5 minutes · Japanese");
  await user.click(screen.getByRole("button", { name: "Edit Recipe" }));
  expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Main protein" }).value).toBe("egg");
});

test("a Recipe whose lines all resolved lists its Allergens", async () => {
  const user = userEvent.setup();
  const { client } = fakeClient([toast, rice]);
  await openRecipes(client);

  await user.click(await screen.findByRole("button", { name: "Rice" }));

  expect(await screen.findByText("No Allergens.")).toBeTruthy();
});

test("a Recipe's photo is chosen with Mise's file picker, which names it until beside it says the photo is saved", async () => {
  const user = userEvent.setup();
  let save = (_saved: boolean) => {};
  const { client, photos } = fakeClient([toast, rice], {
    photoSaved: () => new Promise<boolean>((resolve) => (save = resolve)),
  });
  await openRecipes(client);
  await user.click(await screen.findByRole("button", { name: "Toast" }));

  const photo = new File([new Uint8Array([0xff, 0xd8])], "toast.jpg", { type: "image/jpeg" });
  const picker = await screen.findByLabelText("Add or replace photo");
  await user.upload(picker, photo);

  const row = screen.getByRole("button", { name: "Edit Recipe" }).parentElement as HTMLElement;
  expect(within(row).getByText("Chosen: toast.jpg")).toBeTruthy();
  expect(within(row).getByRole("status").textContent).toBe("Uploading…");
  expect(photos).toEqual([{ recipeId: 1, photo }]);
  // Disabled while it uploads, the picker loses the focus to the page, as a browser drops it; jsdom keeps it.
  expect((picker as HTMLInputElement).disabled).toBe(true);
  picker.blur();

  save(true);

  await waitFor(() => expect(within(row).getByRole("status").textContent).toBe("Photo saved."));
  expect(screen.queryByText("Chosen: toast.jpg")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  // Once it's done, the picker takes the focus back from the page.
  expect(document.activeElement).toBe(picker);
});

test("a photo that fails to save says so beside its button, not at the page's top, and keeps the file's name", async () => {
  const user = userEvent.setup();
  const { client } = fakeClient([toast, rice], { photoSaved: async () => false });
  await openRecipes(client);
  await user.click(await screen.findByRole("button", { name: "Toast" }));

  const photo = new File([new Uint8Array([0xff, 0xd8])], "toast.jpg", { type: "image/jpeg" });
  await user.upload(await screen.findByLabelText("Add or replace photo"), photo);

  const row = screen.getByRole("button", { name: "Edit Recipe" }).parentElement as HTMLElement;
  await waitFor(() => expect(within(row).getByRole("status").textContent).toBe("The photo could not be saved."));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(within(row).getByText("Chosen: toast.jpg")).toBeTruthy();
});

test("a new Recipe is created from its lines and fields", async () => {
  const user = userEvent.setup();
  const { client, calls } = fakeClient([]);
  await openRecipes(client);

  await user.click(await screen.findByRole("button", { name: "New Recipe" }));
  await user.type(screen.getByRole("textbox", { name: "Title" }), "Dal");
  await user.clear(screen.getByRole("spinbutton", { name: "Serves" }));
  await user.type(screen.getByRole("spinbutton", { name: "Serves" }), "6");
  await user.type(screen.getByRole("textbox", { name: "Ingredients" }), "1 cup red lentils{enter}1 tbsp ghee");
  await user.type(screen.getByRole("textbox", { name: "Steps" }), "Rinse.{enter}{enter}Simmer.");
  await user.type(screen.getByRole("textbox", { name: "Tags" }), "vegetarian, weeknight");
  await user.type(screen.getByRole("spinbutton", { name: "Time (minutes)" }), "40");
  await user.selectOptions(screen.getByRole("combobox", { name: "Course" }), "Main dish");
  await user.selectOptions(screen.getByRole("combobox", { name: "Recurring" }), "monday");
  await user.click(screen.getByRole("checkbox", { name: "Yields Leftovers" }));
  await user.type(screen.getByRole("textbox", { name: "Notes" }), "From a friend.");
  await user.click(screen.getByRole("button", { name: "Save Recipe" }));

  expect(calls.find((call) => call.name === "create_recipe")?.input).toEqual({
    title: "Dal",
    baseServings: 6,
    ingredients: ["1 cup red lentils", "1 tbsp ghee"],
    steps: ["Rinse.", "", "Simmer."],
    tags: ["vegetarian", "weeknight"],
    effortMinutes: 40,
    cuisine: null,
    mainProtein: null,
    course: "main",
    recurring: { weekday: "monday" },
    yieldsLeftovers: true,
    readyMade: false,
    prepAhead: null,
    notes: "From a friend.",
  });
});

test("a Ready-made dish is added in one call, saying whether it yields Leftovers", async () => {
  const user = userEvent.setup();
  const { client, calls } = fakeClient([]);
  await openRecipes(client);

  await user.click(await screen.findByRole("button", { name: "Add a Ready-made dish" }));
  await user.type(screen.getByRole("textbox", { name: "Title" }), "Costco lasagna");
  await user.type(screen.getByRole("textbox", { name: "Product" }), "Kirkland lasagna");
  await user.click(screen.getByRole("checkbox", { name: "Contains none of these" }));
  await user.click(screen.getByRole("checkbox", { name: "Yields Leftovers" }));
  await user.click(screen.getByRole("button", { name: "Add dish" }));

  expect(calls.find((call) => call.name === "create_ready_made_recipe")?.input).toEqual({
    title: "Costco lasagna",
    product: "Kirkland lasagna",
    baseServings: 4,
    allergens: [],
    section: "frozen",
    steps: [""],
    effortMinutes: null,
    yieldsLeftovers: true,
  });
});

test("a Recipe saved with no Title says so under it, in Mise's words, with the focus moved there", async () => {
  const user = userEvent.setup();
  const { client, calls } = fakeClient([]);
  await openRecipes(client);

  await user.click(await screen.findByRole("button", { name: "New Recipe" }));
  await user.click(screen.getByRole("button", { name: "Save Recipe" }));

  const title = screen.getByRole("textbox", { name: "Title", description: "Give it a title." });
  expect(document.activeElement).toBe(title);
  expect(title.compareDocumentPosition(screen.getByText("Give it a title."))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect((title.closest("form") as HTMLFormElement).noValidate).toBe(true);
  expect(calls.map((call) => call.name)).not.toContain("create_recipe");

  // Once a title is typed, its sentence goes.
  await user.type(title, "Dal");
  expect(screen.queryByText("Give it a title.")).toBeNull();
});

test("a Recipe saved with Serves empty says so under it, with the focus moved there once the Title is in", async () => {
  const user = userEvent.setup();
  const { client, calls } = fakeClient([]);
  await openRecipes(client);

  await user.click(await screen.findByRole("button", { name: "New Recipe" }));
  await user.clear(screen.getByRole("spinbutton", { name: "Serves" }));
  await user.click(screen.getByRole("button", { name: "Save Recipe" }));

  // Both say what's missing; the focus goes to the first.
  const serves = screen.getByRole("spinbutton", { name: "Serves", description: "Say how many it serves." });
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Title", description: "Give it a title." }));

  await user.type(screen.getByRole("textbox", { name: "Title" }), "Dal");
  await user.click(screen.getByRole("button", { name: "Save Recipe" }));
  expect(document.activeElement).toBe(serves);
  expect(calls.map((call) => call.name)).not.toContain("create_recipe");
});

test("a Recipe saved with Serves or Time out of range says so under each, in Mise's words, with the focus on the first", async () => {
  const user = userEvent.setup();
  const { client, calls } = fakeClient([]);
  await openRecipes(client);

  await user.click(await screen.findByRole("button", { name: "New Recipe" }));
  await user.type(screen.getByRole("textbox", { name: "Title" }), "Dal");
  await user.clear(screen.getByRole("spinbutton", { name: "Serves" }));
  await user.type(screen.getByRole("spinbutton", { name: "Serves" }), "101");
  // Pasted whole: typed, the browser drops a lone "-".
  await user.click(screen.getByRole("spinbutton", { name: "Time (minutes)" }));
  await user.paste("-5");
  await user.click(screen.getByRole("button", { name: "Save Recipe" }));

  const serves = screen.getByRole("spinbutton", { name: "Serves", description: "Serves 1 to 100." });
  expect(serves.getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(serves);
  const time = screen.getByRole("spinbutton", { name: "Time (minutes)" });
  expect(description(time)).toBe(
    "0 to 1440 minutes, or leave it empty. From starting to eating. Leave empty if unknown.",
  );
  expect(time.getAttribute("aria-invalid")).toBe("true");
  // Under each field, before its hint; nothing reached the household, so the foot has no refusal.
  expect(time.compareDocumentPosition(screen.getByText("0 to 1440 minutes, or leave it empty."))).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
  expect(screen.queryByRole("alert")).toBeNull();

  // A whole number in range clears each; a fraction of a serving is out of range too.
  await user.clear(serves);
  await user.paste("2.5");
  await user.clear(time);
  await user.click(screen.getByRole("button", { name: "Save Recipe" }));
  expect(screen.queryByText("0 to 1440 minutes, or leave it empty.")).toBeNull();
  expect(document.activeElement).toBe(serves);
  expect(calls.map((call) => call.name)).not.toContain("create_recipe");

  await user.clear(serves);
  await user.type(serves, "6");
  expect(screen.queryByText("Serves 1 to 100.")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Save Recipe" }));
  await waitFor(() => expect(calls.map((call) => call.name)).toContain("create_recipe"));
});

test("a Recipe saved with text that isn't a number in Serves or Time is refused as out of range, never saved as empty", async () => {
  const user = userEvent.setup();
  const { client, calls } = fakeClient([]);
  await openRecipes(client);

  await user.click(await screen.findByRole("button", { name: "New Recipe" }));
  await user.type(screen.getByRole("textbox", { name: "Title" }), "Dal");
  const serves = screen.getByRole("spinbutton", { name: "Serves" });
  const time = screen.getByRole("spinbutton", { name: "Time (minutes)" });
  holdNotANumber(serves);
  holdNotANumber(time);
  await user.click(screen.getByRole("button", { name: "Save Recipe" }));

  // Not "Say how many it serves.": the field isn't empty, it holds what Mise can't read.
  expect(description(serves)).toBe("Serves 1 to 100.");
  expect(document.activeElement).toBe(serves);
  expect(description(time)).toBe(
    "0 to 1440 minutes, or leave it empty. From starting to eating. Leave empty if unknown.",
  );
  expect(calls.map((call) => call.name)).not.toContain("create_recipe");
});

test("a Ready-made saved with a needed field empty says so under each, with the focus moved to the first", async () => {
  const user = userEvent.setup();
  const { client, calls } = fakeClient([]);
  await openRecipes(client);

  await user.click(await screen.findByRole("button", { name: "Add a Ready-made dish" }));
  await user.clear(screen.getByRole("spinbutton", { name: "Serves" }));
  await user.click(screen.getByRole("button", { name: "Add dish" }));

  const title = screen.getByRole("textbox", { name: "Title", description: "Give it a title." });
  expect((title.closest("form") as HTMLFormElement).noValidate).toBe(true);
  expect(document.activeElement).toBe(title);
  // The Product's sentence is read before its hint, as it shows above it.
  const product = screen.getByRole("textbox", { name: "Product" });
  expect(description(product)).toBe(
    "Name the product as it's sold. As it is sold, such as “Kirkland lasagna”. The Grocery List buys it by this name, in whole packs.",
  );
  const serves = screen.getByRole("spinbutton", { name: "Serves", description: "Say how many it serves." });

  await user.type(title, "Costco lasagna");
  await user.click(screen.getByRole("button", { name: "Add dish" }));
  expect(document.activeElement).toBe(product);

  await user.type(product, "Kirkland lasagna");
  await user.click(screen.getByRole("button", { name: "Add dish" }));
  expect(document.activeElement).toBe(serves);
  expect(calls.map((call) => call.name)).not.toContain("create_ready_made_recipe");
});

test("a Ready-made saved with Serves or Hands-on time out of range says so under each, with the focus on the first", async () => {
  const user = userEvent.setup();
  const { client, calls } = fakeClient([]);
  await openRecipes(client);

  await user.click(await screen.findByRole("button", { name: "Add a Ready-made dish" }));
  await user.type(screen.getByRole("textbox", { name: "Title" }), "Costco lasagna");
  await user.type(screen.getByRole("textbox", { name: "Product" }), "Kirkland lasagna");
  await user.click(screen.getByRole("checkbox", { name: "Contains none of these" }));
  await user.clear(screen.getByRole("spinbutton", { name: "Serves" }));
  await user.type(screen.getByRole("spinbutton", { name: "Serves" }), "0");
  await user.type(screen.getByRole("spinbutton", { name: "Hands-on time (minutes)" }), "2000");
  await user.click(screen.getByRole("button", { name: "Add dish" }));

  const serves = screen.getByRole("spinbutton", { name: "Serves", description: "Serves 1 to 100." });
  expect(serves.getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(serves);
  const time = screen.getByRole("spinbutton", { name: "Hands-on time (minutes)" });
  expect(time.getAttribute("aria-invalid")).toBe("true");
  expect(description(time)).toBe(
    "0 to 1440 minutes, or leave it empty. The minutes someone spends on it, not the oven's. Leave empty if unknown.",
  );
  expect(screen.queryByRole("alert")).toBeNull();

  await user.clear(serves);
  await user.type(serves, "4");
  await user.click(screen.getByRole("button", { name: "Add dish" }));
  expect(document.activeElement).toBe(time);
  expect(calls.map((call) => call.name)).not.toContain("create_ready_made_recipe");
});

test("a Ready-made saved with text that isn't a number in Hands-on time is refused as out of range, never saved as empty", async () => {
  const user = userEvent.setup();
  const { client, calls } = fakeClient([]);
  await openRecipes(client);

  await user.click(await screen.findByRole("button", { name: "Add a Ready-made dish" }));
  await user.type(screen.getByRole("textbox", { name: "Title" }), "Costco lasagna");
  await user.type(screen.getByRole("textbox", { name: "Product" }), "Kirkland lasagna");
  await user.click(screen.getByRole("checkbox", { name: "Contains none of these" }));
  const time = screen.getByRole("spinbutton", { name: "Hands-on time (minutes)" });
  holdNotANumber(time);
  await user.click(screen.getByRole("button", { name: "Add dish" }));

  expect(time.getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(time);
  expect(calls.map((call) => call.name)).not.toContain("create_ready_made_recipe");
});

test("a Ready-made saved with no Allergens ticked says so under the Allergen picker, with the focus moved to it", async () => {
  const user = userEvent.setup();
  const { client, calls } = fakeClient([]);
  await openRecipes(client);

  await user.click(await screen.findByRole("button", { name: "Add a Ready-made dish" }));
  await user.type(screen.getByRole("textbox", { name: "Title" }), "Costco lasagna");
  await user.type(screen.getByRole("textbox", { name: "Product" }), "Kirkland lasagna");
  await user.click(screen.getByRole("button", { name: "Add dish" }));

  const refusal = "Tick the Allergens it contains, or “Contains none of these”.";
  const picker = screen.getByRole("group", { name: "Allergens", description: refusal });
  expect(document.activeElement).toBe(picker);
  // Directly under the picker, not over Add dish.
  expect(picker.nextElementSibling).toBe(screen.getByText(refusal));
  expect(screen.getByRole("button", { name: "Add dish" }).parentElement?.contains(screen.getByText(refusal))).toBe(
    false,
  );
  expect(calls.map((call) => call.name)).not.toContain("create_ready_made_recipe");

  // Once one is ticked, the refusal goes.
  await user.click(screen.getByRole("checkbox", { name: "Contains none of these" }));
  expect(screen.queryByText(refusal)).toBeNull();
});

test("the Recipe form and the Ready-made form each save with their one primary, and Cancel is secondary", async () => {
  const user = userEvent.setup();
  const { client } = fakeClient([toast]);
  await openRecipes(client);

  await user.click(await screen.findByRole("button", { name: "New Recipe" }));
  expect(primaries()).toEqual(["Save Recipe"]);
  expect(screen.getByRole("button", { name: "Cancel" }).className).toBe("button-secondary");
  await user.click(screen.getByRole("button", { name: "Cancel" }));

  await user.click(await screen.findByRole("button", { name: "Add a Ready-made dish" }));
  expect(primaries()).toEqual(["Add dish"]);
  expect(screen.getByRole("button", { name: "Cancel" }).className).toBe("button-secondary");
  await user.click(screen.getByRole("button", { name: "Cancel" }));

  await user.click(await screen.findByRole("button", { name: "Toast" }));
  await user.click(await screen.findByRole("button", { name: "Edit Recipe" }));
  expect(primaries()).toEqual(["Save Recipe"]);
  expect(screen.getByRole("button", { name: "Cancel" }).className).toBe("button-secondary");
});

test("each Recipe form holds its save and Cancel together in the foot held at the bottom edge", async () => {
  const user = userEvent.setup();
  const { client } = fakeClient([toast]);
  await openRecipes(client);
  // Side by side in one foot, after every field; that the foot is held is `styles.test.ts`'s to say.
  const foot = (save: string) => {
    const held = screen.getByRole("button", { name: save }).parentElement as HTMLElement;
    expect(screen.getByRole("button", { name: "Cancel" }).parentElement).toBe(held);
    const fields = within(held.closest("form") as HTMLElement).queryAllByRole("textbox");
    expect(fields.filter((field) => held.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING)).toEqual(
      [],
    );
  };

  await user.click(await screen.findByRole("button", { name: "New Recipe" }));
  foot("Save Recipe");
  await user.click(screen.getByRole("button", { name: "Cancel" }));

  await user.click(await screen.findByRole("button", { name: "Add a Ready-made dish" }));
  foot("Add dish");
  await user.click(screen.getByRole("button", { name: "Cancel" }));

  await user.click(await screen.findByRole("button", { name: "Toast" }));
  await user.click(await screen.findByRole("button", { name: "Edit Recipe" }));
  foot("Save Recipe");
});

test("a Recipe form half filled when the connection drops keeps what was typed, its Save disabled until it comes back", async () => {
  const user = userEvent.setup();
  const fake = fakeClient([]);
  await openRecipes(fake.client);
  await user.click(await screen.findByRole("button", { name: "New Recipe" }));
  await user.type(screen.getByRole("textbox", { name: "Title" }), "Dal");
  await user.type(screen.getByRole("textbox", { name: "Ingredients" }), "1 cup red lentils");
  fake.goOffline();

  const save = screen.getByRole("button", { name: "Save Recipe" }) as HTMLButtonElement;
  await waitFor(() => expect(save.disabled).toBe(true));
  expect(description(save)).toBe("Needs a connection.");
  expect(screen.getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", false);

  fake.goOnline();
  await waitFor(() => expect(save.disabled).toBe(false));
  expect(save.getAttribute("aria-describedby")).toBeNull();
  expect(screen.getByRole("textbox", { name: "Title" })).toHaveProperty("value", "Dal");
  expect(screen.getByRole("textbox", { name: "Ingredients" })).toHaveProperty("value", "1 cup red lentils");
  await user.click(save);

  expect(fake.calls.find((call) => call.name === "create_recipe")?.input).toMatchObject({
    title: "Dal",
    ingredients: ["1 cup red lentils"],
  });
});

test("offline, the Ready-made form's Add dish is disabled, saying why, and keeps what was typed", async () => {
  const user = userEvent.setup();
  const fake = fakeClient([]);
  await openRecipes(fake.client);
  await user.click(await screen.findByRole("button", { name: "Add a Ready-made dish" }));
  await user.type(screen.getByRole("textbox", { name: "Title" }), "Costco lasagna");
  fake.goOffline();

  const add = screen.getByRole("button", { name: "Add dish" }) as HTMLButtonElement;
  await waitFor(() => expect(add.disabled).toBe(true));
  expect(description(add)).toBe("Needs a connection.");

  fake.goOnline();
  await waitFor(() => expect(add.disabled).toBe(false));
  expect(screen.getByRole("textbox", { name: "Title" })).toHaveProperty("value", "Costco lasagna");
});

test("offline, a Recipe's edit view disables Save Recipe, Delete Recipe and Remove photo, each saying why", async () => {
  const user = userEvent.setup();
  const fake = fakeClient([{ ...toast, photoKey: "p1" }]);
  await openRecipes(fake.client);
  await user.click(await screen.findByRole("button", { name: "Toast" }));
  await user.click(await screen.findByRole("button", { name: "Edit Recipe" }));
  await user.type(screen.getByRole("textbox", { name: "Title" }), " soldiers");
  fake.goOffline();

  const controls = ["Save Recipe", "Delete Recipe", "Remove photo"].map(
    (name) => screen.getByRole("button", { name }) as HTMLButtonElement,
  );
  await waitFor(() => expect(controls.map((control) => control.disabled)).toEqual([true, true, true]));
  expect(controls.map(description)).toEqual(["Needs a connection.", "Needs a connection.", "Needs a connection."]);

  fake.goOnline();
  await waitFor(() => expect(controls.map((control) => control.disabled)).toEqual([false, false, false]));
  expect(screen.getByRole("textbox", { name: "Title" })).toHaveProperty("value", "Toast soldiers");
});

test("each Recipe form starts with All Recipes, which leaves it without saving, as Cancel does", async () => {
  const user = userEvent.setup();
  const { client, calls } = fakeClient([toast]);
  await openRecipes(client);

  await user.click(await screen.findByRole("button", { name: "New Recipe" }));
  await user.type(screen.getByRole("textbox", { name: "Title" }), "Dal");
  await user.click(screen.getByRole("button", { name: "All Recipes" }));
  await screen.findByRole("searchbox", { name: "Search Recipes" });

  await user.click(screen.getByRole("button", { name: "Add a Ready-made dish" }));
  await user.type(screen.getByRole("textbox", { name: "Title" }), "Costco lasagna");
  await user.click(screen.getByRole("button", { name: "All Recipes" }));
  await screen.findByRole("searchbox", { name: "Search Recipes" });

  // From the edit view, it goes back to the Recipe's page, as Cancel does.
  await user.click(await screen.findByRole("button", { name: "Toast" }));
  await user.click(await screen.findByRole("button", { name: "Edit Recipe" }));
  await user.type(screen.getByRole("textbox", { name: "Title" }), " soldiers");
  await user.click(screen.getByRole("button", { name: "All Recipes" }));
  expect(await screen.findByRole("button", { name: "Edit Recipe" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Toast" })).toBeTruthy();

  expect(calls.map((call) => call.name)).not.toContain("create_recipe");
  expect(calls.map((call) => call.name)).not.toContain("create_ready_made_recipe");
  expect(calls.map((call) => call.name)).not.toContain("update_recipe");
});

test("a Recipe's edit view says so over its title, which its page doesn't, and opens with the focus on its heading", async () => {
  const user = userEvent.setup();
  await openRecipes(fakeClient([toast]).client);
  await user.click(await screen.findByRole("button", { name: "Toast" }));
  // The line over the title, by its text.
  const overline = (title: HTMLElement) => title.previousElementSibling?.textContent;
  expect(overline(await screen.findByRole("heading", { level: 1, name: "Toast" }))).toBe("Recipe");

  await user.click(screen.getByRole("button", { name: "Edit Recipe" }));
  const title = screen.getByRole("heading", { level: 1, name: "Toast" });
  expect(overline(title)).toBe("Edit Recipe");
  // Edit Recipe went with the page: the focus starts again at the edit view's heading.
  expect(document.activeElement).toBe(title);
});

test("a Ready-made product naming a weighed Item is a caution, in amber, not warn", async () => {
  const user = userEvent.setup();
  await openRecipes(fakeClient([]).client);

  await user.click(await screen.findByRole("button", { name: "Add a Ready-made dish" }));
  await user.type(screen.getByRole("textbox", { name: "Product" }), "chicken breasts");

  const banner = (await screen.findByText(/names an Item that is weighed or measured/)).closest(
    ".banner",
  ) as HTMLElement;
  expect(banner.classList.contains("banner-amber")).toBe(true);
});

test("what Mise says about a Ready-made's product comes directly under the Product's hint, before Serves", async () => {
  const user = userEvent.setup();
  await openRecipes(fakeClient([]).client);

  await user.click(await screen.findByRole("button", { name: "Add a Ready-made dish" }));
  const product = screen.getByRole("textbox", { name: "Product" });
  const hint = screen.getByText(/^As it is sold, such as/);
  expect(product.compareDocumentPosition(hint)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

  // A weighed Item, then a known whole-count one.
  for (const [typed, notice] of [
    ["chicken breasts", /names an Item that is weighed or measured/],
    ["evaporated milk", /^This is your Item evaporated milk/],
  ] as const) {
    await user.clear(product);
    await user.type(product, typed);
    const banner = (await screen.findByText(notice)).closest(".banner");
    expect(hint.nextElementSibling).toBe(banner);
  }
});

test("a Ready-made product that is already an Item names its Allergens, in a sentence the Item doesn't open", async () => {
  const user = userEvent.setup();
  const bagels: Item = {
    id: "household:1",
    name: "bagels",
    aliases: [],
    section: "bakery",
    allergens: ["wheat"],
    unitFamily: "count",
  };
  await openRecipes(fakeClient([], { items: [...ITEMS, bagels] }).client);

  await user.click(await screen.findByRole("button", { name: "Add a Ready-made dish" }));
  await user.type(screen.getByRole("textbox", { name: "Product" }), "bagels");

  // The Household's own Item: its Allergens are the ones it was given, so nothing asks to check them.
  const sentence = await screen.findByText("This is your Item bagels, so the dish contains its Allergens: Wheat.");
  const banner = sentence.closest(".banner") as HTMLElement;
  expect(within(banner).queryByText("AI-drafted")).toBeNull();
  expect(banner.textContent).not.toContain("Check the label.");
});

test("a Ready-made product naming an Item Mise ships says its Allergens are AI-drafted and to check the label", async () => {
  const user = userEvent.setup();
  await openRecipes(fakeClient([]).client);

  await user.click(await screen.findByRole("button", { name: "Add a Ready-made dish" }));
  await user.type(screen.getByRole("textbox", { name: "Product" }), "evaporated milk");

  const sentence = await screen.findByText(
    "This is your Item evaporated milk, so the dish contains its Allergens: Milk. Check the label.",
  );
  const banner = sentence.closest(".banner") as HTMLElement;
  expect(within(banner).getByText("AI-drafted").classList.contains("chip-plum")).toBe(true);
});

test("an imported Recipe shows its notes and where it came from", async () => {
  const imported: Recipe = {
    ...toast,
    notes: "A pot of comfort.\n\nDouble the garlic.",
    source: {
      kind: "paprika",
      externalId: "6F1B2A44",
      url: "https://recipes.example.com/toast",
      author: "The Example Kitchen",
      importedAt: "2026-10-21T12:00:00.000Z",
    },
  };
  const { client } = fakeClient([imported]);
  await openRecipes(client);

  await userEvent.click(await screen.findByRole("button", { name: "Toast" }));

  expect((await screen.findByText(/A pot of comfort/)).textContent).toBe("A pot of comfort.\n\nDouble the garlic.");
  expect(screen.getByText("Imported from Paprika; source: The Example Kitchen.")).toBeTruthy();
});

test("a Recipe read from pasted text says so, and never that it came from Paprika", async () => {
  const pasted: Recipe = {
    ...toast,
    notes: "Toast, serves 2",
    source: { kind: "text", importedAt: "2026-10-24T12:00:00.000Z" },
  };
  const { client } = fakeClient([pasted]);
  await openRecipes(client);

  await userEvent.click(await screen.findByRole("button", { name: "Toast" }));

  expect(await screen.findByText("Read by AI from pasted text, kept in the notes.")).toBeTruthy();
  expect(screen.queryByText(/Paprika/)).toBeNull();
});

test("a Recipe imported from a link names its page", async () => {
  const linked: Recipe = {
    ...toast,
    source: {
      kind: "url",
      url: "https://kitchen.example.com/toast/",
      author: null,
      importedAt: "2026-10-24T12:00:00.000Z",
    },
  };
  const { client } = fakeClient([linked]);
  await openRecipes(client);

  await userEvent.click(await screen.findByRole("button", { name: "Toast" }));

  expect(await screen.findByText("Imported from https://kitchen.example.com/toast/.")).toBeTruthy();
});

test("a Recipe read from a TikTok names the video and its author", async () => {
  const video = "https://www.tiktok.com/@cook.example/video/7301234567890123456";
  const fromTikTok: Recipe = {
    ...toast,
    source: { kind: "tiktok", url: video, author: "Sam Example", importedAt: "2026-10-24T12:00:00.000Z" },
  };
  const { client } = fakeClient([fromTikTok]);
  await openRecipes(client);

  await userEvent.click(await screen.findByRole("button", { name: "Toast" }));

  expect(await screen.findByText(`Read by AI from a TikTok by Sam Example: ${video}.`)).toBeTruthy();
});

test("a Recipe read from screenshots says so", async () => {
  const fromScreenshots: Recipe = { ...toast, source: { kind: "screenshot", importedAt: "2026-10-24T12:00:00.000Z" } };
  const { client } = fakeClient([fromScreenshots]);
  await openRecipes(client);

  await userEvent.click(await screen.findByRole("button", { name: "Toast" }));

  expect(await screen.findByText("Read by AI from screenshots.")).toBeTruthy();
});

test("editing a Recipe starts from what it has and saves the changes", async () => {
  const user = userEvent.setup();
  const { client, calls } = fakeClient([toast]);
  await openRecipes(client);

  await user.click(await screen.findByRole("button", { name: "Toast" }));
  await user.click(await screen.findByRole("button", { name: "Edit Recipe" }));
  const title = screen.getByRole("textbox", { name: "Title" });
  await user.clear(title);
  await user.type(title, "Buttered toast");
  // An unknown effort stays unknown.
  await user.clear(screen.getByRole("spinbutton", { name: "Time (minutes)" }));
  await user.click(screen.getByRole("button", { name: "Save Recipe" }));

  expect(calls.find((call) => call.name === "update_recipe")?.input).toMatchObject({
    id: 1,
    title: "Buttered toast",
    ingredients: ["2 slices bread", "1 tbsp butter, softened"],
    steps: ["Toast the bread.", "Butter it."],
    tags: ["breakfast"],
    effortMinutes: null,
    recurring: "weekly",
  });
});

test("editing a Recipe shows the Item each line maps to, and marks the Unresolved ones", async () => {
  const user = userEvent.setup();
  const { client } = fakeClient([toast]);
  await openRecipes(client);

  await user.click(await screen.findByRole("button", { name: "Toast" }));
  await user.click(await screen.findByRole("button", { name: "Edit Recipe" }));

  const list = screen.getByRole("list", { name: "Each line's Item" });
  const line = (raw: string) => within(list).getByText(raw).closest("li") as HTMLElement;
  expect(within(line("2 slices bread")).getByText("Unresolved").classList.contains("chip-amber")).toBe(true);
  expect(await within(line("1 tbsp butter, softened")).findByText("Item: butter")).toBeTruthy();
});

test("deleting a Recipe is a danger action in its edit view, asked in Mise's own sheet, and Cancel keeps it", async () => {
  const user = userEvent.setup();
  const { client, calls } = fakeClient([toast]);
  await openRecipes(client);
  await user.click(await screen.findByRole("button", { name: "Toast" }));
  await screen.findByRole("heading", { name: "Toast" });
  expect(screen.queryByRole("button", { name: "Delete Recipe" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Edit Recipe" }));

  const remove = screen.getByRole("button", { name: "Delete Recipe" });
  expect(remove.classList.contains("button-danger")).toBe(true);
  await user.click(remove);
  const sheet = screen.getByRole("dialog", { name: "Delete Toast?" });
  expect(
    within(sheet).getByText(
      "Toast goes for good, and every Slot it's planned in, cooked ones too, is unplanned and loses its Ratings.",
    ),
  ).toBeTruthy();
  await user.click(within(sheet).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(calls.map((call) => call.name)).not.toContain("delete_recipe");
  expect(screen.getByRole("heading", { name: "Toast" })).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Delete Recipe" }));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete Recipe" }));

  expect(calls).toContainEqual({ name: "delete_recipe", input: { id: 1, confirm: true } });
  await screen.findByRole("searchbox", { name: "Search Recipes" });
  await waitForGone(() => screen.queryByRole("button", { name: "Toast" }));
});

test("Delete Recipe is never in the held foot: it is set apart as the edit view's last control", async () => {
  const user = userEvent.setup();
  const { client } = fakeClient([toast]);
  await openRecipes(client);
  await user.click(await screen.findByRole("button", { name: "Toast" }));
  await user.click(await screen.findByRole("button", { name: "Edit Recipe" }));

  const remove = screen.getByRole("button", { name: "Delete Recipe" });
  const save = screen.getByRole("button", { name: "Save Recipe" });
  // Neither beside Save and Cancel nor in the form at all, but after it; that it is its own section, apart
  // from the form's gaps, is `styles.test.ts`'s to say.
  expect(save.parentElement?.contains(remove)).toBe(false);
  expect((save.closest("form") as HTMLFormElement).contains(remove)).toBe(false);
  expect(save.compareDocumentPosition(remove)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  const main = screen.getByRole("main");
  const after = ["button", "link", "textbox", "combobox", "checkbox", "spinbutton"]
    .flatMap((role) => within(main).queryAllByRole(role))
    .filter((control) => remove.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING);
  expect(after).toEqual([]);
});

test("a Recipe shows its Course, which the form corrects or leaves unknown", async () => {
  const user = userEvent.setup();
  const { client, calls } = fakeClient([{ ...toast, course: "dessert" }, rice]);
  await openRecipes(client);

  await user.click(await screen.findByRole("button", { name: "Toast" }));
  expect(screen.getByText(/Dessert/).textContent).toContain("Dessert");
  await user.click(await screen.findByRole("button", { name: "Edit Recipe" }));
  expect((screen.getByRole("combobox", { name: "Course" }) as HTMLSelectElement).value).toBe("dessert");
  await user.selectOptions(screen.getByRole("combobox", { name: "Course" }), "Breakfast");
  await user.click(screen.getByRole("button", { name: "Save Recipe" }));

  expect(calls.find((call) => call.name === "update_recipe")?.input).toMatchObject({ id: 1, course: "breakfast" });
});

test("a Recipe of unknown Course says so on the form, and is saved without one", async () => {
  const user = userEvent.setup();
  const { client, calls } = fakeClient([rice]);
  await openRecipes(client);

  await user.click(await screen.findByRole("button", { name: "Rice" }));
  await user.click(await screen.findByRole("button", { name: "Edit Recipe" }));
  const course = screen.getByRole("combobox", { name: "Course" }) as HTMLSelectElement;
  expect(course.selectedOptions[0]?.textContent).toBe("Unknown");
  await user.click(screen.getByRole("button", { name: "Save Recipe" }));

  expect(calls.find((call) => call.name === "update_recipe")?.input).toMatchObject({ id: 2, course: null });
});

/** The App opens on the Week; these tests start from the Recipes. */
async function openRecipes(client: MiseClient) {
  render(() => <App client={client} />);
  await userEvent.click(await screen.findByRole("button", { name: "Recipes" }));
}

async function waitForGone(query: () => HTMLElement | null) {
  for (let i = 0; i < 50 && query(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(query()).toBeNull();
}

test("the last Recipe viewed stays readable offline", async () => {
  const user = userEvent.setup();
  await openRecipes(fakeClient([toast, rice]).client);
  await user.click(await screen.findByRole("button", { name: "Toast" }));
  await screen.findByText("Butter it.");
  cleanup();

  await openRecipes(fakeClient([toast, rice], { online: false }).client);
  // Nothing loads offline, so nothing says it is loading: the gap says why instead.
  expect(screen.queryByText("Loading the Recipes…")).toBeNull();
  expect(
    screen.getByText("The Recipes aren't kept on this device. They load when the connection comes back."),
  ).toBeTruthy();
  await user.click(await screen.findByRole("button", { name: "Last viewed: Toast" }));
  expect(await screen.findByRole("heading", { name: "Toast" })).toBeTruthy();
  expect(screen.getByText("Butter it.")).toBeTruthy();
});

test("a link to a Recipe, as the calendar feed gives, opens it", async () => {
  window.history.replaceState(null, "", `/?recipe=${toast.id}`);
  onTestFinished(() => window.history.replaceState(null, "", "/"));
  render(() => <App client={fakeClient([toast, rice]).client} />);

  expect(await screen.findByRole("heading", { name: "Toast" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Recipes" }).getAttribute("aria-current")).toBe("page");
});

test("a Recipe read from a Google Doc links to the Doc", async () => {
  const doc = "https://docs.google.com/document/d/1SoupDocId/edit";
  const fromDrive: Recipe = { ...toast, source: { kind: "gdrive", url: doc, importedAt: "2026-10-24T12:00:00.000Z" } };
  const { client } = fakeClient([fromDrive]);
  await openRecipes(client);

  await userEvent.click(await screen.findByRole("button", { name: "Toast" }));

  expect(await screen.findByText(`Read by AI from a Google Doc in the Drive folder: ${doc}.`)).toBeTruthy();
});

test("while the Recipes load, still rows hold their place with nothing to tap, and the Recipes land in them", async () => {
  const { client, release } = fakeClient([toast, rice], { held: ["search_recipes"] });
  await openRecipes(client);

  expect(await screen.findByText("Loading the Recipes…")).toBeTruthy();
  // Only what the list never waits for: the search and the two ways to add one.
  const main = screen.getByRole("main");
  expect(
    within(main)
      .getAllByRole("button")
      .map((button) => button.textContent),
  ).toEqual(["New Recipe", "Add a Ready-made dish"]);
  expect(screen.queryByText("No Recipes yet. Import them, or add one.")).toBeNull();

  release();
  expect(await screen.findByRole("button", { name: "Toast" })).toBeTruthy();
  expect(screen.queryByText("Loading the Recipes…")).toBeNull();
});

test("a Recipe's page holds its photo and title's place while it loads, and says so", async () => {
  const user = userEvent.setup();
  const { client, release } = fakeClient([toast, rice], { held: ["get_recipe"] });
  await openRecipes(client);
  await user.click(await screen.findByRole("button", { name: "Rice" }));

  expect(await screen.findByText("Loading the Recipe…")).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Rice" })).toBeNull();

  release();
  expect(await screen.findByRole("heading", { name: "Rice" })).toBeTruthy();
  expect(screen.queryByText("Loading the Recipe…")).toBeNull();
});

test("a Recipe the Household no longer has says so, with no placeholder left loading under it", async () => {
  window.history.replaceState(null, "", "/?recipe=99");
  onTestFinished(() => window.history.replaceState(null, "", "/"));
  render(() => <App client={fakeClient([toast]).client} />);

  expect(await screen.findByText("That Recipe no longer exists.")).toBeTruthy();
  expect(screen.queryByText("Loading the Recipe…")).toBeNull();
});

/**
 * Makes a number field hold text that isn't a number, such as "1,5", as Firefox lets a person type: its
 * value then reads "", as an empty one's does, and only its validity tells. jsdom can't type it.
 */
function holdNotANumber(field: HTMLElement) {
  Object.defineProperty(field, "validity", { configurable: true, value: { badInput: true, valid: false } });
  (field as HTMLInputElement).value = "";
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/** The text of what describes `field`, its hints and reasons, in order. */
function description(field: HTMLElement): string {
  return (field.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");
}

test("each hint under a Recipe form's field is read with the field", async () => {
  const user = userEvent.setup();
  const { client } = fakeClient([toast]);
  await openRecipes(client);
  await user.click(await screen.findByRole("button", { name: "New Recipe" }));

  expect(description(screen.getByRole("textbox", { name: "Ingredients" }))).toBe(
    "One per line, such as “2 cloves garlic, minced”.",
  );
  expect(description(screen.getByRole("textbox", { name: "Steps" }))).toBe("One per line.");
  expect(description(screen.getByRole("textbox", { name: "Tags" }))).toBe("Separated by commas.");
  expect(description(screen.getByRole("spinbutton", { name: "Time (minutes)" }))).toBe(
    "From starting to eating. Leave empty if unknown.",
  );
  expect(description(screen.getByRole("combobox", { name: "Course" }))).toBe(
    "Only a main dish, or a Recipe whose Course is unknown, is proposed for dinner.",
  );
});

test("each hint under the Ready-made form's field is read with the field", async () => {
  const user = userEvent.setup();
  const { client } = fakeClient([toast]);
  await openRecipes(client);
  await user.click(await screen.findByRole("button", { name: "Add a Ready-made dish" }));

  expect(description(screen.getByRole("textbox", { name: "How to heat it" }))).toBe(
    "One step per line. Leave empty if it is eaten as it is.",
  );
  expect(description(screen.getByRole("spinbutton", { name: "Hands-on time (minutes)" }))).toBe(
    "The minutes someone spends on it, not the oven's. Leave empty if unknown.",
  );
});

test("offline, a Recipe this device kept no copy of says why it is missing, with no placeholder waiting for it", async () => {
  // A visit online keeps the Household on this device, and Toast as the last Recipe viewed.
  await openRecipes(fakeClient([toast, rice]).client);
  await userEvent.click(await screen.findByRole("button", { name: "Toast" }));
  await screen.findByText("Butter it.");
  cleanup();

  window.history.replaceState(null, "", `/?recipe=${rice.id}`);
  onTestFinished(() => window.history.replaceState(null, "", "/"));
  render(() => <App client={fakeClient([toast, rice], { online: false }).client} />);

  expect(await screen.findByRole("button", { name: "All Recipes" })).toBeTruthy();
  expect(screen.queryByText("Loading the Recipe…")).toBeNull();
  expect(
    screen.getByText(
      "This Recipe wasn't kept on this device before going offline. It loads when the connection comes back.",
    ),
  ).toBeTruthy();
});

test("a Recipe with no chips and no tags goes from its title straight to its Allergens, with no empty row between", async () => {
  const plain: Recipe = {
    ...rice,
    tags: [],
    readyMade: false,
    recurring: null,
    yieldsLeftovers: false,
    prepAhead: null,
    allergens: { kind: "known", allergens: [] },
  };
  await openRecipes(fakeClient([plain]).client);
  await userEvent.click(await screen.findByRole("button", { name: "Rice" }));

  const title = await screen.findByRole("heading", { name: "Rice", level: 1 });
  const heading = title.parentElement;
  expect(heading?.nextElementSibling?.textContent).toBe("No Allergens.");
});

test("a Recipe's Allergens come straight after its title's meta line, before its chips", async () => {
  const user = userEvent.setup();
  const tagged: Recipe = { ...rice, tags: ["weeknight"], recurring: "weekly" };
  await openRecipes(fakeClient([toast, tagged]).client);
  const follows = (later: Node, earlier: Node) =>
    Boolean(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING);

  await user.click(await screen.findByRole("button", { name: "Toast" }));
  await screen.findByRole("heading", { name: "Toast" });
  const unknown = screen.getByText("Allergens unknown: 1 Ingredient is Unresolved. Contains at least: Milk.");
  expect(follows(unknown, screen.getByText("Serves 2 · 5 minutes"))).toBe(true);
  expect(follows(screen.getByText("Breakfast"), unknown)).toBe(true);
  expect(follows(screen.getByText("Every week"), unknown)).toBe(true);

  await user.click(screen.getByRole("button", { name: "All Recipes" }));
  await user.click(await screen.findByRole("button", { name: "Rice" }));
  await screen.findByRole("heading", { name: "Rice" });
  const known = screen.getByText("No Allergens.");
  expect(follows(known, screen.getByText("Serves 2 · 5 minutes"))).toBe(true);
  expect(follows(screen.getByText("Weeknight"), known)).toBe(true);
  expect(follows(screen.getByText("Every week"), known)).toBe(true);
});

test("a Recipe with no photo starts at its overline, with no empty photo block over it", async () => {
  const user = userEvent.setup();
  const photographed: Recipe = { ...rice, id: 3, title: "Toast", photoKey: "p1" };
  await openRecipes(fakeClient([rice, photographed]).client);

  await user.click(await screen.findByRole("button", { name: "Rice" }));
  const page = await screen.findByRole("article", { name: "Rice" });
  expect(page.firstElementChild?.contains(within(page).getByText("Recipe"))).toBe(true);
  expect(within(page).queryByRole("img")).toBeNull();

  await user.click(screen.getByRole("button", { name: "All Recipes" }));
  await user.click(await screen.findByRole("button", { name: "Toast" }));
  const withPhoto = await screen.findByRole("article", { name: "Toast" });
  expect(withPhoto.firstElementChild?.contains(within(withPhoto).getByRole("img", { name: "Photo of Toast" }))).toBe(
    true,
  );
});

test("a Recipe's photo picker sits in one row with Edit Recipe, and its page has no Remove photo", async () => {
  const photographed: Recipe = { ...rice, photoKey: "p1" };
  await openRecipes(fakeClient([photographed]).client);
  await userEvent.click(await screen.findByRole("button", { name: "Rice" }));

  const row = (await screen.findByRole("button", { name: "Edit Recipe" })).parentElement;
  expect(row?.contains(screen.getByLabelText("Add or replace photo"))).toBe(true);
  expect(screen.queryByRole("button", { name: "Remove photo" })).toBeNull();
});

test("offline, a Recipe's Edit Recipe and Add or replace photo are disabled, with one line under their row saying why", async () => {
  const fake = fakeClient([{ ...rice, photoKey: "p1" }]);
  await openRecipes(fake.client);
  await userEvent.click(await screen.findByRole("button", { name: "Rice" }));
  const edit = (await screen.findByRole("button", { name: "Edit Recipe" })) as HTMLButtonElement;
  const photo = screen.getByLabelText("Add or replace photo") as HTMLInputElement;
  fake.goOffline();

  await waitFor(() => expect([edit.disabled, photo.disabled]).toEqual([true, true]));
  expect([edit, photo].map(description)).toEqual(["Needs a connection.", "Needs a connection."]);
  // One line for the row, under it, and Plan it's own.
  expect(edit.getAttribute("aria-describedby")).toBe(photo.getAttribute("aria-describedby"));
  const reason = document.getElementById(String(edit.getAttribute("aria-describedby"))) as HTMLElement;
  expect(photo.compareDocumentPosition(reason)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(screen.getAllByText("Needs a connection.")).toHaveLength(2);

  fake.goOnline();
  await waitFor(() => expect([edit.disabled, photo.disabled]).toEqual([false, false]));
});

test("Remove photo is in the edit view, by the photo, and removes it only from Mise's confirm sheet", async () => {
  const user = userEvent.setup();
  const { client, calls } = fakeClient([{ ...toast, photoKey: "p1" }]);
  await openRecipes(client);
  await user.click(await screen.findByRole("button", { name: "Toast" }));
  await user.click(await screen.findByRole("button", { name: "Edit Recipe" }));

  const remove = screen.getByRole("button", { name: "Remove photo" });
  const photo = screen.getByRole("img", { name: "Photo of Toast" });
  expect(remove.closest("section")?.contains(photo)).toBe(true);
  await user.click(remove);
  const sheet = screen.getByRole("dialog", { name: "Remove the photo?" });
  expect(within(sheet).getByRole("button", { name: "Remove photo" }).classList.contains("button-danger")).toBe(true);
  await user.click(within(sheet).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(calls.map((call) => call.name)).not.toContain("removePhoto");

  await user.click(screen.getByRole("button", { name: "Remove photo" }));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove photo" }));

  expect(calls).toContainEqual({ name: "removePhoto", input: { recipeId: 1 } });
  const status = await screen.findByText("Photo removed.");
  expect(status.getAttribute("role")).toBe("status");
  expect(screen.queryByRole("img", { name: "Photo of Toast" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Remove photo" })).toBeNull();
  // The button it was on is gone: the focus goes to what became of it, not to the page.
  expect(document.activeElement).toBe(status);
});

test("a photo removed after the focus has moved on leaves the focus where it was moved", async () => {
  const user = userEvent.setup();
  let remove = (_removed: boolean) => {};
  const { client } = fakeClient([{ ...toast, photoKey: "p1" }], {
    photoRemoved: () => new Promise<boolean>((resolve) => (remove = resolve)),
  });
  await openRecipes(client);
  await user.click(await screen.findByRole("button", { name: "Toast" }));
  await user.click(await screen.findByRole("button", { name: "Edit Recipe" }));

  await user.click(screen.getByRole("button", { name: "Remove photo" }));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove photo" }));
  const title = screen.getByRole("textbox", { name: "Title" });
  await user.click(title);
  remove(true);

  expect(await screen.findByText("Photo removed.")).toBeTruthy();
  expect(document.activeElement).toBe(title);
});

test("a photo that could not be removed says so by its button, and stays", async () => {
  const user = userEvent.setup();
  const { client } = fakeClient([{ ...toast, photoKey: "p1" }], { photoRemoved: async () => false });
  await openRecipes(client);
  await user.click(await screen.findByRole("button", { name: "Toast" }));
  await user.click(await screen.findByRole("button", { name: "Edit Recipe" }));

  await user.click(screen.getByRole("button", { name: "Remove photo" }));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove photo" }));

  const section = screen.getByRole("button", { name: "Remove photo" }).closest("section") as HTMLElement;
  await waitFor(() => expect(within(section).getByRole("status").textContent).toBe("The photo could not be removed."));
  expect(screen.queryByText("The photo could not be saved.")).toBeNull();
  expect(within(section).getByRole("img", { name: "Photo of Toast" })).toBeTruthy();
  // The sheet gave the focus back to Remove photo, which is still there to try again.
  expect(document.activeElement).toBe(within(section).getByRole("button", { name: "Remove photo" }));
});

test("a Recipe's page leaves out a section with nothing in it, so no head stands over nothing", async () => {
  const user = userEvent.setup();
  const linkOnly: Recipe = { ...rice, id: 4, title: "Grandma's dumplings", ingredients: [], steps: [], draft: true };
  const heated: Recipe = { ...rice, id: 5, title: "Deli lasagna", steps: [] };
  const { client } = fakeClient([linkOnly, heated]);
  await openRecipes(client);

  await user.click(await screen.findByRole("button", { name: "Grandma's dumplings" }));
  await screen.findByRole("heading", { name: "Grandma's dumplings" });
  expect(screen.queryByRole("heading", { name: "Ingredients" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Steps" })).toBeNull();

  await user.click(screen.getByRole("button", { name: "All Recipes" }));
  await user.click(await screen.findByRole("button", { name: "Deli lasagna" }));
  await screen.findByRole("heading", { name: "Deli lasagna" });
  expect(screen.getByRole("heading", { name: "Ingredients" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Steps" })).toBeNull();
});
