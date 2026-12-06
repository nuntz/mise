import {
  type Allergen,
  type Course,
  type Ingredient,
  type Item,
  type ItemId,
  noIngredients,
  normaliseItemName,
  type Recipe,
  type RecipeAllergens,
  type RecipeId,
  type RecipeSummary,
  type Recurrence,
} from "@mise/domain";
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Match,
  on,
  onCleanup,
  onMount,
  Show,
  Switch,
} from "solid-js";
import { createConfirm } from "./ConfirmSheet";
import type { MiseClient } from "./client";
import { errorText } from "./errors";
import { FilePicker } from "./FilePicker";
import { keepFresh } from "./fresh";
import { Icon, PlateGlyph } from "./icons";
import { nameText, t } from "./messages";
import { NeedsConnection } from "./NeedsConnection";
import { lastRecipe, savedRecipe, saveRecipe } from "./offline";
import { createPlanWeeks, OnThePlan, PlanIt } from "./PlanIt";
import type { WeekHousehold } from "./Proposal";
import { ReadyMadeForm } from "./ReadyMadeForm";
import { RecipeForm } from "./RecipeForm";

type View =
  | { kind: "list" }
  | { kind: "recipe"; id: RecipeId; addIngredients?: boolean }
  | { kind: "new" }
  | { kind: "readyMade" }
  | { kind: "edit"; recipe: Recipe };

/**
 * Recipes: list and search them, view one, create and edit them. Opens on the list, or on the Recipe
 * `open`, going on to where its Ingredients are added when `addIngredients`.
 */
export function RecipesPage(props: {
  client: MiseClient;
  household: WeekHousehold;
  online: boolean;
  open?: RecipeId;
  addIngredients?: boolean;
  onCook: (recipe: RecipeId) => void;
  /** Opens Resolve Ingredients, at the Unresolved group `text` when given. */
  onResolve: (text?: string) => void;
  /** Opens Review at the Draft `draft`, where it is accepted. */
  onReview: (draft: RecipeId) => void;
  /** Opens Household → Import. */
  onImport: () => void;
  /** Opens This Week, or Next Week when `next`. */
  onWeek: (next: boolean) => void;
  /** Told the Recipe whose page shows, or none, as that changes: the chat says it was opened there. */
  onRecipeShown?: (id: RecipeId | undefined) => void;
}) {
  const [view, setView] = createSignal<View>(
    props.open ? { kind: "recipe", id: props.open, addIngredients: props.addIngredients } : { kind: "list" },
  );
  // Where the list was scrolled when a Recipe or form took its place, for coming back to.
  let listScroll = 0;
  // To a Recipe or form, keeping where the list was scrolled when it's the list that's left.
  const go = (to: View) => {
    if (view().kind === "list") listScroll = window.scrollY;
    setView(to);
  };
  createEffect(() => {
    const shown = view();
    props.onRecipeShown?.(shown.kind === "recipe" ? shown.id : undefined);
  });
  // Left for another screen, it shows none: coming back must not name the last one before it says.
  onCleanup(() => props.onRecipeShown?.(undefined));
  const list = () => {
    setView({ kind: "list" });
    window.scrollTo?.({ top: listScroll });
  };
  const show = (recipe: { id: RecipeId }) => go({ kind: "recipe", id: recipe.id });
  // The list, from the first time it shows: a Recipe opened straight away loads none until All Recipes.
  const listed = createMemo((was: boolean) => was || view().kind === "list", false);
  // Gone from the kept list at once, before it loads again.
  const [deleted, setDeleted] = createSignal<ReadonlySet<RecipeId>>(new Set());

  return (
    <section class="screen">
      <Switch>
        <Match when={view().kind === "readyMade"}>
          <BackLink onBack={list} />
          <h1>{t("recipes.newReadyMade")}</h1>
          <ReadyMadeForm client={props.client} online={props.online} onSaved={show} onCancel={list} />
        </Match>
        <Match when={view().kind === "new"}>
          <BackLink onBack={list} />
          <h1>{t("recipes.new")}</h1>
          <RecipeForm client={props.client} online={props.online} onSaved={show} onCancel={list} />
        </Match>
        <Match when={narrow(view(), "edit")}>
          {(edit) => (
            <RecipeEdit
              client={props.client}
              online={props.online}
              recipe={edit().recipe}
              onSaved={show}
              onDeleted={() => {
                setDeleted((gone) => new Set(gone).add(edit().recipe.id));
                list();
              }}
            />
          )}
        </Match>
        <Match when={narrow(view(), "recipe")}>
          {(open) => (
            <RecipeDetail
              client={props.client}
              household={props.household}
              online={props.online}
              id={open().id}
              addIngredients={open().addIngredients}
              onBack={list}
              onCook={props.onCook}
              onResolve={props.onResolve}
              onReview={props.onReview}
              onWeek={props.onWeek}
              onEdit={(recipe) => go({ kind: "edit", recipe })}
            />
          )}
        </Match>
      </Switch>
      {/* Hidden, not left, while a Recipe or form shows: All Recipes comes back to the list as it was, its
          search and Recipes with it, and to where it was scrolled. */}
      <Show when={listed()}>
        <div class="screen" hidden={view().kind !== "list"}>
          <RecipeList
            client={props.client}
            online={props.online}
            shown={view().kind === "list"}
            deleted={deleted()}
            onOpen={show}
            onNew={() => go({ kind: "new" })}
            onNewReadyMade={() => go({ kind: "readyMade" })}
            onImport={props.onImport}
          />
        </div>
      </Show>
    </section>
  );
}

