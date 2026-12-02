import {
  addDays,
  currentWeek,
  DEFAULT_EFFORT_BUDGETS,
  type GroceryLine,
  type GroceryList,
  type Household,
  MEALS,
  STORE_SECTIONS,
  type ToolResult,
} from "@mise/domain";
import { cleanup, render, screen, waitFor, within } from "@solidjs/testing-library";
import userEvent from "@testing-library/user-event";
import { expect, onTestFinished, test } from "vitest";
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

const garlic: GroceryLine = {
  id: 1,
  origin: "recipe",
  item: "garlic",
  name: "garlic",
  amounts: [{ amount: { min: 3, max: 3 }, unit: "clove" }],
  unmeasured: false,
  recipes: [
    { id: 1, title: "Dal" },
    { id: 2, title: "Tacos" },
  ],
  have: false,
  haveAt: null,
};

/** A line added by hand. */
const lemons: GroceryLine = {
  ...garlic,
  id: 3,
  origin: "manual",
  item: "lemon",
  name: "2 lemons",
  amounts: [],
  recipes: [],
};

const list: GroceryList = {
  startDate: "2026-10-26",
  builtAt: "2026-10-24T10:00:00.000Z",
  planChanged: true,
  staplesChanged: false,
  sections: [
    {
      section: "produce",
      lines: [garlic, lemons],
    },
    {
      section: "spices",
      lines: [
        {
          ...garlic,
          id: 2,
          item: "salt",
          name: "salt",
          amounts: [{ amount: { min: 2, max: 3 }, unit: "ml" }],
          unmeasured: true,
          recipes: [{ id: 1, title: "Dal" }],
          have: true,
        },
      ],
    },
    { section: "other", lines: [{ ...garlic, id: 4, item: null, name: "8 corn tortillas", amounts: [] }] },
  ],
};

type Answer = (input: Record<string, unknown>) => ToolResult<unknown> | Promise<ToolResult<unknown>> | undefined;

/**
 * A client with `list` as this Week's Grocery List, unless `answers` say otherwise; it records every
 * call that reaches the household. `goOnline` and `goOffline` stand in for the connection; offline,
 * every call fails. `notify` announces a change, as the household does once a write succeeds. A tick, an
 * add and a remove are answered as the household answers them, from the lines of the lists answered so far.
 */
function fakeClient(answers: Record<string, Answer> = {}, { online = true } = {}) {
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  // Every line of the lists answered, by its id, as the household keeps them.
  const lines = new Map<number, GroceryLine>();
  // The id the household gives the next line added by hand: past every line the tests' lists hold.
  let nextId = 100;
  // What the household answers a call that `answers` leave alone.
  const householdAnswer = (name: string, input: Record<string, unknown>): ToolResult<unknown> => {
    switch (name) {
      case "get_household":
        return { ok: true, value: household };
      case "get_week":
        return { ok: false, error: { code: "not_found", message: "" } };
      case "list_items":
        return { ok: true, value: [] };
      case "get_grocery_list":
      case "build_grocery_list":
        return { ok: true, value: list };
      case "set_have_tick": {
        // The line ticked, as the household answers it.
        const line = lines.get(Number(input.line));
        if (!line) return { ok: false, error: { code: "not_found", message: "" } };
        const ticked = { ...line, have: Boolean(input.have) };
        lines.set(ticked.id, ticked);
        return { ok: true, value: ticked };
      }
      case "add_grocery_line": {
        // A new line added by hand, with an id of its own.
        const added: GroceryLine = { ...lemons, id: nextId++, item: null, name: String(input.text) };
        lines.set(added.id, added);
        return { ok: true, value: added };
      }
      case "remove_grocery_line": {
        // The line as it was, and only one added by hand: a built line would come back on the next Rebuild.
        const line = lines.get(Number(input.line));
        if (!line) return { ok: false, error: { code: "not_found", message: "" } };
        if (line.origin !== "manual") return { ok: false, error: { code: "built_line", message: "" } };
        lines.delete(line.id);
        return { ok: true, value: line };
      }
      case "set_store_section_order":
        return { ok: true, value: input.sections };
      default:
        throw new Error(`Unexpected tool ${name}`);
    }
  };
  const fake = createFakeClient(
    async (name: string, input: Record<string, unknown>) => {
      calls.push({ name, input });
      const result = (await answers[name]?.(input)) ?? householdAnswer(name, input);
      if ((name === "get_grocery_list" || name === "build_grocery_list") && result.ok) {
        const shown = result.value as GroceryList | null;
        for (const line of shown?.sections.flatMap((group) => group.lines) ?? []) lines.set(line.id, line);
      }
      return result;
    },
    { online },
  );
  return { client: fake.client, calls, goOnline: fake.goOnline, goOffline: fake.goOffline, notify: fake.notify };
}

async function openGroceryList(client: MiseClient) {
  const user = userEvent.setup();
  render(() => <App client={client} />);
  await user.click(await screen.findByRole("button", { name: "Groceries" }));
  return user;
}

