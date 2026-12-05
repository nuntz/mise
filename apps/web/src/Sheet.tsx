import { type JSX, onCleanup, onMount } from "solid-js";

/**
 * A sheet over the page that holds the focus until it closes: a modal dialog, labelled by the
 * element with id `labelledBy`, that focuses on opening the control marked `autofocus`, if it was
 * opened for one; else its first field, or itself when `focusField` is false or the screen is touched
 * by a finger, where a focused field brings up a keyboard over what the sheet opened to show. Escape calls `onEscape`; Tab and Shift+Tab go round its controls,
 * not out to the page under it. Closed, it gives the focus back to the control that opened it.
 */
export function Sheet(props: {
  labelledBy: string;
  onEscape: () => void;
  class?: string;
  focusField?: boolean;
  children: JSX.Element;
}) {
  // The control that opened it, which takes the focus back once it closes, if it's still there and the
  // focus was the sheet's; never a field on a touch screen, where it would bring up the keyboard.
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
  let shown: HTMLElement | undefined;
  onCleanup(() => {
    const now = document.activeElement;
    const focusWasSheets = now === null || now === document.body || (shown?.contains(now) ?? false);
    const wouldRaiseKeyboard = touch() && opener?.matches("input, select, textarea");
    if (focusWasSheets && !wouldRaiseKeyboard && opener?.isConnected) opener.focus();
  });

  const focusFirst = (sheet: HTMLElement) =>
    queueMicrotask(() =>
      (
        sheet.querySelector<HTMLElement>("[autofocus]") ??
        (props.focusField === false || touch() ? sheet : sheet.querySelector<HTMLElement>("input, select, textarea"))
      )?.focus(),
    );

  return (
    <div class="sheet-backdrop">
      <div
        class={props.class ? `sheet ${props.class}` : "sheet"}
        role="dialog"
        aria-modal="true"
        aria-labelledby={props.labelledBy}
        tabIndex={-1}
        ref={(sheet) => {
          shown = sheet;
          focusFirst(sheet);
        }}
        onKeyDown={(event) => {
          // A sheet over a sheet, such as a refusal over the Slot form, answers its own keys.
          if (event.key === "Escape" || event.key === "Tab") event.stopPropagation();
          if (event.key === "Escape") props.onEscape();
          if (event.key === "Tab") keepFocusIn(event.currentTarget, event);
        }}
      >
        {props.children}
      </div>
    </div>
  );
}

/**
 * A sheet's main actions, held in view at its bottom edge while a long sheet scrolls under it. The sheet
 * keeps its height as `--sheet-foot-height`, so that a field focused in the body, such as a refusal's
 * reason, scrolls into view clear of it, whether it is one row high or a row and its primary.
 */
export function SheetFoot(props: { children: JSX.Element }) {
  return (
    <div
      class="sheet-foot"
      ref={(foot) => keepHeight(foot, () => foot.closest<HTMLElement>(".sheet"), "--sheet-foot-height")}
    >
      {props.children}
    </div>
  );
}

/**
 * A page form's save and Cancel, held in view at the bottom edge, above the nav, while a long form
 * scrolls under them, as a sheet's foot is. The page keeps its height as `--form-foot-height`, so that a
 * field focused under it scrolls into view clear of it.
 */
export function FormFoot(props: { children: JSX.Element }) {
  return (
    <div class="form-foot" ref={(foot) => keepHeight(foot, () => document.documentElement, "--form-foot-height")}>
      {props.children}
    </div>
  );
}

/**
 * The feet shown on each holder, by property, with their heights: two forms can hold their feet on the
 * page at once (two Drafts in edit on Review), so one leaving keeps another's height rather than none.
 */
const shownFeet = new WeakMap<HTMLElement, Map<string, Map<HTMLElement, number>>>();

/** Keeps `foot`'s height on the element `holder` finds once it's mounted, as the property `name`, while it's shown. */
function keepHeight(foot: HTMLElement, holder: () => HTMLElement | null, name: string) {
  onMount(() => {
    const target = holder();
    if (!target || typeof ResizeObserver === "undefined") return;
    const byName = shownFeet.get(target) ?? new Map<string, Map<HTMLElement, number>>();
    shownFeet.set(target, byName);
    const shown = byName.get(name) ?? new Map<HTMLElement, number>();
    byName.set(name, shown);
    const observer = new ResizeObserver(([entry]) => {
      const height = entry?.borderBoxSize?.[0]?.blockSize ?? foot.offsetHeight;
      shown.set(foot, height);
      target.style.setProperty(name, `${height}px`);
    });
    observer.observe(foot);
    onCleanup(() => {
      observer.disconnect();
      shown.delete(foot);
      const other = [...shown.values()].at(-1);
      if (other === undefined) target.style.removeProperty(name);
      else target.style.setProperty(name, `${other}px`);
    });
  });
}

/** Whether the screen is touched by a finger, where focusing a field brings up the keyboard. */
export function touch() {
  return window.matchMedia?.("(pointer: coarse)").matches ?? false;
}

function keepFocusIn(sheet: HTMLElement, event: KeyboardEvent) {
  const controls = [...sheet.querySelectorAll<HTMLElement>("input, select, textarea, button:not(:disabled)")];
  const [first, last] = [controls[0], controls.at(-1)];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first?.focus();
  }
}