/** All Recipes, at the top of a Recipe's page or form: it leaves without saving, as a form's Cancel does. */
function BackLink(props: { onBack: () => void }) {
  return (
    <button type="button" class="button-link back" onClick={() => props.onBack()}>
      <Icon name="chevronLeft" />
      {t("recipe.back")}
    </button>
  );
}

function narrow<K extends View["kind"]>(view: View, kind: K): Extract<View, { kind: K }> | false {
  return view.kind === kind && (view as Extract<View, { kind: K }>);
}

function RecipeList(props: {
  client: MiseClient;
  online: boolean;
  /** False while a Recipe or form shows in its place: what changes meanwhile loads once it shows again. */
  shown: boolean;
  /** Recipes deleted since it loaded, left out before it loads again. */
  deleted: ReadonlySet<RecipeId>;
  onOpen: (recipe: { id: RecipeId }) => void;
  onNew: () => void;
  onNewReadyMade: () => void;
  onImport: () => void;
}) {
  const [query, setQuery] = createSignal("");
  const [recipes, setRecipes] = createSignal<RecipeSummary[]>();
  const [failed, setFailed] = createSignal(false);
  const addReasonId = createUniqueId();
  // Whether the Recipes changed while hidden, so showing again loads them.
  let missed = false;

  const refetch = keepFresh(
    props.client,
    ["recipes"],
    () => props.client.call("search_recipes", { query: query() }),
    (result) => {
      setFailed(!result.ok);
      if (result.ok) setRecipes(result.value);
    },
    () => setFailed(true),
    {
      wanted: () => {
        if (props.shown) return true;
        missed = true;
        return false;
      },
    },
  );
  createEffect(on(query, refetch, { defer: true }));
  createEffect(
    on(
      () => props.shown,
      (shown) => {
        if (!shown || !missed) return;
        missed = false;
        void refetch();
      },
      { defer: true },
    ),
  );

  let search!: HTMLInputElement;
  // The button goes with the list it cleared, so the focus goes back to the search, ready for another.
  const clearSearch = () => {
    setQuery("");
    search.focus();
  };

  return (
    <>
      <header class="page-header-row">
        <div class="page-heading">
          <p class="overline">{t("recipes.overline")}</p>
          <h1>{t("recipes.title")}</h1>
        </div>
      </header>
      {/* Above the search, so its results start right under it, above the keyboard. Offline both are disabled
          under one line saying why: a Recipe's save can be refused, so it isn't queued, and one typed would be lost. */}
      <div class="control">
        <div class="recipes-add">
          <button
            type="button"
            class="button-row"
            disabled={!props.online}
            aria-describedby={props.online ? undefined : addReasonId}
            onClick={() => props.onNew()}
          >
            <Icon name="plus" />
            {t("recipes.new")}
          </button>
          <button
            type="button"
            class="button-row"
            disabled={!props.online}
            aria-describedby={props.online ? undefined : addReasonId}
            onClick={() => props.onNewReadyMade()}
          >
            <Icon name="plus" />
            {t("recipes.newReadyMade")}
          </button>
        </div>
        <NeedsConnection id={addReasonId} online={props.online} />
      </div>
      <label>
        {t("recipes.search")}
        <input
          ref={search}
          type="search"
          placeholder={t("recipes.searchPlaceholder")}
          value={query()}
          onInput={(e) => setQuery(e.currentTarget.value)}
        />
      </label>
      <Show when={failed()}>
        <p class="banner banner-warn" role="alert">
          {t("app.error")}
        </p>
      </Show>
      {/* The Recipes can't be listed, but the last one viewed is kept on this device. */}
      <Show when={(failed() || !props.online) && lastRecipe()}>
        {(last) => (
          <button type="button" class="button-secondary" onClick={() => props.onOpen(last())}>
            {t("recipes.lastViewed", { title: last().title })}
          </button>
        )}
      </Show>
      {/* Offline nothing loads, so no placeholder waits for it: the gap says why instead. */}
      <Show
        when={recipes()?.filter((recipe) => !props.deleted.has(recipe.id))}
        fallback={
          <Show when={props.online} fallback={<p class="empty">{t("recipes.notSaved")}</p>}>
            <Show when={!failed()}>
              <RecipesLoading />
            </Show>
          </Show>
        }
      >
        {(found) => (
          <Show
            when={found().length > 0}
            fallback={
              <Show when={query().trim()} fallback={<NoRecipes onImport={props.onImport} />}>
                <div class="empty">
                  <p>{t("recipes.noMatch")}</p>
                  <button type="button" class="button-link" onClick={clearSearch}>
                    {t("recipes.clearSearch")}
                  </button>
                </div>
              </Show>
            }
          >
            <ul class="rows">
              <For each={found()}>
                {(recipe) => (
                  <li>
                    <RecipeRow client={props.client} recipe={recipe} onClick={() => props.onOpen(recipe)} />
                  </li>
                )}
              </For>
            </ul>
          </Show>
        )}
      </Show>
    </>
  );
}