test("a Week without a Grocery List offers to build one", async () => {
  const { client, calls } = fakeClient({ get_grocery_list: () => ({ ok: true, value: null }) });
  const user = await openGroceryList(client);

  expect(await screen.findByText("No Grocery List for this Week yet.")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Build the Grocery List" }));

  expect(calls.find((call) => call.name === "build_grocery_list")?.input).toHaveProperty("date");
});

/** The Grocery List's header, found by its title. */
function groceryHeader(): HTMLElement {
  const header = screen.getByRole("heading", { level: 1, name: /^Week of / }).closest<HTMLElement>("header");
  if (!header) throw new Error("The Grocery List's title is not in a header");
  return header;
}

test("the header holds the overline, the title and the This Week / Next Week switch, and nothing else", async () => {
  const { client } = fakeClient();
  await openGroceryList(client);
  await screen.findByRole("checkbox", { name: "3 clove garlic" });

  const header = groceryHeader();
  const title = within(header).getByRole("heading", { level: 1 });
  expect(
    within(header)
      .getAllByRole("button")
      .map((button) => button.textContent),
  ).toEqual(["This Week", "Next Week"]);
  // Nothing else: the progress bar counts the lines, Add a line is its "+", and Rebuild is the notice's.
  expect(header.textContent).toBe(`Mise · Groceries${title.textContent}This WeekNext Week`);
});

test("while the list loads, its header stands as it will, and still blocks hold the lines' place with nothing to tap", async () => {
  const waiting: ((result: ToolResult<unknown>) => void)[] = [];
  const { client } = fakeClient({ get_grocery_list: () => new Promise((resolve) => waiting.push(resolve)) });
  await openGroceryList(client);

  const page = await screen.findByRole("region", { name: /^Week of / });
  expect(within(page).getByText("Loading the Grocery List…")).toBeTruthy();
  const header = groceryHeader().textContent;
  // Only the switch: the list's controls come with it, Add a line with the progress bar it sits in.
  const controls = within(page)
    .queryAllByRole("button", { hidden: true })
    .map((button) => button.getAttribute("aria-label") ?? button.textContent);
  expect(controls).toEqual(["This Week", "Next Week"]);

  for (const answer of waiting) answer({ ok: true, value: list });
  await screen.findByRole("checkbox", { name: "3 clove garlic" });
  expect(within(page).queryByText("Loading the Grocery List…")).toBeNull();
  // The header waits for nothing, so the list lands under it as it stood.
  expect(groceryHeader().textContent).toBe(header);
  expect(within(page).getByRole("button", { name: "Add a line" })).toBeTruthy();
});

test("Next Week without a Grocery List says Next Week has none", async () => {
  const thisWeek = currentWeek(new Date(), household).startDate;
  const { client } = fakeClient({
    get_grocery_list: (input) => ({ ok: true, value: input.date === thisWeek ? list : null }),
  });
  const user = await openGroceryList(client);
  await screen.findByRole("checkbox", { name: "3 clove garlic" });

  await user.click(screen.getByRole("button", { name: "Next Week" }));

  expect(await screen.findByText("No Grocery List for Next Week yet.")).toBeTruthy();
  expect(screen.queryByText("No Grocery List for this Week yet.")).toBeNull();
});

/** A list built for a Week with no Recipe planned and no Staple due. */
const builtEmpty: GroceryList = { ...list, planChanged: false, sections: [] };

test("a list built with nothing on it says so, with Add a line its one primary, and the Week to review", async () => {
  const { client } = fakeClient({ get_grocery_list: () => ({ ok: true, value: builtEmpty }) });
  const user = await openGroceryList(client);

  expect(await screen.findByText("Nothing to buy for this Week.")).toBeTruthy();
  expect(screen.queryByRole("progressbar")).toBeNull();
  expect(primaries()).toEqual(["Add a line"]);
  const add = screen.getByRole("button", { name: "Add a line" });
  await user.click(add);
  const sheet = screen.getByRole("dialog", { name: "Add a line" });
  await user.click(within(sheet).getByRole("button", { name: "Close" }));
  expect(document.activeElement).toBe(add);

  await user.click(screen.getByRole("button", { name: "Review the Week" }));

  expect(screen.getByRole("button", { name: "Week" }).getAttribute("aria-current")).toBe("page");
});

test("a line added to a list built with nothing on it shows on the list, and the sheet closes onto the list's Add a line", async () => {
  let shown = builtEmpty;
  const { client, calls, notify } = fakeClient({
    get_grocery_list: () => ({ ok: true, value: shown }),
    add_grocery_line: (input) => {
      const added: GroceryLine = {
        ...garlic,
        id: 9,
        origin: "manual",
        item: null,
        name: String(input.text),
        amounts: [],
        recipes: [],
      };
      shown = { ...builtEmpty, sections: [{ section: "other", lines: [added] }] };
      return undefined;
    },
  });
  const user = await openGroceryList(client);
  await user.click(await screen.findByRole("button", { name: "Add a line" }));

  await user.keyboard("Birthday candles{Enter}");
  await waitFor(() => expect(calls.some((call) => call.name === "add_grocery_line")).toBe(true));
  notify("grocery");

  const other = await screen.findByRole("region", { name: "Other" });
  expect(within(other).getByRole("checkbox", { name: "Birthday candles" })).toBeTruthy();
  expect(screen.queryByText("Nothing to buy for this Week.")).toBeNull();
  const progress = screen.getByRole("progressbar").parentElement as HTMLElement;
  expect(within(progress).getByText("1 to get")).toBeTruthy();
  // The empty state's Add a line that opened the sheet is gone: the progress bar's takes the focus back.
  await user.keyboard("{Escape}");
  expect(document.activeElement).toBe(within(progress).getByRole("button", { name: "Add a line" }));
});

test("offline, a line added to a list built with nothing on it shows waiting to sync, with the progress", async () => {
  const { client, goOffline } = fakeClient({ get_grocery_list: () => ({ ok: true, value: builtEmpty }) });
  const user = await openGroceryList(client);
  await screen.findByText("Nothing to buy for this Week.");
  goOffline();

  await user.click(screen.getByRole("button", { name: "Add a line" }));
  await user.keyboard("Birthday candles{Enter}");

  const waiting = screen.getByRole("region", { name: "Waiting to sync" });
  expect(within(waiting).getByRole("checkbox", { name: "Birthday candles" })).toBeTruthy();
  expect(screen.queryByText("Nothing to buy for this Week.")).toBeNull();
  expect(screen.getByText("0 of 1")).toBeTruthy();
});

test("Next Week's list built with nothing on it says Next Week has nothing to buy", async () => {
  const thisWeek = currentWeek(new Date(), household).startDate;
  const { client } = fakeClient({
    get_grocery_list: (input) => ({ ok: true, value: input.date === thisWeek ? list : builtEmpty }),
  });
  const user = await openGroceryList(client);
  await screen.findByRole("checkbox", { name: "3 clove garlic" });

  await user.click(screen.getByRole("button", { name: "Next Week" }));

  expect(await screen.findByText("Nothing to buy for Next Week.")).toBeTruthy();
  expect(screen.queryByText("Nothing to buy for this Week.")).toBeNull();
});

/** Loads the app once online, so the Household is kept on this device but neither Week's list is. */
async function keepOnlyTheHousehold() {
  const online = fakeClient({ get_grocery_list: () => ({ ok: false, error: { code: "not_found", message: "" } }) });
  render(() => <App client={online.client} />);
  await screen.findByRole("button", { name: "Groceries" });
  await waitFor(() => expect(online.calls.some((call) => call.name === "get_grocery_list")).toBe(true));
  await new Promise((resolve) => setTimeout(resolve));
  cleanup();
}

test("offline, a Week whose list wasn't kept on this device says which Week it is and when it loads", async () => {
  await keepOnlyTheHousehold();

  const user = await openGroceryList(fakeClient({}, { online: false }).client);
  expect(
    await screen.findByText(
      "This Week's list wasn't loaded on this device before going offline. It loads when the connection comes back.",
    ),
  ).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Next Week" }));

  expect(
    await screen.findByText(
      "Next Week's list wasn't loaded on this device before going offline. It loads when the connection comes back.",
    ),
  ).toBeTruthy();
  expect(
    screen.queryByText(
      "This Week's list wasn't loaded on this device before going offline. It loads when the connection comes back.",
    ),
  ).toBeNull();
});

test("offline, a Week whose list wasn't kept on this device loads it when the connection comes back", async () => {
  await keepOnlyTheHousehold();
  const { client, goOnline } = fakeClient({}, { online: false });
  await openGroceryList(client);
  const notKept =
    "This Week's list wasn't loaded on this device before going offline. It loads when the connection comes back.";
  expect(await screen.findByText(notKept)).toBeTruthy();

  goOnline();

  expect(await screen.findByRole("checkbox", { name: "3 clove garlic" })).toBeTruthy();
  expect(screen.queryByText(notKept)).toBeNull();
  expect(screen.queryByText(/Something went wrong/)).toBeNull();
});

test("Change the walking order shows only with a list: not while none is kept, while it loads, or with none built", async () => {
  await keepOnlyTheHousehold();
  const waiting: ((result: ToolResult<unknown>) => void)[] = [];
  const { client, goOnline } = fakeClient(
    { get_grocery_list: () => new Promise((resolve) => waiting.push(resolve)) },
    { online: false },
  );
  await openGroceryList(client);
  const change = () => screen.queryByRole("button", { name: "Change the walking order" });

  await screen.findByText(/^This Week's list wasn't loaded on this device/);
  expect(change()).toBeNull();

  goOnline();
  await screen.findByText("Loading the Grocery List…");
  expect(change()).toBeNull();

  for (const answer of waiting) answer({ ok: true, value: null });
  await screen.findByText("No Grocery List for this Week yet.");
  expect(change()).toBeNull();
});

test("Change the walking order doesn't show on a list built with nothing on it, and shows once a line is added", async () => {
  const { client, goOffline } = fakeClient({ get_grocery_list: () => ({ ok: true, value: builtEmpty }) });
  const user = await openGroceryList(client);
  await screen.findByText("Nothing to buy for this Week.");
  expect(screen.queryByRole("button", { name: "Change the walking order" })).toBeNull();

  goOffline();
  await user.click(screen.getByRole("button", { name: "Add a line" }));
  await user.keyboard("Birthday candles{Enter}");
  await user.keyboard("{Escape}");

  expect(screen.getByRole("button", { name: "Change the walking order" })).toBeTruthy();
});

test("lines are grouped by Store Section, with what they're for, and say when the plan changed", async () => {
  const { client, calls } = fakeClient();
  const user = await openGroceryList(client);

  const produce = await screen.findByRole("region", { name: "Produce" });
  expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual([
    "Produce",
    "Spices",
    "Other",
  ]);
  expect(within(produce).getByRole("checkbox", { name: "3 clove garlic" })).toBeTruthy();
  // Joined as a sentence joins them, so a title with "and" in it still reads as one Recipe.
  expect(within(produce).getAllByText("For Dal and Tacos")).toHaveLength(1);
  expect(within(screen.getByRole("region", { name: "Other" })).getByText(/not scaled to who's eating/)).toBeTruthy();
  const salt = within(screen.getByRole("region", { name: "Spices" })).getByRole("checkbox", {
    name: "2–3 ml salt and some to taste",
  }) as HTMLInputElement;
  expect(salt.checked).toBe(true);

  const notice = changeNotice("The plan changed since this list was built.");
  await user.click(within(notice).getByRole("button", { name: "Rebuild" }));
  expect(calls.filter((call) => call.name === "build_grocery_list").map((call) => call.input)).toEqual([
    { date: currentWeek(new Date(), household).startDate },
  ]);
});

/** The notice that says what changed since the list was built, found by its sentence: a status, not an alert. */
function changeNotice(sentence: string): HTMLElement {
  const notice = screen.getByText(sentence).closest<HTMLElement>("[role='status']");
  if (!notice) throw new Error(`"${sentence}" is not in a status`);
  return notice;
}

test("with the plan and the Staples both changed, one status says so, and its Rebuild rebuilds the Week shown", async () => {
  const thisWeek = currentWeek(new Date(), household).startDate;
  const { client, calls } = fakeClient({
    get_grocery_list: () => ({ ok: true, value: { ...list, staplesChanged: true } }),
  });
  const user = await openGroceryList(client);
  await screen.findByRole("checkbox", { name: "3 clove garlic" });
  await user.click(screen.getByRole("button", { name: "Next Week" }));

  const sentence = "The plan and the Staples changed since this list was built.";
  await screen.findByText(sentence);
  expect(screen.getAllByText(/since this list was built\.$/)).toHaveLength(1);
  expect(screen.queryByRole("alert")).toBeNull();
  await user.click(within(changeNotice(sentence)).getByRole("button", { name: "Rebuild" }));
  expect(calls.filter((call) => call.name === "build_grocery_list").map((call) => call.input)).toEqual([
    { date: addDays(thisWeek, 7) },
  ]);
});

test("a line Mise couldn't scale is marked Unresolved, heard with its tick, and nothing asks to resolve it", async () => {
  const { client } = fakeClient();
  await openGroceryList(client);

  const tortillas = await screen.findByRole("checkbox", { name: "8 corn tortillas" });
  expect(description(tortillas)).toBe("For Dal and Tacos Unresolved");
  expect(within(screen.getByRole("region", { name: "Produce" })).queryByText("Unresolved")).toBeNull();
  expect(screen.queryByText(/Resolve the Ingredient/)).toBeNull();
});

test("Other says once, under its heading, what Unresolved means, however many lines it marks", async () => {
  const shiso: GroceryLine = { ...garlic, id: 6, item: null, name: "10 shiso leaves", amounts: [] };
  const twoUnresolved: GroceryList = {
    ...list,
    sections: list.sections.map((group) =>
      group.section === "other" ? { ...group, lines: [...group.lines, shiso] } : group,
    ),
  };
  const { client } = fakeClient({ get_grocery_list: () => ({ ok: true, value: twoUnresolved }) });
  await openGroceryList(client);

  const other = await screen.findByRole("region", { name: "Other" });
  expect(within(other).getAllByText("Unresolved")).toHaveLength(2);
  const note = screen.getByText("Lines marked Unresolved are as the Recipe writes them, not scaled to who's eating.");
  expect(note.closest("section")).toBe(other);
});

test("Other with only lines added by hand says nothing of Unresolved", async () => {
  const candles: GroceryLine = {
    ...garlic,
    id: 6,
    origin: "manual",
    item: null,
    name: "Birthday candles",
    amounts: [],
    recipes: [],
  };
  const handOnly: GroceryList = { ...list, sections: [{ section: "other", lines: [candles] }] };
  const { client } = fakeClient({ get_grocery_list: () => ({ ok: true, value: handOnly }) });
  await openGroceryList(client);

  const other = await screen.findByRole("region", { name: "Other" });
  expect(within(other).getByRole("checkbox", { name: "Birthday candles" })).toBeTruthy();
  expect(screen.queryByText(/Unresolved/)).toBeNull();
});

test("a Store Section counts down the lines left in it, to a check once none are, a tick waiting to sync too", async () => {
  const midShop: GroceryList = {
    ...list,
    sections: [
      {
        section: "produce",
        lines: [
          garlic,
          { ...garlic, id: 3, item: "lemon", name: "2 lemons", amounts: [], recipes: [], have: true },
          { ...garlic, id: 5, item: "basil", name: "basil", amounts: [], recipes: [], have: true },
        ],
      },
      ...list.sections.slice(1),
    ],
  };
  const { client, goOffline } = fakeClient({ get_grocery_list: () => ({ ok: true, value: midShop }) });
  const user = await openGroceryList(client);
  const section = await screen.findByRole("region", { name: "Produce" });
  expect(within(section).getByText("1")).toBeTruthy();
  expect(within(section).queryByText("Nothing left to get")).toBeNull();

  goOffline();
  await user.click(within(section).getByRole("checkbox", { name: "3 clove garlic" }));

  expect(screen.getByText("1 change waiting to sync")).toBeTruthy();
  expect(within(section).queryByText("1")).toBeNull();
  expect(within(section).getByText("Nothing left to get")).toBeTruthy();
});

test("ticking a line sets its Have Tick, as of now", async () => {
  const { client, calls } = fakeClient();
  const user = await openGroceryList(client);

  const before = Date.now();
  await user.click(await screen.findByRole("checkbox", { name: "3 clove garlic" }));

  await waitFor(() => expect(calls.some((call) => call.name === "set_have_tick")).toBe(true));
  const tick = calls.find((call) => call.name === "set_have_tick")?.input;
  expect(tick).toMatchObject({ line: 1, have: true });
  expect(Date.parse(String(tick?.at))).toBeGreaterThanOrEqual(before);
});

test("a line ticks from anywhere along it: what it's for, its Unresolved chip and its Staple chip too", async () => {
  const withStaple: GroceryList = {
    ...list,
    sections: [
      ...list.sections,
      {
        section: "pantry",
        lines: [{ ...garlic, id: 5, origin: "staple", item: "rice", name: "rice", amounts: [], recipes: [] }],
      },
    ],
  };
  const { client, calls } = fakeClient({ get_grocery_list: () => ({ ok: true, value: withStaple }) });
  const user = await openGroceryList(client);

  const ticks = () => calls.filter((call) => call.name === "set_have_tick").map((call) => call.input);

  await user.click(within(await screen.findByRole("region", { name: "Produce" })).getByText("For Dal and Tacos"));
  await waitFor(() => expect(ticks()).toMatchObject([{ line: 1, have: true }]));
  await user.click(within(screen.getByRole("region", { name: "Other" })).getByText("Unresolved"));
  await waitFor(() => expect(ticks()).toMatchObject([{ line: 1 }, { line: 4, have: true }]));
  await user.click(within(screen.getByRole("region", { name: "Pantry" })).getByText("Staple"));
  await waitFor(() => expect(ticks()).toMatchObject([{ line: 1 }, { line: 4 }, { line: 5, have: true }]));
});

test("Add a line is the progress bar's one button, and opens a sheet ready to type in, whose one primary is Add", async () => {
  const { client } = fakeClient();
  const user = await openGroceryList(client);
  const progress = (await screen.findByRole("progressbar")).parentElement as HTMLElement;
  const add = within(progress).getByRole("button", { name: "Add a line" });
  expect(screen.getAllByRole("button", { name: "Add a line" })).toEqual([add]);

  await user.click(add);

  const sheet = screen.getByRole("dialog", { name: "Add a line" });
  await waitFor(() => expect(document.activeElement).toBe(within(sheet).getByRole("textbox", { name: "Add a line" })));
  // Its title names the field, so "Add a line" shows once.
  expect(within(sheet).getAllByText("Add a line")).toHaveLength(1);
  expect(primaries(sheet)).toEqual(["Add"]);
});

test("Add a line's sheet adds one line after another, staying open with its field empty and focused", async () => {
  const { client, calls } = fakeClient();
  const user = await openGroceryList(client);
  await user.click(await screen.findByRole("button", { name: "Add a line" }));
  const sheet = screen.getByRole("dialog", { name: "Add a line" });
  const field = within(sheet).getByRole("textbox", { name: "Add a line" }) as HTMLInputElement;

  await user.type(field, "eggs");
  await user.click(within(sheet).getByRole("button", { name: "Add" }));
  expect(field.value).toBe("");
  expect(document.activeElement).toBe(field);
  // Enter adds too; an empty field adds nothing.
  await user.keyboard("milk{Enter}");
  await user.keyboard("{Enter}");

  await waitFor(() =>
    expect(calls.filter((call) => call.name === "add_grocery_line").map((call) => call.input)).toEqual([
      { date: "2026-10-26", text: "eggs", key: expect.any(String) },
      { date: "2026-10-26", text: "milk", key: expect.any(String) },
    ]),
  );
  expect(screen.getByRole("dialog", { name: "Add a line" })).toBe(sheet);
  expect(field.value).toBe("");
});

const eggs: GroceryLine = { ...garlic, id: 9, origin: "manual", item: "egg", name: "eggs", amounts: [], recipes: [] };
/** `list` with eggs added, which Mise puts in Dairy. */
const withEggs: GroceryList = {
  ...list,
  sections: [
    list.sections[0],
    { section: "dairy", lines: [eggs] },
    ...list.sections.slice(1),
  ] as GroceryList["sections"],
};

test("Add a line's sheet says under its field that the line was added, then its Store Section once Mise answers", async () => {
  const answers: ((result: ToolResult<unknown>) => void)[] = [];
  let shown = list;
  const { client, notify } = fakeClient({
    get_grocery_list: () => ({ ok: true, value: shown }),
    add_grocery_line: () => new Promise((resolve) => answers.push(resolve)),
  });
  const user = await openGroceryList(client);
  await user.click(await screen.findByRole("button", { name: "Add a line" }));
  const sheet = screen.getByRole("dialog", { name: "Add a line" });
  const field = within(sheet).getByRole("textbox", { name: "Add a line" });

  await user.type(field, "eggs{Enter}");

  const status = within(sheet).getByRole("status");
  expect(status.textContent).toBe("Added “eggs”.");
  expect(field.compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // The list shows a line of eggs before Mise answers; which line is this one, only its answer says.
  shown = withEggs;
  notify("grocery");
  await screen.findByRole("checkbox", { name: "eggs", hidden: true });
  expect(status.textContent).toBe("Added “eggs”.");

  await waitFor(() => expect(answers).toHaveLength(1));
  answers[0]?.({ ok: true, value: eggs });

  await waitFor(() => expect(status.textContent).toBe("Added “eggs” to Dairy."));
});

test("offline, Add a line's sheet says the line goes in its section when the connection comes back, until Mise says which", async () => {
  const answers: ((result: ToolResult<unknown>) => void)[] = [];
  let shown = list;
  const { client, goOffline, goOnline } = fakeClient({
    get_grocery_list: () => ({ ok: true, value: shown }),
    add_grocery_line: () => new Promise((resolve) => answers.push(resolve)),
  });
  const user = await openGroceryList(client);
  await screen.findByRole("checkbox", { name: "3 clove garlic" });
  goOffline();
  await user.click(screen.getByRole("button", { name: "Add a line" }));
  const sheet = screen.getByRole("dialog", { name: "Add a line" });

  await user.type(within(sheet).getByRole("textbox", { name: "Add a line" }), "eggs{Enter}");

  const status = within(sheet).getByRole("status");
  const offline = "Added “eggs”. It goes in its section when the connection comes back.";
  expect(status.textContent).toBe(offline);
  shown = withEggs;
  goOnline();
  // Back online, the line is sent, and it was added offline until Mise answers it.
  await waitFor(() => expect(answers).toHaveLength(1));
  expect(status.textContent).toBe(offline);

  answers[0]?.({ ok: true, value: eggs });

  await waitFor(() => expect(status.textContent).toBe("Added “eggs” to Dairy."));
});

test("each line added in Add a line's sheet replaces the last one's words, and closing the sheet clears them", async () => {
  const candles: GroceryLine = { ...eggs, id: 10, item: null, name: "Birthday candles" };
  const both: GroceryList = {
    ...withEggs,
    sections: withEggs.sections.map((group) =>
      group.section === "other" ? { ...group, lines: [...group.lines, candles] } : group,
    ),
  };
  const { client } = fakeClient({
    get_grocery_list: () => ({ ok: true, value: both }),
    add_grocery_line: (input) => ({ ok: true, value: input.text === "eggs" ? eggs : candles }),
  });
  const user = await openGroceryList(client);
  await user.click(await screen.findByRole("button", { name: "Add a line" }));
  const sheet = screen.getByRole("dialog", { name: "Add a line" });
  const field = within(sheet).getByRole("textbox", { name: "Add a line" });

  await user.type(field, "eggs{Enter}");
  await waitFor(() => expect(within(sheet).getByRole("status").textContent).toBe("Added “eggs” to Dairy."));
  await user.type(field, "Birthday candles{Enter}");

  await waitFor(() => expect(within(sheet).getByRole("status").textContent).toBe("Added “Birthday candles” to Other."));
  expect(within(sheet).queryByText(/eggs/)).toBeNull();

  await user.click(within(sheet).getByRole("button", { name: "Close" }));
  await user.click(screen.getByRole("button", { name: "Add a line" }));
  expect(within(screen.getByRole("dialog", { name: "Add a line" })).getByRole("status").textContent).toBe("");
});

test("Close and Escape close Add a line's sheet and give the focus back to Add a line", async () => {
  const { client } = fakeClient();
  const user = await openGroceryList(client);
  const add = await screen.findByRole("button", { name: "Add a line" });
  const opened = async () => {
    await user.click(add);
    const sheet = screen.getByRole("dialog", { name: "Add a line" });
    await waitFor(() => expect(document.activeElement).toBe(within(sheet).getByRole("textbox")));
    return sheet;
  };

  await opened();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(add);

  await user.click(within(await opened()).getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(add);
});

test("a line added by hand can be removed without ticking it; a built line and a Staple's line can't", async () => {
  const withStaple: GroceryList = {
    ...list,
    sections: [
      ...list.sections,
      {
        section: "pantry",
        lines: [{ ...garlic, id: 5, origin: "staple", item: "rice", name: "rice", amounts: [], recipes: [] }],
      },
    ],
  };
  const { client, calls } = fakeClient({ get_grocery_list: () => ({ ok: true, value: withStaple }) });
  const user = await openGroceryList(client);

  await user.click(await screen.findByRole("button", { name: "Remove 2 lemons" }));

  await waitFor(() =>
    expect(calls.filter((call) => call.name === "remove_grocery_line").map((call) => call.input)).toEqual([
      { line: 3 },
    ]),
  );
  expect(calls.some((call) => call.name === "set_have_tick")).toBe(false);
  expect((screen.getByRole("checkbox", { name: "2 lemons" }) as HTMLInputElement).checked).toBe(false);
  // Garlic, salt and the tortillas were built from the plan, and the rice for a Staple.
  expect(
    screen.getAllByRole("button", { name: /^Remove / }).map((button) => button.getAttribute("aria-label")),
  ).toEqual(["Remove 2 lemons"]);
});

test("a remove the household refuses says something went wrong", async () => {
  const { client } = fakeClient({
    remove_grocery_line: () => ({ ok: false, error: { code: "not_found", message: "" } }),
  });
  const user = await openGroceryList(client);

  await user.click(await screen.findByRole("button", { name: "Remove 2 lemons" }));

  const error = await screen.findByText(/^Something went wrong talking to Mise\./);
  expect(error.closest("[role='alert']")).toBeTruthy();
});

/** `list` once its lemons, added by hand, are removed. */
const lemonsRemoved: GroceryList = {
  ...list,
  sections: list.sections.map((group) => ({ ...group, lines: group.lines.filter((line) => line.id !== lemons.id) })),
};

test("removing a line from the keyboard gives the focus to the line after it once it's gone", async () => {
  let shown = list;
  const { client, notify } = fakeClient({ get_grocery_list: () => ({ ok: true, value: shown }) });
  const user = await openGroceryList(client);

  (await screen.findByRole("button", { name: "Remove 2 lemons" })).focus();
  shown = lemonsRemoved;
  await user.keyboard("{Enter}");
  notify("grocery");

  await waitFor(() => expect(screen.queryByRole("checkbox", { name: "2 lemons" })).toBeNull());
  expect(document.activeElement).toBe(screen.getByRole("checkbox", { name: "2–3 ml salt and some to taste" }));
});

test("removing the only line from the keyboard gives the focus to the Add a line that takes its place", async () => {
  let shown: GroceryList = { ...builtEmpty, sections: [{ section: "produce", lines: [lemons] }] };
  const { client, notify } = fakeClient({ get_grocery_list: () => ({ ok: true, value: shown }) });
  const user = await openGroceryList(client);

  (await screen.findByRole("button", { name: "Remove 2 lemons" })).focus();
  shown = builtEmpty;
  await user.keyboard("{Enter}");
  notify("grocery");

  await screen.findByText("Nothing to buy for this Week.");
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add a line" })));
});

/**
 * A client whose removes wait to be answered, and whose list for this Week is `shown()`; Next Week has
 * none. `answer` answers the removes sent so far, once there are `count`.
 */
function slowRemoves(shown: () => GroceryList) {
  const thisWeek = currentWeek(new Date(), household).startDate;
  const waiting: ((result: ToolResult<unknown>) => void)[] = [];
  const fake = fakeClient({
    get_grocery_list: (input) => ({ ok: true, value: input.date === thisWeek ? shown() : null }),
    remove_grocery_line: () => new Promise((resolve) => waiting.push(resolve)),
  });
  const answer = async (count = 1) => {
    await waitFor(() => expect(waiting).toHaveLength(count));
    for (const resolve of waiting) resolve({ ok: true, value: lemons });
  };
  return { ...fake, answer };
}

test("a remove answered after the focus moved on leaves the focus where it went", async () => {
  let shown = list;
  const { client, notify, answer } = slowRemoves(() => shown);
  const user = await openGroceryList(client);
  (await screen.findByRole("button", { name: "Remove 2 lemons" })).focus();
  await user.keyboard("{Enter}");

  const add = screen.getByRole("button", { name: "Add a line" });
  add.focus();
  shown = lemonsRemoved;
  await answer();
  notify("grocery");

  await waitFor(() => expect(screen.queryByRole("checkbox", { name: "2 lemons" })).toBeNull());
  expect(document.activeElement).toBe(add);
});

test("a remove answered once the Week shown changed moves the focus neither there nor back on its Week", async () => {
  for (const answeredOn of ["Next Week", "This Week"]) {
    let shown = list;
    const { client, notify, answer } = slowRemoves(() => shown);
    const user = await openGroceryList(client);
    (await screen.findByRole("button", { name: "Remove 2 lemons" })).focus();
    await user.keyboard("{Enter}");
    shown = lemonsRemoved;
    // Answered on This Week, its list hasn't shown the line gone yet.
    if (answeredOn === "This Week") await answer();

    // Tapped, as Safari does, which leaves the focus where it was.
    screen.getByRole("button", { name: "Next Week" }).click();
    await screen.findByText("No Grocery List for Next Week yet.");
    if (answeredOn === "Next Week") await answer();
    notify("grocery");
    screen.getByRole("button", { name: "This Week" }).click();

    await waitFor(() => expect(screen.queryByRole("checkbox", { name: "2 lemons" })).toBeNull());
    expect(screen.getByRole("checkbox", { name: "2–3 ml salt and some to taste" })).toBeTruthy();
    expect(document.activeElement).toBe(document.body);
    cleanup();
  }
});

test("offline, ticks and added lines show at once, wait as changes to sync, and are sent on reconnect", async () => {
  const { client, calls, goOnline, goOffline } = fakeClient();
  const user = await openGroceryList(client);
  const garlicBox = (await screen.findByRole("checkbox", { name: "3 clove garlic" })) as HTMLInputElement;

  goOffline();
  expect(await screen.findByText(/Offline/)).toBeTruthy();
  await user.click(garlicBox);
  await user.click(screen.getByRole("button", { name: "Add a line" }));
  await user.type(screen.getByRole("textbox", { name: "Add a line" }), "2 lemons");
  await user.click(screen.getByRole("button", { name: "Add" }));

  expect(garlicBox.checked).toBe(true);
  const waiting = screen.getByRole("region", { name: "Waiting to sync" });
  await user.click(within(waiting).getByRole("checkbox", { name: "2 lemons" }));
  expect(screen.getByText("3 changes waiting to sync")).toBeTruthy();
  // Rebuilding needs the household, so the notice's Rebuild waits for the connection.
  expect(screen.getByRole("button", { name: "Rebuild" })).toHaveProperty("disabled", true);
  const writes = () => calls.filter((call) => call.name === "set_have_tick" || call.name === "add_grocery_line");
  expect(writes()).toEqual([]);

  goOnline();
  await waitFor(() => expect(screen.queryByText(/waiting to sync/)).toBeNull());
  expect(calls.find((call) => call.name === "add_grocery_line")?.input).toMatchObject({ text: "2 lemons" });
  // The garlic tick, then the lemons' tick on the line the household added.
  expect(calls.filter((call) => call.name === "set_have_tick").map((call) => call.input)).toMatchObject([
    { line: 1, have: true },
    { line: 100, have: true },
  ]);
});

/** The text of what `control` names as its description, or null. */
function description(control: HTMLElement): string | null {
  const ids = control.getAttribute("aria-describedby")?.split(" ") ?? [];
  return ids.map((id) => document.getElementById(id)?.textContent).join(" ") || null;
}

test("offline, the walking order's moves say they need a connection, and work again on reconnecting", async () => {
  const { client, goOffline, goOnline } = fakeClient();
  const user = await openGroceryList(client);
  await user.click(await screen.findByRole("button", { name: "Change the walking order" }));
  const moveDown = screen.getByRole("button", { name: "Move Bakery down" });
  expect(description(moveDown)).toBeNull();

  goOffline();

  await waitFor(() => expect(moveDown).toHaveProperty("disabled", true));
  expect(description(moveDown)).toBe("Needs a connection.");

  goOnline();

  await waitFor(() => expect(moveDown).toHaveProperty("disabled", false));
  expect(description(moveDown)).toBeNull();
});

test("offline, the notice's Rebuild says it needs a connection, and works again on reconnecting", async () => {
  const { client, goOffline, goOnline } = fakeClient();
  await openGroceryList(client);
  const sentence = "The plan changed since this list was built.";
  await screen.findByText(sentence);
  const rebuild = within(changeNotice(sentence)).getByRole("button", { name: "Rebuild" });
  expect(description(rebuild)).toBeNull();

  goOffline();

  await waitFor(() => expect(rebuild).toHaveProperty("disabled", true));
  expect(description(rebuild)).toBe("Needs a connection.");
  expect(within(changeNotice(sentence)).getByText("Needs a connection.")).toBeTruthy();
  // Adding a line and ticking work offline, so they name no reason.
  expect(description(screen.getByRole("button", { name: "Add a line" }))).toBeNull();

  goOnline();

  await waitFor(() => expect(rebuild).toHaveProperty("disabled", false));
  expect(description(rebuild)).toBeNull();
  expect(screen.queryByText("Needs a connection.")).toBeNull();
});

test("offline, a line added by hand says its remove needs a connection, ticked or not, and one waiting to sync has none", async () => {
  const { client, calls, goOffline, goOnline } = fakeClient();
  const user = await openGroceryList(client);
  const remove = await screen.findByRole("button", { name: "Remove 2 lemons" });
  const lemons = screen.getByRole("checkbox", { name: "2 lemons" });

  goOffline();

  await waitFor(() => expect(remove).toHaveProperty("disabled", true));
  expect(description(remove)).toBe("Needs a connection.");
  // Ticking works offline, so the line's tick names no reason.
  expect(description(lemons)).toBeNull();
  await user.click(lemons);
  expect(description(remove)).toBe("Needs a connection.");
  await user.click(screen.getByRole("button", { name: "Add a line" }));
  await user.type(screen.getByRole("textbox", { name: "Add a line" }), "Birthday candles");
  await user.click(screen.getByRole("button", { name: "Add" }));
  const waiting = screen.getByRole("region", { name: "Waiting to sync" });
  expect(within(waiting).getByRole("checkbox", { name: "Birthday candles" })).toBeTruthy();
  expect(within(waiting).queryByRole("button")).toBeNull();
  expect(calls.some((call) => call.name === "remove_grocery_line")).toBe(false);

  goOnline();

  await waitFor(() => expect(remove).toHaveProperty("disabled", false));
  expect(description(remove)).toBeNull();
});

test("offline, a Week with no Grocery List says building one needs a connection", async () => {
  const { client, goOffline } = fakeClient({ get_grocery_list: () => ({ ok: true, value: null }) });
  await openGroceryList(client);
  const build = await screen.findByRole("button", { name: "Build the Grocery List" });

  goOffline();

  await waitFor(() => expect(build).toHaveProperty("disabled", true));
  expect(description(build)).toBe("Needs a connection.");
});

test("a tick waiting to sync says so to a screen reader, as its clock shows it, until it syncs", async () => {
  const { client, goOffline, goOnline } = fakeClient();
  const user = await openGroceryList(client);
  const garlicBox = await screen.findByRole("checkbox", { name: "3 clove garlic" });
  expect(description(garlicBox)).toBe("For Dal and Tacos");

  goOffline();
  await user.click(garlicBox);

  expect(description(garlicBox)).toBe("Waiting to sync For Dal and Tacos");

  goOnline();
  await waitFor(() => expect(description(garlicBox)).toBe("For Dal and Tacos"));
});

test("mid-shop, the progress leads with what's left to get, then how many of the lines are ticked", async () => {
  const { client } = fakeClient();
  await openGroceryList(client);

  // Salt is ticked already: a Have Tick may mark what's at home, so nothing says it's in the basket.
  const left = await screen.findByText("3 to get");
  const ticked = screen.getByText("1 of 4");
  expect(left.compareDocumentPosition(ticked) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByText(/in the basket/)).toBeNull();
  expect(screen.getByRole("progressbar", { name: "Lines ticked" })).toBeTruthy();
});

test("ticking the last line says nothing's left to get, and unticking one brings back what's left", async () => {
  // Every line ticked but the garlic.
  const oneLeft: GroceryList = {
    ...list,
    sections: list.sections.map((group) => ({
      ...group,
      lines: group.lines.map((line) => ({ ...line, have: line.id !== garlic.id })),
    })),
  };
  const { client, goOffline } = fakeClient({ get_grocery_list: () => ({ ok: true, value: oneLeft }) });
  const user = await openGroceryList(client);
  const progress = (await screen.findByRole("progressbar")).parentElement as HTMLElement;
  expect(within(progress).getByText("1 to get")).toBeTruthy();

  // In a shop with no signal: the ticks wait to sync, and count as made.
  goOffline();
  await user.click(screen.getByRole("checkbox", { name: "3 clove garlic" }));

  const done = within(progress).getByText("Nothing left to get");
  const ticked = within(progress).getByText("4 of 4");
  expect(done.compareDocumentPosition(ticked) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(within(progress).queryByText(/^\d+ to get$/)).toBeNull();

  await user.click(screen.getByRole("checkbox", { name: "2–3 ml salt and some to taste" }));

  expect(within(progress).getByText("1 to get")).toBeTruthy();
  expect(within(progress).getByText("3 of 4")).toBeTruthy();
  expect(within(progress).queryByText("Nothing left to get")).toBeNull();
});

test("a line added offline counts in the progress, ticked or not, while it waits to sync", async () => {
  const { client, goOffline } = fakeClient();
  const user = await openGroceryList(client);
  // Salt is ticked already.
  expect(await screen.findByText("1 of 4")).toBeTruthy();

  goOffline();
  await user.click(screen.getByRole("button", { name: "Add a line" }));
  await user.type(screen.getByRole("textbox", { name: "Add a line" }), "Birthday candles");
  await user.click(screen.getByRole("button", { name: "Add" }));

  expect(screen.getByText("1 of 5")).toBeTruthy();
  const waiting = screen.getByRole("region", { name: "Waiting to sync" });
  await user.click(within(waiting).getByRole("checkbox", { name: "Birthday candles" }));
  expect(screen.getByText("2 of 5")).toBeTruthy();
  expect(screen.getByText("3 to get")).toBeTruthy();
});

test("the Household and both Weeks' Grocery Lists open offline from what was last loaded", async () => {
  const thisWeek = currentWeek(new Date(), household).startDate;
  const nextWeek: GroceryList = { ...list, sections: list.sections.slice(2) };
  const answers = {
    get_grocery_list: (input: Record<string, unknown>) =>
      ({ ok: true, value: input.date === thisWeek ? list : nextWeek }) as const,
  };
  const online = fakeClient(answers);
  render(() => <App client={online.client} />);
  await screen.findByRole("button", { name: "Groceries" });
  await waitFor(() =>
    expect(online.calls.filter((call) => call.name === "get_grocery_list").map((call) => call.input.date)).toEqual(
      expect.arrayContaining([thisWeek, addDays(thisWeek, 7)]),
    ),
  );

  // Let the answers arrive before the app closes.
  await new Promise((resolve) => setTimeout(resolve));
  cleanup();

  const user = await openGroceryList(fakeClient(answers, { online: false }).client);
  expect(await screen.findByRole("checkbox", { name: "3 clove garlic" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Next Week" }));
  expect(await screen.findByRole("checkbox", { name: "8 corn tortillas" })).toBeTruthy();
  expect(screen.queryByRole("checkbox", { name: "3 clove garlic" })).toBeNull();

  await user.click(screen.getByRole("button", { name: "Week" }));
  await user.click(screen.getByRole("button", { name: "Household" }));
  expect(screen.getByRole("heading", { name: "The Tremblays" })).toBeTruthy();
});

test("a Household and Week saved before week starts could change still open the Grocery List offline", async () => {
  // As a device kept them before Household.weekStartChanges and Week.endDate existed.
  const { weekStartChanges: _, ...oldHousehold } = household;
  const thisWeek = currentWeek(new Date(), household).startDate;
  localStorage.setItem("mise.household", JSON.stringify(oldHousehold));
  localStorage.setItem(
    "mise.week",
    JSON.stringify({
      startDate: thisWeek,
      slots: [0, 1, 2, 3, 4, 5, 6].flatMap((day) =>
        MEALS.map((meal) => ({
          date: addDays(thisWeek, day),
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
        })),
      ),
      effortBudgets: DEFAULT_EFFORT_BUDGETS,
      effortBudgetOverrides: {},
      proposalSeed: null,
      useUp: [],
    }),
  );
  localStorage.setItem("mise.groceryLists", JSON.stringify({ [thisWeek]: list }));

  const user = userEvent.setup();
  render(() => <App client={fakeClient({}, { online: false }).client} />);
  // The saved Week still shows, as seven days.
  expect(await screen.findAllByRole("region", { name: /^[A-Z][a-z]+day, / })).toHaveLength(7);
  await user.click(screen.getByRole("button", { name: "Groceries" }));
  expect(await screen.findByRole("checkbox", { name: "3 clove garlic" })).toBeTruthy();
});

/** Whether `before` comes before `after` in the page. */
function precedes(before: Node, after: Node): boolean {
  return Boolean(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING);
}

test("Change the walking order sits where the list ends, and opens and closes the walking order there", async () => {
  const { client, goOffline } = fakeClient();
  const user = await openGroceryList(client);
  const change = await screen.findByRole("button", { name: "Change the walking order" });
  expect(precedes(screen.getByRole("region", { name: "Other" }), change)).toBe(true);
  expect(precedes(change, screen.getByRole("progressbar"))).toBe(true);
  expect(change.getAttribute("aria-expanded")).toBe("false");

  await user.click(change);

  const editor = screen.getByRole("region", { name: "Walking order" });
  expect(precedes(change, editor)).toBe(true);
  expect(change.getAttribute("aria-expanded")).toBe("true");
  expect(within(editor).getByText("The order you walk the store in. The list follows it.")).toBeTruthy();
  expect(within(editor).getByRole("button", { name: "Move Produce down" })).toBeTruthy();

  await user.click(change);

  expect(screen.queryByRole("region", { name: "Walking order" })).toBeNull();
  expect(change.getAttribute("aria-expanded")).toBe("false");

  // A line added offline waits under the last Store Section, still above it.
  goOffline();
  await user.click(screen.getByRole("button", { name: "Add a line" }));
  await user.type(screen.getByRole("textbox", { name: "Add a line" }), "Birthday candles");
  await user.click(screen.getByRole("button", { name: "Add" }));
  expect(precedes(screen.getByRole("region", { name: "Waiting to sync" }), change)).toBe(true);
});

test("opening the walking order from the foot of the list brings it into view, and closing it leaves the page be", async () => {
  // jsdom has no scrolling of its own: what was scrolled to the top of the screen, by its words.
  const scrolled: (string | null)[] = [];
  Element.prototype.scrollIntoView = function (this: Element, options?: boolean | ScrollIntoViewOptions) {
    scrolled.push(`${this.textContent} at ${typeof options === "object" ? options.block : options}`);
  };
  onTestFinished(() => {
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });
  const { client } = fakeClient();
  const user = await openGroceryList(client);
  const change = await screen.findByRole("button", { name: "Change the walking order" });

  await user.click(change);
  expect(screen.getByRole("region", { name: "Walking order" })).toBeTruthy();
  expect(scrolled).toEqual(["Change the walking order at start"]);
  expect(document.activeElement).toBe(change);

  await user.click(change);
  expect(scrolled).toHaveLength(1);
  expect(document.activeElement).toBe(change);
});

test("the Store Sections can be put in walking order", async () => {
  const { client, calls } = fakeClient();
  const user = await openGroceryList(client);

  await user.click(await screen.findByRole("button", { name: "Change the walking order" }));
  await user.click(screen.getByRole("button", { name: "Move Bakery up" }));

  expect(calls.find((call) => call.name === "set_store_section_order")?.input).toEqual({
    sections: ["bakery", "produce", ...STORE_SECTIONS.slice(2)],
  });
});

test("a second move builds on the first, without waiting for the Household's order to catch up", async () => {
  const { client, calls } = fakeClient();
  const user = await openGroceryList(client);
  await user.click(await screen.findByRole("button", { name: "Change the walking order" }));

  await user.click(screen.getByRole("button", { name: "Move Bakery up" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Move Bakery up" })).toHaveProperty("disabled", true));
  await user.click(screen.getByRole("button", { name: "Move Meat up" }));

  const orders = calls.filter((call) => call.name === "set_store_section_order").map((call) => call.input.sections);
  expect(orders).toEqual([
    ["bakery", "produce", ...STORE_SECTIONS.slice(2)],
    ["bakery", "meat", "produce", ...STORE_SECTIONS.slice(3)],
  ]);
});

test("a move keeps the focus on the section moved, on its other arrow once it can go no further", async () => {
  const { client } = fakeClient();
  const user = await openGroceryList(client);
  await user.click(await screen.findByRole("button", { name: "Change the walking order" }));
  const focused = () => document.activeElement?.getAttribute("aria-label");
  const order = () =>
    within(screen.getByRole("region", { name: "Walking order" }))
      .getAllByRole("listitem")
      .map((row) => row.textContent);

  screen.getByRole("button", { name: "Move Meat down" }).focus();
  await user.keyboard("{Enter}");
  await waitFor(() => expect(order().indexOf("Meat")).toBeGreaterThan(order().indexOf("Seafood")));
  expect(focused()).toBe("Move Meat down");

  // Bakery, second, moved up to the top: its up arrow can go no further, so the focus takes its down.
  screen.getByRole("button", { name: "Move Bakery up" }).focus();
  await user.keyboard("{Enter}");
  await waitFor(() => expect(focused()).toBe("Move Bakery down"));
  expect(screen.getByRole("button", { name: "Move Bakery up" })).toHaveProperty("disabled", true);
});

test("a move answered after the focus moved on leaves the focus where it went", async () => {
  const waiting: (() => void)[] = [];
  const { client } = fakeClient({
    set_store_section_order: (input) =>
      new Promise((resolve) => waiting.push(() => resolve({ ok: true, value: input.sections }))),
  });
  const user = await openGroceryList(client);
  await user.click(await screen.findByRole("button", { name: "Change the walking order" }));
  const order = () =>
    within(screen.getByRole("region", { name: "Walking order" }))
      .getAllByRole("listitem")
      .map((row) => row.textContent);
  screen.getByRole("button", { name: "Move Meat down" }).focus();
  await user.keyboard("{Enter}");

  const add = screen.getByRole("button", { name: "Add a line" });
  add.focus();
  await waitFor(() => expect(waiting).toHaveLength(1));
  for (const answer of waiting) answer();

  await waitFor(() => expect(order().indexOf("Meat")).toBeGreaterThan(order().indexOf("Seafood")));
  expect(document.activeElement).toBe(add);
});

test("a move the household refuses says something went wrong", async () => {
  const { client } = fakeClient({
    set_store_section_order: () => ({ ok: false, error: { code: "invalid_input", message: "Refused" } }),
  });
  const user = await openGroceryList(client);
  await user.click(await screen.findByRole("button", { name: "Change the walking order" }));

  await user.click(screen.getByRole("button", { name: "Move Bakery up" }));

  const error = await screen.findByText(/^Something went wrong talking to Mise\./);
  expect(error.closest("[role='alert']")).toBeTruthy();
});

test("a Staple's line says so, and the list says when Staples have run low since it was built", async () => {
  const withStaple: GroceryList = {
    ...list,
    planChanged: false,
    staplesChanged: true,
    sections: [
      {
        section: "pantry",
        lines: [{ ...garlic, id: 5, origin: "staple", item: "rice", name: "rice", amounts: [], recipes: [] }],
      },
    ],
  };
  const { client } = fakeClient({ get_grocery_list: () => ({ ok: true, value: withStaple }) });
  await openGroceryList(client);

  const pantry = await screen.findByRole("region", { name: "Pantry" });
  expect(within(pantry).getByText("Staple")).toBeTruthy();
  expect(changeNotice("Some Staples ran low or out since this list was built.")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});
