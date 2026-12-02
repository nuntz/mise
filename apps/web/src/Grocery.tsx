import {
  addedByHand,
  currentWeek,
  type GroceryAmount,
  type GroceryLine,
  type GroceryList,
  type Household,
  type HouseholdClock,
  type LocalDate,
  nextWeekStart,
  type QueuedChange,
  type StoreSection,
  type TickQueue,
} from "@mise/domain";
import { createEffect, createMemo, createSignal, createUniqueId, For, type JSX, on, onCleanup, Show } from "solid-js";
import type { MiseClient } from "./client";
import { shortDate } from "./dates";
import { keepFresh } from "./fresh";
import { Icon } from "./icons";
import { type MessageKey, t } from "./messages";
import { NeedsConnection } from "./NeedsConnection";
import { savedGroceryList } from "./offline";
import { Sheet } from "./Sheet";

type GroceryHousehold = HouseholdClock & Pick<Household, "locale" | "storeSections">;

/** What This Week's messages say on Next Week. */
const NEXT_WEEK = {
  "grocery.notSaved": "grocery.notSavedNext",
  "grocery.none": "grocery.noneNext",
  "grocery.nothingToBuy": "grocery.nothingToBuyNext",
} as const satisfies Partial<Record<MessageKey, MessageKey>>;

/**
 * The Week's Grocery List, by Store Section in walking order, with Have Ticks, the Staples due to be
 * bought and lines added by hand. Ticks and added lines go through `queue`, so they work offline;
 * the changes still `pending` show on the list as made.
 */