/**
 * No Recipes at all: where they mostly come from, and Import, the screen's one primary. New Recipe and Add a
 * Ready-made dish stay above the search as its secondaries.
 */
function NoRecipes(props: { onImport: () => void }) {
  return (
    <div class="empty">
      <Icon name="recipes" />
      <p>{t("recipes.noneImport")}</p>
      <button type="button" class="button-primary" onClick={() => props.onImport()}>
        {t("nav.import")}
      </button>
    </div>
  );
}

/** The list's shape in still blocks while it loads: each Recipe's thumb, its title and two lines under it. */
function RecipesLoading() {
  return (
    <div aria-busy="true">
      <p class="visually-hidden">{t("recipes.loading")}</p>
      <ul class="rows" aria-hidden="true">
        <For each={[1, 2, 3, 4, 5, 6]}>
          {() => (
            <li>
              <span class="row-lead skeleton thumb" />
              <span class="row-body">
                <span class="skeleton sk-row-title" />
                <span class="skeleton sk-row-meta" />
                <span class="skeleton sk-row-meta" />
              </span>
            </li>
          )}
        </For>
      </ul>
    </div>
  );
}

/** A Recipe's page head in still blocks while it loads: its photo, then its title and the line under it. */
function RecipeLoading() {
  return (
    <div class="screen" aria-busy="true">
      <p class="visually-hidden">{t("recipe.loading")}</p>
      <div class="photo skeleton" aria-hidden="true" />
      <div class="page-heading" aria-hidden="true">
        <span class="skeleton sk-label" />
        <span class="skeleton sk-page-title" />
        <span class="skeleton sk-row-meta" />
      </div>
    </div>
  );
}

/** A Conflict a Recipe would bring, in words: its chip, and the description it gives the Recipe's row. */
export type RecipeFlag = { chip: string; description: string };

