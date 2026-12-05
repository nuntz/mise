import {
  BASE_SERVINGS_RANGE,
  COURSES,
  type Course,
  EFFORT_MINUTES_RANGE,
  type Recipe,
  RecipeFields,
  type ToolInput,
  WEEKDAYS,
  type Weekday,
} from "@mise/domain";
import { createSignal, createUniqueId, For, Match, Show, Switch } from "solid-js";
import type { MiseClient } from "./client";
import { errorText } from "./errors";
import {
  describedBy,
  effortRangeText,
  FieldMissing,
  focusFirstMissing,
  outOfRange,
  servesRangeText,
  unreadable,
} from "./FieldMissing";
import { createItems } from "./items";
import { t } from "./messages";
import { NeedsConnection } from "./NeedsConnection";
import { FormFoot } from "./Sheet";

/** A Recipe as the form holds it: text as typed, lists one entry per line. */
type RecipeDraft = {
  title: string;
  baseServings: string;
  ingredients: string;
  steps: string;
  tags: string;
  effortMinutes: string;
  cuisine: string;
  mainProtein: string;
  course: "" | Course;
  recurring: "" | "weekly" | Weekday;
  yieldsLeftovers: boolean;
  /** Not on the form: set by the ready-made path, and kept when the Recipe is edited (ADR 0026). */
  readyMade: boolean;
  prepAhead: string;
  notes: string;
};

const emptyRecipe = (): RecipeDraft => ({
  title: "",
  baseServings: "4",
  ingredients: "",
  steps: "",
  tags: "",
  effortMinutes: "",
  cuisine: "",
  mainProtein: "",
  course: "",
  recurring: "",
  yieldsLeftovers: false,
  readyMade: false,
  prepAhead: "",
  notes: "",
});

function draftOf(recipe: Recipe): RecipeDraft {
  return {
    title: recipe.title,
    baseServings: String(recipe.baseServings),
    ingredients: recipe.ingredients.map((ingredient) => ingredient.raw).join("\n"),
    steps: recipe.steps.join("\n"),
    tags: recipe.tags.join(", "),
    effortMinutes: recipe.effortMinutes === null ? "" : String(recipe.effortMinutes),
    cuisine: recipe.cuisine ?? "",
    mainProtein: recipe.mainProtein ?? "",
    course: recipe.course ?? "",
    recurring: recipe.recurring === null ? "" : recipe.recurring === "weekly" ? "weekly" : recipe.recurring.weekday,
    yieldsLeftovers: recipe.yieldsLeftovers,
    readyMade: recipe.readyMade,
    prepAhead: recipe.prepAhead ?? "",
    notes: recipe.notes ?? "",
  };
}

/** The draft as tool input; the tools validate it, and drop blank lines. */
function recipeOf(draft: RecipeDraft): Required<ToolInput<"create_recipe">> {
  const text = (value: string) => value.trim() || null;
  return {
    title: draft.title,
    baseServings: Number(draft.baseServings),
    ingredients: draft.ingredients.split("\n"),
    steps: draft.steps.split("\n"),
    tags: draft.tags
      .split(",")
      .map((tag) => tag.trim())
      .filter(Boolean),
    effortMinutes: draft.effortMinutes.trim() === "" ? null : Number(draft.effortMinutes),
    cuisine: text(draft.cuisine),
    mainProtein: text(draft.mainProtein),
    course: draft.course === "" ? null : draft.course,
    recurring: draft.recurring === "" ? null : draft.recurring === "weekly" ? "weekly" : { weekday: draft.recurring },
    yieldsLeftovers: draft.yieldsLeftovers,
    readyMade: draft.readyMade,
    prepAhead: text(draft.prepAhead),
    notes: text(draft.notes),
  };
}

/**
 * Creates a Recipe, or edits `recipe` when given, showing the Item each of its lines maps to as saved.
 * Calls `onSaved` with the Recipe as saved.
 */