export function GroceryPage(props: {
  client: MiseClient;
  household: GroceryHousehold;
  queue: TickQueue;
  pending: readonly QueuedChange[];
  online: boolean;
  onWeek: () => void;
  /** Told the start of the Week shown. */
  onWeekShown?: (start: LocalDate) => void;
}) {
  const [next, setNext] = createSignal(false);
  const [error, setError] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const weekShown = (): LocalDate => {
    const current = currentWeek(new Date(), props.household);
    return next() ? nextWeekStart(current) : current.startDate;
  };
  // Undefined until loaded; null while the Week has no Grocery List. The one saved on this device
  // shows until the household answers, or for as long as it can't be reached.
  const [list, setList] = createSignal<GroceryList | null | undefined>(savedGroceryList(weekShown()));
  createEffect(() => props.onWeekShown?.(weekShown()));
  /** Waiting for the household's list, with none kept on this device to show meanwhile. */
  const loading = () => list() === undefined && props.online;
  /** The message `key` as This Week says it, or as Next Week does. */
  const weekMessage = (key: keyof typeof NEXT_WEEK) => t(next() ? NEXT_WEEK[key] : key);

  // The list says whether the plan, its Recipes or the Household's Store Sections changed under it.
  const refetch = keepFresh(
    props.client,
    ["grocery", "plan", "recipes", "household"],
    () => props.client.call("get_grocery_list", { date: weekShown() }),
    (result) => {
      setError(!result.ok);
      if (result.ok) setList(result.value);
    },
    // Offline, the saved list stands; reconnecting fetches it again.
    () => setError(props.online),
  );

  const show = (showNext: boolean) => {
    setNext(showNext);
    setList(savedGroceryList(weekShown()));
    letFocusBe();
    void refetch();
  };

  /** Runs a tool call, and says whether it worked; on success the change notice refetches the list. */
  const run = async (call: () => Promise<{ ok: boolean }>) => {
    setBusy(true);
    try {
      const { ok } = await call();
      setError(!ok);
      return ok;
    } catch {
      setError(true);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const build = () => run(() => props.client.call("build_grocery_list", { date: weekShown() }));

  /** The lines shown, in order down the list. */
  const lines = () => list()?.sections.flatMap((group) => group.lines) ?? [];
  // A line removed from the keyboard takes the focus with it, so the line after it, or before it, takes it
  // once the list shows the line gone. The list is drawn afresh then, so it is found by its id; with no line
  // left, the Add a line drawn in its place takes it. Answered late, the remove may find the person moved
  // on: moving the focus, or the Week, lets the focus be.
  const [refocus, setRefocus] = createSignal<{ gone: number; to?: number }>();
  const focusOn = createMemo(() => {
    const after = refocus();
    return after && !lines().some((line) => line.id === after.gone) ? after.to : undefined;
  });
  // A line drawn afresh drops the focus to the page without moving it, so this hears only a move.
  const letFocusBe = () => setRefocus(undefined);
  document.addEventListener("focusin", letFocusBe);
  onCleanup(() => document.removeEventListener("focusin", letFocusBe));
  const remove = async (line: GroceryLine, hadFocus: boolean) => {
    const at = lines().findIndex((each) => each.id === line.id);
    const next = lines()[at + 1] ?? lines()[at - 1];
    if (hadFocus) setRefocus({ gone: line.id, to: next?.id });
    const removed = await run(() => props.client.call("remove_grocery_line", { line: line.id }));
    if (!removed && refocus()?.gone === line.id) letFocusBe();
    return removed;
  };

  // Whether Add a line's sheet is open, as the progress bar's "+" opens it, or a list built empty's Add a line.
  const [adding, setAdding] = createSignal(false);
  // The Add a line in view, the empty state's or the progress bar's, whichever was drawn last: the sheet gives
  // the focus back to the one that opened it, and to this one if that is gone, as a first line added replaces
  // the empty state.
  let addLine: HTMLButtonElement | undefined;
  const setAddLine = (button: HTMLButtonElement) => {
    addLine = button;
  };
  const closeAdding = () => {
    setAdding(false);
    if (document.activeElement === document.body && addLine?.isConnected) addLine.focus();
  };
  // The only line removed from the keyboard, gone from the list: no line is left to take the focus.
  createEffect(() => {
    const after = refocus();
    if (!after || after.to !== undefined || lines().some((line) => line.id === after.gone)) return;
    setRefocus(undefined);
    if (addLine?.isConnected) addLine.focus();
  });
  // Read again whenever the queue changes, as it does when Mise answers an add.
  const [queueChanged, setQueueChanged] = createSignal(undefined, { equals: false });
  onCleanup(props.queue.subscribe(() => setQueueChanged()));
  /** The Store Section the line added under `key` is in, as the list names it, once Mise has answered the add. */
  const addedTo = (key: string) => {
    queueChanged();
    const line = props.queue.added(key);
    if (line === undefined) return undefined;
    const group = list()?.sections.find((section) => section.lines.some((each) => each.id === line));
    return group && sectionName(group.section);
  };
  // Whether the walking order is open, under Change the walking order where the list ends.
  const [reordering, setReordering] = createSignal(false);
  // Why Build, on a Week with no list, can't work: shown under it while offline.
  const reasonId = createUniqueId();
  const offlineReason = () => (props.online ? undefined : reasonId);
  /** Every line shown, as its ticks waiting to sync leave it, those added offline included. */
  const counts = (shown: GroceryList) => {
    const lines = [
      ...shown.sections.flatMap((group) => group.lines.map((line) => withPendingTick(line, props.pending))),
      ...(addedOffline(props.pending, shown.startDate) || []),
    ];
    return { total: lines.length, done: lines.filter((line) => line.have).length };
  };

  return (
    <section class="screen" aria-labelledby="grocery-title">
      {/* Which Week's list this is, and nothing else, so the list starts high on the screen: the progress
          bar counts the lines, and the list's other controls sit where they're used. */}
      <header class="page-header">
        <div class="page-heading">
          <p class="overline">{t("grocery.overline")}</p>
          <h1 id="grocery-title">{t("grocery.weekOf", { date: shortDate(weekShown(), props.household.locale) })}</h1>
        </div>
        <div class="segmented">
          <button type="button" aria-pressed={!next()} onClick={() => show(false)}>
            {t("week.this")}
          </button>
          <button type="button" aria-pressed={next()} onClick={() => show(true)}>
            {t("week.next")}
          </button>
        </div>
      </header>
      <Show when={error()}>
        <p class="banner banner-warn" role="alert">
          {t("app.error")}
        </p>
      </Show>
      <Show when={list() === undefined}>
        <Show when={loading()} fallback={<p class="empty">{weekMessage("grocery.notSaved")}</p>}>
          <GroceryLoading />
        </Show>
      </Show>
      <Show when={list() === null}>
        <NoLines title={weekMessage("grocery.none")} review={t("grocery.noneReview")} onWeek={props.onWeek}>
          <p>{t("grocery.emptyBody")}</p>
          <div class="control">
            <button
              type="button"
              class="button-primary"
              disabled={busy() || !props.online}
              aria-describedby={offlineReason()}
              onClick={build}
            >
              {t("grocery.build")}
            </button>
            <NeedsConnection id={reasonId} online={props.online} />
          </div>
        </NoLines>
      </Show>
      <Show when={list()}>
        {(shown) => (
          <>
            <Show when={shown().planChanged || shown().staplesChanged}>
              <ChangeNotice list={shown()} online={props.online} busy={busy()} onRebuild={build} />
            </Show>
            <div>
              {/* Built with nothing on it, and nothing added offline: laid out as a Week with no list. */}
              <Show when={counts(shown()).total === 0}>
                <NoLines
                  title={weekMessage("grocery.nothingToBuy")}
                  review={t("grocery.nothingToBuyReview")}
                  onWeek={props.onWeek}
                >
                  <button type="button" class="button-primary" ref={setAddLine} onClick={() => setAdding(true)}>
                    {t("grocery.addLine")}
                  </button>
                </NoLines>
              </Show>
              <For each={shown().sections}>
                {(group) => (
                  <section class="store-section" aria-label={sectionName(group.section)}>
                    <div class="section-head">
                      <h2>{sectionName(group.section)}</h2>
                      <LeftChip
                        count={group.lines.filter((line) => !withPendingTick(line, props.pending).have).length}
                      />
                    </div>
                    {/* Once for Other's Unresolved lines, not on each of them. */}
                    <Show when={group.lines.some(isUnresolved)}>
                      <p class="meta">{t("grocery.unresolvedLines")}</p>
                    </Show>
                    <ul class="tick-list">
                      <For each={group.lines}>
                        {(line) => (
                          <LineView
                            line={withPendingTick(line, props.pending)}
                            pending={hasPendingTick(line, props.pending)}
                            locale={props.household.locale}
                            online={props.online}
                            focus={focusOn() === line.id}
                            onFocused={() => setRefocus(undefined)}
                            onTick={(have) => props.queue.tick(line.id, have)}
                            onRemove={(hadFocus) => remove(line, hadFocus)}
                          />
                        )}
                      </For>
                    </ul>
                  </section>
                )}
              </For>
              <Show when={addedOffline(props.pending, shown().startDate)}>
                {(added) => (
                  <section class="store-section" aria-label={t("offline.waiting")}>
                    <div class="section-head">
                      <h2>{t("offline.waiting")}</h2>
                    </div>
                    <ul class="tick-list">
                      <For each={added()}>
                        {(line) => (
                          <li class="tick-row">
                            <label>
                              <span class="tick tick-pending">
                                <input
                                  type="checkbox"
                                  checked={line.have}
                                  onChange={(event) => props.queue.tickAdded(line.key, event.currentTarget.checked)}
                                />
                                <Icon name="clock" class="icon-pending" />
                              </span>
                              <span class="qty" />
                              <span class="item-name">{line.text}</span>
                            </label>
                          </li>
                        )}
                      </For>
                    </ul>
                  </section>
                )}
              </Show>
            </div>
            {/* With nothing on the list there are no Store Sections to order, and nothing to count. */}
            <Show when={counts(shown()).total > 0}>
              {/* Where the list ends, after its Store Sections: the walking order opens in place under it.
                  Opened from the foot of the list, it would open out of sight under the progress bar, so it is
                  brought up into view with the button over it; the focus stays on the button. */}
              <button
                type="button"
                class="button-link walking-order-toggle"
                aria-expanded={reordering()}
                onClick={(event) => {
                  const open = !reordering();
                  setReordering(open);
                  if (open) event.currentTarget.scrollIntoView?.({ block: "start" });
                }}
              >
                {t("grocery.changeWalkingOrder")}
              </button>
              <Show when={reordering()}>
                <WalkingOrder
                  client={props.client}
                  sections={props.household.storeSections}
                  online={props.online}
                  onFailed={setError}
                />
              </Show>
              <Progress count={counts(shown())} addRef={setAddLine} onAdd={() => setAdding(true)} />
            </Show>
            <Show when={adding()}>
              <AddLineSheet
                online={props.online}
                onAdd={(text) => props.queue.add(shown().startDate, text)}
                addedTo={addedTo}
                onClose={closeAdding}
              />
            </Show>
          </>
        )}
      </Show>
    </section>
  );
}

/**
 * What changed under the list since it was built, with Rebuild beside it: a status, as it says how the list
 * stands rather than that something failed. Its Rebuild is the banner's outline, never the screen's
 * primary, disabled while a build runs (`busy`) and, with its reason under it, offline.
 */
function ChangeNotice(props: { list: GroceryList; online: boolean; busy: boolean; onRebuild: () => void }) {
  const reasonId = createUniqueId();
  const sentence = () =>
    props.list.planChanged
      ? t(props.list.staplesChanged ? "grocery.planAndStaplesChanged" : "grocery.planChanged")
      : t("grocery.staplesChanged");
  return (
    <div class="banner banner-amber" role="status">
      <p>{sentence()}</p>
      <div class="control">
        <button
          type="button"
          disabled={props.busy || !props.online}
          aria-describedby={props.online ? undefined : reasonId}
          onClick={() => props.onRebuild()}
        >
          {t("grocery.rebuild")}
        </button>
        <NeedsConnection id={reasonId} online={props.online} />
      </div>
    </div>
  );
}

/**
 * How many lines are left to get, then how many of all the lines are ticked, kept in view at the bottom while
 * shopping. A Have Tick marks a line had, at home or in the basket, so the words say neither. Once every line
 * is ticked, a leaf check and "Nothing left to get" say the shop is done. Add a line sits at its end under the
 * thumb: the screen's one primary, an icon in the primary's fill as the Week's Cook is.
 */
function Progress(props: {
  count: { done: number; total: number };
  addRef: (button: HTMLButtonElement) => void;
  onAdd: () => void;
}) {
  const percent = () => (props.count.total ? (props.count.done / props.count.total) * 100 : 0);
  const left = () => props.count.total - props.count.done;
  return (
    <div class="progress">
      <p class="progress-label">
        <Show
          when={left() > 0}
          fallback={
            <span class="progress-done">
              <Icon name="check" />
              {t("grocery.nothingLeft")}
            </span>
          }
        >
          <span>{t("grocery.left", { count: String(left()) })}</span>
        </Show>
        <span>{t("grocery.progress", { done: String(props.count.done), total: String(props.count.total) })}</span>
      </p>
      <div
        class="bar"
        role="progressbar"
        aria-label={t("grocery.progressLabel")}
        aria-valuemin={0}
        aria-valuemax={props.count.total}
        aria-valuenow={props.count.done}
      >
        {/* The one inline style: a width that is data, not design. */}
        <div style={{ width: `${percent()}%` }} />
      </div>
      <button
        type="button"
        ref={props.addRef}
        class="icon-button icon-button-primary"
        aria-label={t("grocery.addLine")}
        onClick={() => props.onAdd()}
      >
        <Icon name="plus" />
      </button>
    </div>
  );
}

/**
 * A Store Section's lines left to get, counting ticks waiting to sync; once none are, a leaf check, named
 * "Nothing left to get" for whoever can't see it.
 */
function LeftChip(props: { count: number }) {
  return (
    <Show
      when={props.count > 0}
      fallback={
        <span class="chip chip-leaf">
          <Icon name="check" size={16} />
          <span class="visually-hidden">{t("grocery.nothingLeft")}</span>
        </span>
      }
    >
      <span class="chip">{props.count}</span>
    </Show>
  );
}

/**
 * A Week whose list shows no lines, built or not: a basket over what that means for the Week, the action
 * that fills it (`children`), and the Week to review.
 */
function NoLines(props: { title: string; review: string; onWeek: () => void; children: JSX.Element }) {
  return (
    <div class="empty">
      <Icon name="basket" />
      <p class="empty-title">{props.title}</p>
      {props.children}
      <button type="button" class="button-link" onClick={() => props.onWeek()}>
        {props.review}
      </button>
    </div>
  );
}

/**
 * The list's shape in still blocks while it loads, under a header that holds nothing that waits for the
 * list: each line with what it's for under its name.
 */
function GroceryLoading() {
  return (
    <div aria-busy="true">
      <p class="visually-hidden">{t("grocery.loading")}</p>
      <For each={[4, 3, 1, 2]}>
        {(rows) => (
          <div aria-hidden="true">
            <div class="section-head">
              <span class="skeleton sk-section" />
            </div>
            <div class="tick-list">
              <For each={Array.from({ length: rows })}>
                {() => (
                  <div class="tick-row">
                    <span class="skeleton sk-tick" />
                    <span class="skeleton sk-qty" />
                    <span class="skeleton sk-item" />
                    <span class="skeleton sk-details" />
                  </div>
                )}
              </For>
            </div>
          </div>
        )}
      </For>
    </div>
  );
}

/**
 * A line, ticked by a tap anywhere on it: its label holds what it's for and its chip too. The box is named
 * by the quantity and name alone, and described by the rest. A line added by hand has a remove at its end,
 * outside the label so pressing it never ticks the line; `onRemove` is told whether the remove had the
 * focus, and says whether the line went. With `focus`, its tick takes the focus.
 */
function LineView(props: {
  line: GroceryLine;
  pending: boolean;
  locale: string;
  online: boolean;
  focus: boolean;
  onFocused: () => void;
  onTick: (have: boolean) => void;
  onRemove: (hadFocus: boolean) => Promise<boolean>;
}) {
  const qtyId = createUniqueId();
  const nameId = createUniqueId();
  const pendingId = createUniqueId();
  const detailsId = createUniqueId();
  const reasonId = createUniqueId();
  let box!: HTMLInputElement;
  createEffect(() => {
    if (!props.focus) return;
    box.focus();
    props.onFocused();
  });
  // A second press while the first is sent, or once it worked, would remove a line already gone.
  let removing = false;
  const remove = async (event: MouseEvent & { currentTarget: HTMLButtonElement }) => {
    if (removing) return;
    removing = true;
    removing = await props.onRemove(event.currentTarget === document.activeElement);
  };
  const amounts = () => props.line.amounts.map((amount) => amountText(amount, props.locale)).join(" + ");
  const recipes = () =>
    new Intl.ListFormat(props.locale, { type: "conjunction" }).format(props.line.recipes.map((recipe) => recipe.title));
  return (
    <li class="tick-row">
      <label>
        <span class={props.pending ? "tick tick-pending" : "tick"}>
          <input
            ref={box}
            type="checkbox"
            checked={props.line.have}
            aria-labelledby={`${qtyId} ${nameId}`}
            aria-describedby={props.pending ? `${pendingId} ${detailsId}` : detailsId}
            // Set to what the box now shows; the queue stamps it with the time.
            onChange={(event) => props.onTick(event.currentTarget.checked)}
          />
          <Icon name="check" class="icon-check" />
          <Icon name="clock" class="icon-pending" />
          {/* The clock's words, for whoever can't see it. */}
          <Show when={props.pending}>
            <span id={pendingId} class="visually-hidden">
              {t("offline.waiting")}
            </span>
          </Show>
        </span>
        <span class="qty" id={qtyId}>
          {amounts()}
        </span>{" "}
        <span class="item-name" id={nameId}>
          {props.line.name}
          <Show when={props.line.unmeasured}>
            {" "}
            <span class="line-meta">{amounts() ? t("grocery.andSome") : t("grocery.some")}</span>
          </Show>
        </span>
        <span class="tick-details" id={detailsId}>
          <Show when={props.line.recipes.length > 0}>
            <span class="line-meta">{t("grocery.for", { recipes: recipes() })}</span>
          </Show>
          <Show when={isUnresolved(props.line)}>
            {/* Unseen between the stacked notes, but heard: "For Dal Unresolved", not "For DalUnresolved". */}{" "}
            <span class="chip chip-amber">{t("recipe.unresolved")}</span>
          </Show>
          <Show when={props.line.origin === "staple"}>
            <span class="chip">{t("grocery.staple")}</span>
          </Show>
        </span>
      </label>
      <Show when={addedByHand(props.line)}>
        {/* A line added by hand has no notes, so its notes row says why its remove can't work. */}
        <NeedsConnection id={reasonId} online={props.online} />
        <button
          type="button"
          class="icon-button line-remove"
          disabled={!props.online}
          aria-describedby={props.online ? undefined : reasonId}
          aria-label={t("grocery.remove", { text: props.line.name })}
          onClick={(event) => void remove(event)}
        >
          <Icon name="close" />
        </button>
      </Show>
    </li>
  );
}

/** A line from an Unresolved Ingredient: as its Recipe writes it, since Mise can't scale it (ADR 0015). */
function isUnresolved(line: GroceryLine): boolean {
  return line.origin === "recipe" && line.item === null;
}

/** Whether a tick of the line is waiting to sync. */
function hasPendingTick(line: GroceryLine, pending: readonly QueuedChange[]): boolean {
  return pending.some((change) => change.kind === "tick" && change.line === line.id);
}

/** The line as its latest tick not yet sent leaves it. */
function withPendingTick(line: GroceryLine, pending: readonly QueuedChange[]): GroceryLine {
  let have = line.have;
  for (const change of pending) if (change.kind === "tick" && change.line === line.id) have = change.have;
  return have === line.have ? line : { ...line, have };
}

/** The lines added to the Week of `startDate` and not sent yet, each as its latest tick leaves it; false if none. */
function addedOffline(pending: readonly QueuedChange[], startDate: LocalDate) {
  const added = pending.flatMap((change) =>
    change.kind === "add" && change.date === startDate ? [{ key: change.key, text: change.text, have: false }] : [],
  );
  for (const change of pending) {
    if (change.kind !== "tickAdded") continue;
    const line = added.find((each) => each.key === change.key);
    if (line) line.have = change.have;
  }
  return added.length > 0 && added;
}

export function amountText({ amount, unit }: GroceryAmount, locale: string): string {
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const value =
    amount.min === amount.max ? number.format(amount.min) : `${number.format(amount.min)}–${number.format(amount.max)}`;
  return unit === null ? value : `${value} ${unit.replace("_", " ")}`;
}

function sectionName(section: StoreSection | "other"): string {
  return section === "other" ? t("grocery.other") : t(`section.${section}`);
}

/**
 * Add a line: a sheet that adds one line after another, each queued like a tick, so it can be added offline.
 * Its title names its field. Adding empties the field and keeps the focus in it for the next; Close or
 * Escape closes it, and the sheet gives the focus back to the "+" that opened it. Under the field, a status
 * says what became of the last line added: added, then the Store Section it went in once Mise answers; added
 * offline, that it goes in one when the connection comes back, until Mise answers it. `onAdd` returns the key
 * it is queued under, and `addedTo` the section the line added under a key is in, once Mise has answered.
 */
function AddLineSheet(props: {
  online: boolean;
  onAdd: (text: string) => string;
  addedTo: (key: string) => string | undefined;
  onClose: () => void;
}) {
  const [text, setText] = createSignal("");
  // The last line added, and whether it was queued offline then: the status says what was true as it was added.
  const [last, setLast] = createSignal<{ text: string; key: string; offline: boolean }>();
  let field: HTMLInputElement | undefined;

  const add = (event: SubmitEvent) => {
    event.preventDefault();
    // Pressing Add takes the focus; the next line is typed in the field.
    field?.focus();
    const line = text().trim();
    if (!line) return;
    setLast({ text: line, key: props.onAdd(line), offline: !props.online });
    setText("");
  };

  const status = () => {
    const added = last();
    if (!added) return "";
    const section = props.addedTo(added.key);
    if (section) return t("grocery.addedTo", { text: added.text, section });
    return t(added.offline ? "grocery.addedOffline" : "grocery.added", { text: added.text });
  };

  const titleId = createUniqueId();
  return (
    <Sheet labelledBy={titleId} onEscape={() => props.onClose()}>
      <div class="sheet-header">
        <div class="page-heading">
          <h2 id={titleId} class="dish-title">
            {t("grocery.addLine")}
          </h2>
        </div>
        <button type="button" class="icon-button" aria-label={t("slot.close")} onClick={() => props.onClose()}>
          <Icon name="close" />
        </button>
      </div>
      <form class="sheet-body" onSubmit={add}>
        <div class="field-status">
          {/* Focused on opening, on a touch screen too: typing a line is all the sheet is for. */}
          <input
            ref={field}
            autofocus
            aria-labelledby={titleId}
            value={text()}
            onInput={(event) => setText(event.currentTarget.value)}
            maxLength={200}
          />
          <p class="meta" role="status">
            {status()}
          </p>
        </div>
        <button type="submit" class="button-primary">
          {t("grocery.add")}
        </button>
      </form>
    </Sheet>
  );
}

/**
 * The Household's Store Sections in the order it walks its store, each movable up or down. A move shows
 * the order the household answered with at once, so the next builds on it, and a press while one is sent
 * does nothing; `onFailed` is told whether it failed. Moving a row drops the focus to the page, so an
 * arrow that had it gives it back to the section moved: the same arrow, or the other once that one can go
 * no further.
 */
function WalkingOrder(props: {
  client: MiseClient;
  sections: StoreSection[];
  online: boolean;
  onFailed: (failed: boolean) => void;
}) {
  // Moving a section needs the household: offline, one line under the hint says so for every move.
  const reasonId = createUniqueId();
  const [moving, setMoving] = createSignal(false);
  // The order the last move answered with, until the Household's own changes and catches up with it.
  const [moved, setMoved] = createSignal<StoreSection[]>();
  createEffect(
    on(
      () => props.sections,
      () => setMoved(undefined),
      { defer: true },
    ),
  );
  const sections = () => moved() ?? props.sections;
  // Each section's arrows, up then down, to give the focus back to after a move.
  const arrows = new Map<StoreSection, HTMLButtonElement[]>();
  const arrow = (section: StoreSection, which: 0 | 1) => (button: HTMLButtonElement) => {
    const pair = arrows.get(section) ?? [];
    pair[which] = button;
    arrows.set(section, pair);
  };
  const move = async (event: MouseEvent & { currentTarget: HTMLButtonElement }, index: number, by: -1 | 1) => {
    // Not disabled while a move is sent, which would drop the focus as soon as it was pressed.
    if (moving()) return;
    const hadFocus = event.currentTarget === document.activeElement;
    const order = [...sections()];
    const [section] = order.splice(index, 1) as [StoreSection];
    order.splice(index + by, 0, section);
    // Answered late, the move may find the person moved on: moving the focus meanwhile lets it be. The rows
    // drawn in the new order drop the focus to the page without moving it, so this hears only a move.
    let movedOn = false;
    const moveOn = () => {
      movedOn = true;
    };
    document.addEventListener("focusin", moveOn);
    setMoving(true);
    try {
      const result = await props.client.call("set_store_section_order", { sections: order });
      props.onFailed(!result.ok);
      if (result.ok) setMoved(result.value);
    } catch {
      props.onFailed(true);
    } finally {
      setMoving(false);
      document.removeEventListener("focusin", moveOn);
    }
    if (!hadFocus || movedOn) return;
    const [up, down] = arrows.get(section) ?? [];
    const [pressed, other] = by < 0 ? [up, down] : [down, up];
    (pressed?.disabled ? other : pressed)?.focus();
  };

  return (
    <section class="slot-form stack" aria-labelledby="walking-order">
      <h2 id="walking-order">{t("grocery.walkingOrder")}</h2>
      <p class="meta">{t("grocery.walkingOrderHint")}</p>
      <NeedsConnection id={reasonId} online={props.online} />
      <ol class="rows">
        <For each={sections()}>
          {(section, index) => (
            <li>
              <span class="row-body">
                <span class="row-title">{sectionName(section)}</span>
              </span>
              <div class="row-end">
                <button
                  ref={arrow(section, 0)}
                  type="button"
                  class="icon-button"
                  disabled={index() === 0 || !props.online}
                  aria-describedby={props.online ? undefined : reasonId}
                  aria-label={t("grocery.moveUp", { section: sectionName(section) })}
                  onClick={(event) => void move(event, index(), -1)}
                >
                  <Icon name="arrowUp" />
                </button>
                <button
                  ref={arrow(section, 1)}
                  type="button"
                  class="icon-button"
                  disabled={index() === sections().length - 1 || !props.online}
                  aria-describedby={props.online ? undefined : reasonId}
                  aria-label={t("grocery.moveDown", { section: sectionName(section) })}
                  onClick={(event) => void move(event, index(), 1)}
                >
                  <Icon name="arrowDown" />
                </button>
              </div>
            </li>
          )}
        </For>
      </ol>
    </section>
  );
}