/**
 * A Recipe as a row that is one button, named by its title and described by its details: its thumb, its
 * tags and time, and its Allergens. `current` marks the Recipe chosen already, with a tick at its end.
 * `flags` are the Conflicts it would bring, in words: each one's chip, and what it describes the row with.
 */
export function RecipeRow(props: {
  client: MiseClient;
  recipe: RecipeSummary;
  current?: boolean;
  flags?: RecipeFlag[];
  onClick: () => void;
}) {
  const id = createUniqueId();
  const flagId = (index: number) => `${id}-flag-${index}`;
  const describedBy = () =>
    [`${id}-meta`, `${id}-allergens`, ...(props.flags ?? []).map((_, index) => flagId(index))].join(" ");
  return (
    <button
      type="button"
      class="row row-open recipe-row"
      aria-labelledby={`${id}-title`}
      aria-describedby={describedBy()}
      aria-current={props.current ? "true" : undefined}
      onClick={() => props.onClick()}
    >
      <span class="row-lead thumb" aria-hidden="true">
        <Show when={props.recipe.photoKey} fallback={<PlateGlyph size={30} />}>
          {(key) => <img src={props.client.photoUrl(props.recipe.id, key())} alt="" loading="lazy" decoding="async" />}
        </Show>
      </span>
      <span class="row-body">
        <span class="dish-title" id={`${id}-title`}>
          {props.recipe.title}
        </span>
        <span class="row-meta" id={`${id}-meta`}>
          {[...props.recipe.tags.map(nameText), effortText(props.recipe.effortMinutes)].join(" · ")}
        </span>
        <Show when={props.recipe.readyMade}>
          <ReadyMadeChip />
        </Show>
        <Show when={props.recipe.allergens.kind === "unknown"}>
          <span class="chip chip-amber">{t("recipe.allergensUnknownChip")}</span>
        </Show>
        <For each={props.flags}>
          {(flag, index) => (
            <>
              <span class="chip chip-warn" aria-hidden="true">
                {flag.chip}
              </span>
              <span class="visually-hidden" id={flagId(index())}>
                {flag.description}
              </span>
            </>
          )}
        </For>
        <span class="row-meta" id={`${id}-allergens`}>
          {allergensText(props.recipe.allergens)}
        </span>
      </span>
      <Show when={props.current}>
        <span class="row-end">
          <Icon name="check" />
        </span>
      </Show>
    </button>
  );
}

/**
 * The edit view's photo, small, at its top where the page shows it, with Remove photo, which asks first
 * in Mise's confirm sheet: a removed photo has no undo. What became of it is said beside the button.
 */
function RecipePhotoEdit(props: { client: MiseClient; online: boolean; recipe: Recipe; photoKey: string }) {
  const [state, setState] = createSignal<"removing" | "removed" | "failed">();
  const reasonId = createUniqueId();
  let status: HTMLParagraphElement | undefined;

  const confirm = createConfirm();
  const remove = async () => {
    const confirmed = await confirm.ask({
      title: t("recipe.photoRemoveTitle"),
      lost: t("recipe.photoRemoveLost", { title: props.recipe.title }),
      action: t("recipe.photoRemove"),
    });
    if (!confirmed) return;
    setState("removing");
    const removed = await props.client.removePhoto(props.recipe.id).catch(() => false);
    setState(removed ? "removed" : "failed");
    // Its button went with the photo: the focus it held goes to what became of it, unless it was moved on.
    if (removed && (document.activeElement === null || document.activeElement === document.body)) status?.focus();
  };

  return (
    <section class="photo-edit">
      <Show when={state() !== "removed"}>
        <span class="thumb">
          <img
            src={props.client.photoUrl(props.recipe.id, props.photoKey)}
            alt={t("recipe.photoAlt", { title: props.recipe.title })}
          />
        </span>
        {/* Marked, not disabled, while it removes: a disabled button loses the focus to the page, and a failure
            would leave it there. Offline it is disabled, saying why, as every way to change a Recipe is. */}
        <button
          type="button"
          class="button-row"
          aria-disabled={state() === "removing" ? "true" : undefined}
          disabled={!props.online}
          aria-describedby={props.online ? undefined : reasonId}
          onClick={() => {
            if (state() !== "removing") void remove();
          }}
        >
          {t("recipe.photoRemove")}
        </button>
      </Show>
      <p
        ref={status}
        class={state() === "failed" ? "photo-status photo-status-failed" : "photo-status meta"}
        role="status"
        tabIndex={-1}
      >
        {state() === "removed" ? t("recipe.photoRemoved") : state() === "failed" ? t("recipe.photoRemoveFailed") : ""}
      </p>
      <Show when={state() !== "removed"}>
        <NeedsConnection id={reasonId} online={props.online} />
      </Show>
      <confirm.ConfirmSheet />
    </section>
  );
}