export function RecipeForm(props: {
  client: MiseClient;
  recipe?: Recipe;
  online: boolean;
  onSaved: (recipe: Recipe) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = createSignal(props.recipe ? draftOf(props.recipe) : emptyRecipe());
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const update = <K extends keyof RecipeDraft>(key: K, value: RecipeDraft[K]) => setDraft({ ...draft(), [key]: value });
  // Each hint under a field describes it, so a screen reader hears it with the field.
  const hint = createUniqueId();
  const hints = {
    titleMissing: `${hint}-title-missing`,
    servesMissing: `${hint}-serves-missing`,
    servesRange: `${hint}-serves-range`,
    effortRange: `${hint}-effort-range`,
    ingredients: `${hint}-ingredients`,
    steps: `${hint}-steps`,
    tags: `${hint}-tags`,
    effort: `${hint}-effort`,
    course: `${hint}-course`,
  };
  // Set at the first Save: from then on, each needed field left empty, and each number out of range, says
  // so under it.
  const [checked, setChecked] = createSignal(false);
  // A number field holding text that isn't a number reads "": it is out of range, not missing.
  const [notANumber, setNotANumber] = createSignal({ serves: false, effort: false });
  const readNumbers = () => setNotANumber({ serves: unreadable(servesField), effort: unreadable(effortField) });
  const missing = {
    title: () => checked() && draft().title.trim() === "",
    serves: () => checked() && !notANumber().serves && draft().baseServings.trim() === "",
  };
  const outside = {
    serves: () => checked() && (notANumber().serves || outOfRange(draft().baseServings, RecipeFields.baseServings)),
    effort: () => checked() && (notANumber().effort || outOfRange(draft().effortMinutes, RecipeFields.effortMinutes)),
  };
  let titleField: HTMLInputElement | undefined;
  let servesField: HTMLInputElement | undefined;
  let effortField: HTMLInputElement | undefined;

  const save = async (event: SubmitEvent) => {
    event.preventDefault();
    setChecked(true);
    readNumbers();
    if (
      focusFirstMissing([
        [missing.title(), titleField],
        [missing.serves() || outside.serves(), servesField],
        [outside.effort(), effortField],
      ])
    )
      return;
    setBusy(true);
    setError(undefined);
    try {
      const input = recipeOf(draft());
      const result = props.recipe
        ? await props.client.call("update_recipe", { id: props.recipe.id, ...input })
        : await props.client.call("create_recipe", input);
      if (result.ok) props.onSaved(result.value);
      else setError(errorText(result.error, "recipe"));
    } catch {
      setError(t("app.error"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form novalidate onSubmit={save}>
      <label>
        {t("recipeForm.title")}
        <input
          ref={titleField}
          required
          maxLength={200}
          aria-invalid={missing.title() || undefined}
          aria-describedby={describedBy(missing.title() && hints.titleMissing)}
          value={draft().title}
          onInput={(e) => update("title", e.currentTarget.value)}
        />
      </label>
      <FieldMissing id={hints.titleMissing} when={missing.title()}>
        {t("recipeForm.titleMissing")}
      </FieldMissing>
      <label>
        {t("recipeForm.baseServings")}
        <input
          ref={servesField}
          type="number"
          required
          min={BASE_SERVINGS_RANGE.min}
          max={BASE_SERVINGS_RANGE.max}
          aria-invalid={missing.serves() || outside.serves() || undefined}
          aria-describedby={describedBy(missing.serves() && hints.servesMissing, outside.serves() && hints.servesRange)}
          value={draft().baseServings}
          onInput={(e) => {
            update("baseServings", e.currentTarget.value);
            readNumbers();
          }}
        />
      </label>
      <FieldMissing id={hints.servesMissing} when={missing.serves()}>
        {t("recipeForm.servesMissing")}
      </FieldMissing>
      <FieldMissing id={hints.servesRange} when={outside.serves()}>
        {servesRangeText()}
      </FieldMissing>
      <label>
        {t("recipeForm.ingredients")}
        <textarea
          rows={8}
          aria-describedby={hints.ingredients}
          value={draft().ingredients}
          onInput={(e) => update("ingredients", e.currentTarget.value)}
        />
      </label>
      <small id={hints.ingredients}>{t("recipeForm.ingredientsHint")}</small>
      <Show when={props.recipe}>{(recipe) => <LineItems client={props.client} recipe={recipe()} />}</Show>
      <label>
        {t("recipeForm.steps")}
        <textarea
          rows={8}
          aria-describedby={hints.steps}
          value={draft().steps}
          onInput={(e) => update("steps", e.currentTarget.value)}
        />
      </label>
      <small id={hints.steps}>{t("recipeForm.stepsHint")}</small>
      <label>
        {t("recipeForm.tags")}
        <input
          aria-describedby={hints.tags}
          value={draft().tags}
          onInput={(e) => update("tags", e.currentTarget.value)}
        />
      </label>
      <small id={hints.tags}>{t("recipeForm.tagsHint")}</small>
      <label>
        {t("recipeForm.effortMinutes")}
        <input
          ref={effortField}
          type="number"
          min={EFFORT_MINUTES_RANGE.min}
          max={EFFORT_MINUTES_RANGE.max}
          aria-invalid={outside.effort() || undefined}
          aria-describedby={describedBy(outside.effort() && hints.effortRange, hints.effort)}
          value={draft().effortMinutes}
          onInput={(e) => {
            update("effortMinutes", e.currentTarget.value);
            readNumbers();
          }}
        />
      </label>
      <FieldMissing id={hints.effortRange} when={outside.effort()}>
        {effortRangeText()}
      </FieldMissing>
      <small id={hints.effort}>{t("recipeForm.effortHint")}</small>
      <label>
        {t("recipeForm.cuisine")}
        <input maxLength={100} value={draft().cuisine} onInput={(e) => update("cuisine", e.currentTarget.value)} />
      </label>
      <label>
        {t("recipeForm.mainProtein")}
        <input
          maxLength={100}
          value={draft().mainProtein}
          onInput={(e) => update("mainProtein", e.currentTarget.value)}
        />
      </label>
      <label>
        {t("recipeForm.course")}
        <select
          aria-describedby={hints.course}
          value={draft().course}
          onChange={(e) => update("course", e.currentTarget.value as RecipeDraft["course"])}
        >
          <option value="">{t("recipeForm.courseUnknown")}</option>
          <For each={COURSES}>{(course) => <option value={course}>{t(`course.${course}`)}</option>}</For>
        </select>
      </label>
      <small id={hints.course}>{t("recipeForm.courseHint")}</small>
      <label>
        {t("recipeForm.recurring")}
        <select
          value={draft().recurring}
          onChange={(e) => update("recurring", e.currentTarget.value as RecipeDraft["recurring"])}
        >
          <option value="">{t("recipeForm.notRecurring")}</option>
          <option value="weekly">{t("recipe.recurringWeekly")}</option>
          <For each={WEEKDAYS}>
            {(weekday) => (
              <option value={weekday}>{t("recipe.recurringWeekday", { weekday: t(`weekday.${weekday}`) })}</option>
            )}
          </For>
        </select>
      </label>
      <label>
        <input
          type="checkbox"
          checked={draft().yieldsLeftovers}
          onChange={(e) => update("yieldsLeftovers", e.currentTarget.checked)}
        />
        {t("recipe.yieldsLeftovers")}
      </label>
      <label>
        {t("recipeForm.prepAhead")}
        <input maxLength={500} value={draft().prepAhead} onInput={(e) => update("prepAhead", e.currentTarget.value)} />
      </label>
      <label>
        {t("recipeForm.notes")}
        <textarea
          rows={4}
          maxLength={20_000}
          value={draft().notes}
          onInput={(e) => update("notes", e.currentTarget.value)}
        />
      </label>
      <SaveFoot
        error={error()}
        busy={busy()}
        online={props.online}
        save={t("recipeForm.save")}
        saving={t("recipeForm.saving")}
        onCancel={props.onCancel}
      />
    </form>
  );
}

/**
 * A Recipe form's foot, held in view however long the form, so a typo in the title is saved without
 * scrolling to its end: a refusal over the save it answers, wherever the form is scrolled to; the save,
 * `saving` while it is out; and Cancel. Offline the save waits for the connection, saying why, with what
 * was typed kept: a save can be refused, so it isn't queued.
 */
export function SaveFoot(props: {
  error: string | undefined;
  busy: boolean;
  online: boolean;
  save: string;
  saving: string;
  onCancel: () => void;
}) {
  const reasonId = createUniqueId();
  return (
    <FormFoot>
      <Show when={props.error}>
        {(error) => (
          <p class="banner banner-warn" role="alert">
            {error()}
          </p>
        )}
      </Show>
      <button
        type="submit"
        class="button-primary"
        disabled={props.busy || !props.online}
        aria-describedby={props.online ? undefined : reasonId}
      >
        {props.busy ? props.saving : props.save}
      </button>
      <button type="button" class="button-secondary" onClick={() => props.onCancel()}>
        {t("recipeForm.cancel")}
      </button>
      <NeedsConnection id={reasonId} online={props.online} />
    </FormFoot>
  );
}

/** The Item each of the Recipe's lines maps to, as last saved, so a wrong mapping can be caught. */
function LineItems(props: { client: MiseClient; recipe: Recipe }) {
  const heading = createUniqueId();
  const items = createItems(props.client);

  return (
    <section class="stack" aria-labelledby={heading}>
      <h3 id={heading}>{t("recipeForm.items")}</h3>
      <small>{t("recipeForm.itemsHint")}</small>
      <ul class="rows" aria-labelledby={heading}>
        <For each={props.recipe.ingredients}>
          {(ingredient) => (
            <li>
              <span class="row-body">
                <span class="row-title">{ingredient.raw}</span>
                <Switch>
                  <Match when={ingredient.item === null}>
                    <span class="chip chip-amber">{t("recipe.unresolved")}</span>
                  </Match>
                  {/* Named once the Items load. */}
                  <Match when={ingredient.item !== null && items().get(ingredient.item)}>
                    {(item) => <span class="row-meta">{t("recipeForm.item", { item: item().name })}</span>}
                  </Match>
                </Switch>
              </span>
            </li>
          )}
        </For>
      </ul>
    </section>
  );
}
