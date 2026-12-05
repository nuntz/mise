import { render, screen, waitFor, within } from "@solidjs/testing-library";
import userEvent from "@testing-library/user-event";
import { createSignal, Show } from "solid-js";
import { afterEach, expect, onTestFinished, test } from "vitest";
import { FormFoot, Sheet, SheetFoot } from "../src/Sheet";

afterEach(() => {
  Reflect.deleteProperty(window, "matchMedia");
});

function search() {
  return (
    <Sheet labelledBy="title" onEscape={() => {}}>
      <h2 id="title">Find</h2>
      <input aria-label="Search" />
    </Sheet>
  );
}

test("a sheet opens on its first field", async () => {
  render(search);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Search" })));
});

test("a sheet whose first field is a choice opens on it", async () => {
  render(() => (
    <Sheet labelledBy="title" onEscape={() => {}}>
      <h2 id="title">Change</h2>
      <select aria-label="What">
        <option>Recipe</option>
      </select>
      <input aria-label="Note" />
    </Sheet>
  ));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "What" })));
});

test("on a touch screen, every sheet opens on itself, not the keyboard", async () => {
  window.matchMedia = (query: string) => ({ matches: query === "(pointer: coarse)" }) as MediaQueryList;
  render(search);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("dialog", { name: "Find" })));
});

test("a sheet opened for one control opens on it, even where it would open on itself", async () => {
  render(() => (
    <Sheet labelledBy="title" onEscape={() => {}} focusField={false}>
      <h2 id="title">Pasta</h2>
      <input aria-label="Note" />
      <label>
        <input type="radio" name="rating" autofocus />
        Again
      </label>
    </Sheet>
  ));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("radio", { name: "Again" })));
});

test("a sheet that closes puts the focus back on the control that opened it, not the page", async () => {
  const [open, setOpen] = createSignal(false);
  render(() => (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Find
      </button>
      <Show when={open()}>
        <Sheet labelledBy="title" onEscape={() => setOpen(false)}>
          <h2 id="title">Find</h2>
          <button type="button" onClick={() => setOpen(false)}>
            Close
          </button>
        </Sheet>
      </Show>
    </>
  ));

  await userEvent.click(screen.getByRole("button", { name: "Find" }));
  await userEvent.click(await screen.findByRole("button", { name: "Close" }));

  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Find" })));
});

test("a sheet whose opener has gone leaves the focus where it is", async () => {
  const [open, setOpen] = createSignal(false);
  const [opener, setOpener] = createSignal(true);
  render(() => (
    <>
      <Show when={opener()}>
        <button type="button" onClick={() => setOpen(true)}>
          Revoke
        </button>
      </Show>
      <Show when={open()}>
        <Sheet labelledBy="title" onEscape={() => setOpen(false)}>
          <h2 id="title">Revoke it?</h2>
          <button
            type="button"
            onClick={() => {
              setOpener(false);
              setOpen(false);
            }}
          >
            Revoke
          </button>
        </Sheet>
      </Show>
    </>
  ));

  await userEvent.click(screen.getByRole("button", { name: "Revoke" }));
  await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Revoke" }));

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(document.body);
});

test("a field scrolled into view clears the sheet's foot, however tall the foot is", () => {
  // The foot as the browser lays it out, since the test's page lays nothing out.
  let resized: () => void = () => {};
  let height = 60;
  const original = Object.getOwnPropertyDescriptor(window, "ResizeObserver");
  onTestFinished(() => {
    if (original) Object.defineProperty(window, "ResizeObserver", original);
    else Reflect.deleteProperty(window, "ResizeObserver");
  });
  window.ResizeObserver = class {
    constructor(callback: ResizeObserverCallback) {
      resized = () => callback([{ borderBoxSize: [{ blockSize: height, inlineSize: 390 }] } as never], this as never);
    }
    observe() {
      resized();
    }
    unobserve() {}
    disconnect() {}
  } as never;
  render(() => (
    <Sheet labelledBy="title" onEscape={() => {}}>
      <h2 id="title">Not safe</h2>
      <input aria-label="Why" />
      <SheetFoot>
        <button type="button">Change it</button>
      </SheetFoot>
    </Sheet>
  ));
  const sheet = screen.getByRole("dialog", { name: "Not safe" });

  expect(sheet.style.getPropertyValue("--sheet-foot-height")).toBe("60px");
  height = 116;
  resized();
  expect(sheet.style.getPropertyValue("--sheet-foot-height")).toBe("116px");
});

test("a form's held foot leaving keeps the height of one still shown, as with two Drafts in edit on Review", () => {
  // Each foot as the browser lays it out, 72px high, since the test's page lays nothing out.
  const original = Object.getOwnPropertyDescriptor(window, "ResizeObserver");
  onTestFinished(() => {
    if (original) Object.defineProperty(window, "ResizeObserver", original);
    else Reflect.deleteProperty(window, "ResizeObserver");
  });
  window.ResizeObserver = class {
    constructor(private callback: ResizeObserverCallback) {}
    observe() {
      this.callback([{ borderBoxSize: [{ blockSize: 72, inlineSize: 390 }] } as never], this as never);
    }
    unobserve() {}
    disconnect() {}
  } as never;
  const [first, setFirst] = createSignal(true);
  const { unmount } = render(() => (
    <>
      <Show when={first()}>
        <FormFoot>
          <button type="button">Save Recipe</button>
        </FormFoot>
      </Show>
      <FormFoot>
        <button type="button">Save Recipe</button>
      </FormFoot>
    </>
  ));
  const root = document.documentElement;
  expect(root.style.getPropertyValue("--form-foot-height")).toBe("72px");

  setFirst(false);
  expect(root.style.getPropertyValue("--form-foot-height")).toBe("72px");
  unmount();
  expect(root.style.getPropertyValue("--form-foot-height")).toBe("");
});