/** A Recipe's edit view: its form, and Delete Recipe, which asks first in Mise's confirm sheet. */
function RecipeEdit(props: {
  client: MiseClient;
  online: boolean;
  recipe: Recipe;
  onSaved: (recipe: Recipe) => void;
  onDeleted: () => void;
}) {
  const [error, setError] = createSignal<string>();
  const [busy, setBusy] = createSignal(false);
  const deleteReasonId = createUniqueId();
  // The page under it is gone: the focus starts again at the edit view's heading, not lost to the page.
  let heading: HTMLHeadingElement | undefined;
  onMount(() => heading?.focus());

  const confirm = createConfirm();
  const remove = async () => {
    const { id, title } = props.recipe;
    const confirmed = await confirm.ask({
      title: t("recipe.deleteTitle", { title }),
      lost: t("recipe.deleteLost", { title }),
      action: t("recipe.delete"),
    });
    if (!confirmed) return;
    setBusy(true);
    try {
      const result = await props.client.call("delete_recipe", { id, confirm: true });
      if (result.ok) props.onDeleted();
      else setError(errorText(result.error, "recipe"));
    } catch {
      setError(t("app.error"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {/* Back, as Cancel, to the Recipe's page: the edit view was opened from it. */}
      <BackLink onBack={() => props.onSaved(props.recipe)} />
      <div class="page-heading">
        <p class="overline">{t("recipe.edit")}</p>
        <h1 ref={heading} tabIndex={-1}>
          {props.recipe.title}
        </h1>
      </div>
      <Show when={props.recipe.photoKey}>
        {(key) => (
          <RecipePhotoEdit client={props.client} online={props.online} recipe={props.recipe} photoKey={key()} />
        )}
      </Show>
      <RecipeForm
        client={props.client}
        recipe={props.recipe}
        online={props.online}
        onSaved={props.onSaved}
        onCancel={() => props.onSaved(props.recipe)}
      />
      {/* Set apart after the last field and the held foot, never in it, so a thumb going for Cancel lands nowhere near it. */}
      <div class="form-end">
        <Show when={error()}>
          <p class="banner banner-warn" role="alert">
            {error()}
          </p>
        </Show>
        <div class="control">
          <button
            type="button"
            class="button-danger"
            disabled={busy() || !props.online}
            aria-describedby={props.online ? undefined : deleteReasonId}
            onClick={() => void remove()}
          >
            {t("recipe.delete")}
          </button>
          <NeedsConnection id={deleteReasonId} online={props.online} />
        </div>
      </div>
      <confirm.ConfirmSheet />
    </>
  );
}

function RecipeDetail(props: {
  client: MiseClient;
  household: WeekHousehold;
  online: boolean;
  id: RecipeId;
  /** Once the Recipe has loaded, goes on to where its Ingredients are added, as its Add them does. */
  addIngredients?: boolean;
  onBack: () => void;
  onCook: (recipe: RecipeId) => void;
  onResolve: (text?: string) => void;
  onReview: (draft: RecipeId) => void;
  onWeek: (next: boolean) => void;
  onEdit: (recipe: Recipe) => void;
}) {
  // The last Recipe viewed is kept on this device, so it stays readable if the connection drops mid-cook.
  const [recipe, setRecipe] = createSignal<Recipe | undefined>(savedRecipe(props.id));
  const [error, setError] = createSignal<string>();
  // Where it's planned, and what each day it could go on holds now.
  const [weeks, weeksFailed] = createPlanWeeks(props.client);

  // Where Ingredients are added: a Draft's on Review, where it is accepted; a Recipe's in its edit view.
  const addIngredients = (recipe: Recipe) => (recipe.draft ? props.onReview(recipe.id) : props.onEdit(recipe));
  const addThemReasonId = createUniqueId();
  // Asked to go there, it goes with the Recipe as loaded now, not as kept on this device; once only. If
  // the load fails, the page stays, saying so, with its own Add them.
  let adding = props.addIngredients;

  keepFresh(
    props.client,
    ["recipes"],
    () => props.client.call("get_recipe", { id: props.id }),
    (result) => {
      if (result.ok) {
        setRecipe(result.value);
        saveRecipe(result.value);
      }
      setError(result.ok ? undefined : errorText(result.error, "recipe"));
      if (adding && result.ok) addIngredients(result.value);
      adding = false;
    },
    () => {
      setError(t("app.error"));
      adding = false;
    },
  );

  // What became of the last photo chosen, said beside its button rather than at the page's top, a few
  // screenfuls up; on success the change notice refetches the Recipe, with its new photo.
  const [photo, setPhoto] = createSignal<"uploading" | "saved" | "failed">();
  const actionsReasonId = createUniqueId();
  const uploadPhoto = async (id: RecipeId, file: File) => {
    setPhoto("uploading");
    const saved = await props.client.uploadPhoto(id, file).catch(() => false);
    setPhoto(saved ? "saved" : "failed");
    return saved;
  };

  return (
    <>
      <BackLink onBack={props.onBack} />
      <Show when={error()}>
        <p class="banner banner-warn" role="alert">
          {error()}
        </p>
      </Show>
      <Show
        when={recipe()}
        fallback={
          <Show when={props.online} fallback={<p class="empty">{t("recipe.notSaved")}</p>}>
            <Show when={!error()}>
              <RecipeLoading />
            </Show>
          </Show>
        }
      >
        {(current) => (
          <article class="screen" aria-labelledby="recipe-title">
            {/* No photo, no block: its title and Allergens start under All Recipes. */}
            <Show when={current().photoKey}>
              {(key) => (
                <div class="photo">
                  <img
                    src={props.client.photoUrl(current().id, key())}
                    alt={t("recipe.photoAlt", { title: current().title })}
                  />
                </div>
              )}
            </Show>
            <div class="page-heading">
              <p class="overline">{t(current().draft ? "recipe.overlineDraft" : "recipe.overline")}</p>
              <h1 id="recipe-title">{current().title}</h1>
              {/* No Main protein: "Egg" here, over "Contains at least: Egg", would read as an Allergen. */}
              <p class="meta">
                {[
                  t("recipe.servings", { count: String(current().baseServings) }),
                  effortText(current().effortMinutes),
                  nameText(current().cuisine ?? ""),
                  courseText(current().course),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            {/* Its Allergens straight under the title, before anything else is read: whether it's safe comes first. */}
            <Show
              when={current().allergens.kind === "unknown"}
              fallback={<p class="meta">{allergensText(current().allergens)}</p>}
            >
              <div class="banner banner-amber banner-nowrap">
                <p>{allergensText(current().allergens)}</p>
                {/* With no Ingredients there is nothing to resolve: they're added on Review, or a Recipe's edit view. */}
                <Show
                  when={noIngredients(current().allergens)}
                  fallback={
                    // At its first Unresolved line, as Plan it's Override sheet opens it.
                    <button type="button" onClick={() => props.onResolve(firstUnresolved(current()))}>
                      {t("recipe.resolveThem")}
                    </button>
                  }
                >
                  {/* Offline, as Edit Recipe is: the edit view and Review it leads to can't save. */}
                  <div class="control">
                    <button
                      type="button"
                      disabled={!props.online}
                      aria-describedby={props.online ? undefined : addThemReasonId}
                      onClick={() => addIngredients(current())}
                    >
                      {t("recipe.addThem")}
                    </button>
                    <NeedsConnection id={addThemReasonId} online={props.online} />
                  </div>
                </Show>
              </div>
            </Show>
            {/* Why a Draft has no Plan it, and where it is accepted; the overline names it a Draft already. */}
            <Show when={current().draft}>
              <div class="banner banner-plum banner-nowrap">
                <p>{t("recipe.draft")}</p>
                <button type="button" onClick={() => props.onReview(current().id)}>
                  {t("recipe.reviewIt")}
                </button>
              </div>
            </Show>
            {/* None at all, no row: an empty one would double the gap under the Allergens. */}
            <Show when={recipeChips(current()).length + current().tags.length > 0}>
              <div class="chips">
                <RecipeChips recipe={current()} />
                <For each={current().tags}>{(tag) => <span class="chip">{nameText(tag)}</span>}</For>
              </div>
            </Show>
            <Show when={current().prepAhead}>
              {(note) => <p class="banner banner-plum">{t("recipe.prepAhead", { note: note() })}</p>}
            </Show>
            {/* A Draft is never planned: a person accepts it first. */}
            <Show when={!current().draft && weeks()}>
              {(planWeeks) => (
                <OnThePlan
                  household={props.household}
                  weeks={planWeeks()}
                  recipe={current().id}
                  onWeek={props.onWeek}
                />
              )}
            </Show>
            <Show when={current().steps.length > 0}>
              <button type="button" class="button-primary" onClick={() => props.onCook(current().id)}>
                <Icon name="pot" />
                {t("recipe.cook")}
              </button>
            </Show>
            <Show when={!current().draft}>
              <PlanIt
                client={props.client}
                household={props.household}
                online={props.online}
                recipe={current()}
                weeks={weeks()}
                weeksFailed={weeksFailed()}
                onResolve={props.onResolve}
                onAddIngredients={() => addIngredients(current())}
              />
            </Show>

            {/* A section with nothing in it is left out, so no head stands over nothing, nor two in a row. */}
            <Show when={current().ingredients.length > 0}>
              <section class="stack" aria-labelledby="ingredients">
                <h2 id="ingredients">{t("recipe.ingredients")}</h2>
                <ul class="ingredients" aria-labelledby="ingredients">
                  <For each={current().ingredients}>
                    {(ingredient) => {
                      const line = createUniqueId();
                      return (
                        <li>
                          <span id={line}>{ingredient.raw}</span>
                          {/* An Unresolved line leads to where it's resolved; its Item shows only in edit. */}
                          <Show when={ingredient.item === null}>
                            <button
                              type="button"
                              class="chip-button"
                              aria-describedby={line}
                              onClick={() => props.onResolve(normaliseItemName(ingredient.name))}
                            >
                              <span class="chip chip-amber">{t("recipe.unresolved")}</span>
                            </button>
                          </Show>
                        </li>
                      );
                    }}
                  </For>
                </ul>
              </section>
            </Show>

            <Show when={current().steps.length > 0}>
              <section class="stack" aria-labelledby="steps">
                <h2 id="steps">{t("recipe.steps")}</h2>
                <ol class="steps">
                  <For each={current().steps}>{(step) => <li>{step}</li>}</For>
                </ol>
              </section>
            </Show>

            <Show when={current().notes}>
              {(notes) => (
                <section class="stack">
                  <h2>{t("recipeForm.notes")}</h2>
                  <p class="pre-line">{notes()}</p>
                </section>
              )}
            </Show>
            <Show when={sourceText(current())}>{(text) => <p class="meta">{text()}</p>}</Show>

            {/* Offline both are disabled under one line saying why: neither the form nor a photo could be saved. */}
            <div class="control">
              <div class="recipe-actions">
                <button
                  type="button"
                  class="button-row"
                  disabled={!props.online}
                  aria-describedby={props.online ? undefined : actionsReasonId}
                  onClick={() => props.onEdit(current())}
                >
                  {t("recipe.edit")}
                </button>
                {/* Remove photo is in the edit view, behind a confirm: one button from Edit, a slip lost it for good. */}
                <FilePicker
                  label={t("recipe.photoUpload")}
                  accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                  disabled={photo() === "uploading" || !props.online}
                  describedBy={props.online ? undefined : actionsReasonId}
                  onPick={([file]) => file && uploadPhoto(current().id, file)}
                />
                <p
                  class={photo() === "failed" ? "photo-status photo-status-failed" : "photo-status meta"}
                  role="status"
                >
                  {photoStatusText(photo())}
                </p>
              </div>
              <NeedsConnection id={actionsReasonId} online={props.online} />
            </div>
          </article>
        )}
      </Show>
    </>
  );
}

/** What became of the last photo chosen on a Recipe's page; nothing before one is. */
function photoStatusText(status: "uploading" | "saved" | "failed" | undefined): string {
  if (status === "uploading") return t("recipe.photoUploading");
  if (status === "saved") return t("recipe.photoSaved");
  if (status === "failed") return t("recipe.photoFailed");
  return "";
}

/** The Unresolved group of a Recipe's first Unresolved line, where Resolve Ingredients opens for it. */
export function firstUnresolved(recipe: Pick<Recipe, "ingredients">): string | undefined {
  const first = recipe.ingredients.find((ingredient) => ingredient.item === null);
  return first && normaliseItemName(first.name);
}

/** The Item a line resolved to (its key until the Items load), or that it is Unresolved. */
export function resolutionText(ingredient: Ingredient, items: Map<ItemId, Item>): string {
  if (ingredient.item === null) return t("recipe.unresolved");
  return items.get(ingredient.item)?.name ?? ingredient.item;
}

function allergensText(allergens: RecipeAllergens): string {
  if (noIngredients(allergens)) return t("recipe.allergensNoIngredients");
  if (allergens.kind === "unknown") {
    const count = String(allergens.unresolved);
    const unknown = t(allergens.unresolved === 1 ? "recipe.allergensUnknown" : "recipe.allergensUnknownMany", {
      count,
    });
    return allergens.atLeast.length > 0
      ? `${unknown} ${t("recipe.allergensAtLeast", { allergens: allergenNames(allergens.atLeast) })}`
      : unknown;
  }
  return allergens.allergens.length > 0
    ? t("recipe.allergensKnown", { allergens: allergenNames(allergens.allergens) })
    : t("recipe.allergensNone");
}

function allergenNames(allergens: Allergen[]): string {
  return allergens.map((allergen) => t(`allergen.${allergen}`)).join(", ");
}

/** Says a dish was bought finished and is only heated (ADR 0026). */
export function ReadyMadeChip() {
  return <span class="chip">{t("recipe.readyMade")}</span>;
}

/** How a Recipe is had, wherever it's shown whole: Ready-made, its recurrence, Yields Leftovers. */
export function RecipeChips(props: { recipe: Recipe }) {
  return <For each={recipeChips(props.recipe)}>{(chip) => <span class="chip">{chip}</span>}</For>;
}

/** The text of each of a Recipe's `RecipeChips`, none when it has none. */
export function recipeChips(recipe: Recipe): string[] {
  return [
    recipe.readyMade && t("recipe.readyMade"),
    recipe.recurring && recurrenceText(recipe.recurring),
    recipe.yieldsLeftovers && t("recipe.yieldsLeftovers"),
  ].filter((chip) => typeof chip === "string");
}

export function courseText(course: Course | null): string | null {
  return course === null ? null : t(`course.${course}`);
}

export function effortText(minutes: number | null): string {
  return minutes === null ? t("recipe.effortUnknown") : t("recipe.effort", { minutes: String(minutes) });
}

/** Where an imported Recipe came from; nothing for one typed into Mise. */
function sourceText(recipe: Recipe): string | null {
  if (recipe.source.kind === "manual") return null;
  if (recipe.source.kind === "text") return t("recipe.importedText");
  if (recipe.source.kind === "screenshot") return t("recipe.importedScreenshots");
  if (recipe.source.kind === "gdrive") return t("recipe.importedDoc", { url: recipe.source.url });
  if (recipe.source.kind === "tiktok") {
    const { url, author } = recipe.source;
    return author ? t("recipe.importedTikTokBy", { url, author }) : t("recipe.importedTikTok", { url });
  }
  if (recipe.source.kind === "url" || recipe.source.kind === "instagram") {
    return t("recipe.importedLink", { url: recipe.source.url });
  }
  const from = recipe.source.author ?? recipe.source.url;
  return from ? t("recipe.importedFrom", { from }) : t("recipe.imported");
}

function recurrenceText(recurring: Recurrence): string {
  return recurring === "weekly"
    ? t("recipe.recurringWeekly")
    : t("recipe.recurringWeekday", { weekday: t(`weekday.${recurring.weekday}`) });
}
