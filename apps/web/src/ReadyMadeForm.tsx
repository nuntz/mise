import {
  type Allergen,
  BASE_SERVINGS_RANGE,
  EFFORT_MINUTES_RANGE,
  parseIngredient,
  type Recipe,
  RecipeFields,
  SHIPPED_ITEMS,
  STORE_SECTIONS,
  type StoreSection,
} from "@mise/domain";
import { createSignal, createUniqueId, For, Show } from "solid-js";
import { AllergenPicker, allergenSummary } from "./AllergenPicker";
import type { MiseClient } from "./client";
import { errorText } from "./errors";
import {
  describedBy,
  effortRangeText,
  FieldMissing,
  focusFirstMissing,
  outOfRange,
  servesRangeText,
} from "./FieldMissing";
import { createItems, itemNamed } from "./items";
import { t } from "./messages";
import { NeedsConnection } from "./NeedsConnection";
import { FormFoot } from "./Sheet";

/**
 * Adds a Ready-made dish, bought finished and only heated: a Recipe whose one Ingredient is the product,
 * a Household Item carrying the label's Allergens and its Store Section (ADR 0026). A product that
 * already names an Item uses it, Allergens and all. Calls `onSaved` with the Recipe as saved.
 */
export function ReadyMadeForm(props: {
  client: MiseClient;
  online: boolean;
  onSaved: (recipe: Recipe) => void;
  onCancel: () => void;
}) {
  const items = createItems(props.client);
  const [title, setTitle] = createSignal("");
  const [product, setProduct] = createSignal("");
  const [servings, setServings] = createSignal("4");
  const [section, setSection] = createSignal<StoreSection>("frozen");
  const [allergens, setAllergens] = createSignal<Allergen[]>([]);
  const [none, setNone] = createSignal(false);
  const [heating, setHeating] = createSignal("");
  const [effortMinutes, setEffortMinutes] = createSignal("");
  const [yieldsLeftovers, setYieldsLeftovers] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string>();
  // The Item the server will use, if any: named as the line reads the product, as it names a new one.
  const known = () => {
    const name = parseIngredient(`1 package ${product()}`).name;
    return name.trim() ? itemNamed(items().values(), name) : undefined;
  };
  const productHint = createUniqueId();
  const heatingHint = createUniqueId();
  const effortHint = createUniqueId();
  const saveReasonId = createUniqueId();
  // Set at the first Save: from then on, each needed field left empty, and each number out of range, says
  // so under it. The Allergens are needed unless the product is an Item, whose own they are.
  const [checked, setChecked] = createSignal(false);
  const missing = {
    title: () => checked() && title().trim() === "",
    product: () => checked() && product().trim() === "",
    serves: () => checked() && servings().trim() === "",
    allergens: () => checked() && !known() && allergens().length === 0 && !none(),
  };
  const outside = {
    serves: () => checked() && outOfRange(servings(), RecipeFields.baseServings),
    effort: () => checked() && outOfRange(effortMinutes(), RecipeFields.effortMinutes),
  };
  const missingId = createUniqueId();
  const missingIds = {
    title: `${missingId}-title`,
    product: `${missingId}-product`,
    serves: `${missingId}-serves`,
    servesRange: `${missingId}-serves-range`,
    allergens: `${missingId}-allergens`,
    effortRange: `${missingId}-effort-range`,
  };
  let titleField: HTMLInputElement | undefined;
  let productField: HTMLInputElement | undefined;
  let servesField: HTMLInputElement | undefined;
  let allergensField: HTMLFieldSetElement | undefined;
  let effortField: HTMLInputElement | undefined;

  const save = async (event: SubmitEvent) => {
    event.preventDefault();
    setChecked(true);
    if (
      focusFirstMissing([
        [missing.title(), titleField],
        [missing.product(), productField],
        [missing.serves() || outside.serves(), servesField],
        [missing.allergens(), allergensField],
        [outside.effort(), effortField],
      ])
    )
      return;
    setBusy(true);
    setError(undefined);
    try {
      // One call, so a refusal leaves no Item behind; the server decides which Item the product is.
      const result = await props.client.call("create_ready_made_recipe", {
        title: title(),
        product: product(),
        baseServings: Number(servings()),
        ...(known() ? {} : { allergens: allergens(), section: section() }),
        steps: heating().split("\n"),
        effortMinutes: effortMinutes().trim() === "" ? null : Number(effortMinutes()),
        yieldsLeftovers: yieldsLeftovers(),
      });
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
      <p>{t("readyMade.intro")}</p>
      <label>
        {t("recipeForm.title")}
        <input
          ref={titleField}
          required
          maxLength={200}
          placeholder={t("readyMade.titlePlaceholder")}
          aria-invalid={missing.title() || undefined}
          aria-describedby={describedBy(missing.title() && missingIds.title)}
          value={title()}
          onInput={(e) => setTitle(e.currentTarget.value)}
        />
      </label>
      <FieldMissing id={missingIds.title} when={missing.title()}>
        {t("recipeForm.titleMissing")}
      </FieldMissing>
      <label>
        {t("readyMade.product")}
        <input
          ref={productField}
          required
          maxLength={100}
          aria-invalid={missing.product() || undefined}
          aria-describedby={describedBy(missing.product() && missingIds.product, productHint)}
          value={product()}
          onInput={(e) => setProduct(e.currentTarget.value)}
        />
      </label>
      <FieldMissing id={missingIds.product} when={missing.product()}>
        {t("readyMade.productMissing")}
      </FieldMissing>
      <small id={productHint}>{t("readyMade.productHint")}</small>
      {/* What Mise makes of the product, right under it: an Item the dish takes its Allergens from. */}
      <Show when={known()}>
        {(item) => (
          <Show
            when={item().unitFamily === "count"}
            fallback={
              <p class="banner banner-amber" role="status">
                {t("readyMade.measuredItem")}
              </p>
            }
          >
            <Show
              when={SHIPPED_ITEMS.item(item().id)}
              fallback={
                <p class="banner banner-plum">
                  {t("readyMade.knownItem", { item: item().name, allergens: allergenSummary(item().allergens) })}
                </p>
              }
            >
              {/* An Item Mise ships has Allergens an AI drafted, not read from this product's label. */}
              <div class="banner banner-plum stack">
                <span class="chip chip-plum">{t("items.aiDrafted")}</span>
                <p>
                  {`${t("readyMade.knownItem", { item: item().name, allergens: allergenSummary(item().allergens) })} ${t("readyMade.checkLabel")}`}
                </p>
              </div>
            </Show>
          </Show>
        )}
      </Show>
      <label>
        {t("readyMade.serves")}
        <input
          ref={servesField}
          type="number"
          required
          min={BASE_SERVINGS_RANGE.min}
          max={BASE_SERVINGS_RANGE.max}
          aria-invalid={missing.serves() || outside.serves() || undefined}
          aria-describedby={describedBy(
            missing.serves() && missingIds.serves,
            outside.serves() && missingIds.servesRange,
          )}
          value={servings()}
          onInput={(e) => setServings(e.currentTarget.value)}
        />
      </label>
      <FieldMissing id={missingIds.serves} when={missing.serves()}>
        {t("recipeForm.servesMissing")}
      </FieldMissing>
      <FieldMissing id={missingIds.servesRange} when={outside.serves()}>
        {servesRangeText()}
      </FieldMissing>
      {/* A product that is no Item yet becomes one, with the Store Section and Allergens on its label. */}
      <Show when={!known()}>
        <label>
          {t("item.section")}
          <select value={section()} onChange={(e) => setSection(e.currentTarget.value as StoreSection)}>
            <For each={STORE_SECTIONS}>{(value) => <option value={value}>{t(`section.${value}`)}</option>}</For>
          </select>
        </label>
        <AllergenPicker
          ref={(fieldset) => {
            allergensField = fieldset;
          }}
          describedBy={describedBy(missing.allergens() && missingIds.allergens)}
          allergens={allergens()}
          none={none()}
          onAllergens={setAllergens}
          onNone={setNone}
        />
        {/* Under the Allergens it asks to tick, not over Add dish a screenful below. */}
        <FieldMissing id={missingIds.allergens} when={missing.allergens()}>
          {t("item.allergensUnstated")}
        </FieldMissing>
      </Show>
      <label>
        {t("readyMade.heating")}
        <textarea
          rows={3}
          aria-describedby={heatingHint}
          value={heating()}
          onInput={(e) => setHeating(e.currentTarget.value)}
        />
      </label>
      <small id={heatingHint}>{t("readyMade.heatingHint")}</small>
      <label>
        {t("readyMade.effortMinutes")}
        <input
          ref={effortField}
          type="number"
          min={EFFORT_MINUTES_RANGE.min}
          max={EFFORT_MINUTES_RANGE.max}
          aria-invalid={outside.effort() || undefined}
          aria-describedby={describedBy(outside.effort() && missingIds.effortRange, effortHint)}
          value={effortMinutes()}
          onInput={(e) => setEffortMinutes(e.currentTarget.value)}
        />
      </label>
      <FieldMissing id={missingIds.effortRange} when={outside.effort()}>
        {effortRangeText()}
      </FieldMissing>
      <small id={effortHint}>{t("readyMade.effortHint")}</small>
      <label>
        <input
          type="checkbox"
          checked={yieldsLeftovers()}
          onChange={(e) => setYieldsLeftovers(e.currentTarget.checked)}
        />
        {t("recipe.yieldsLeftovers")}
      </label>
      <FormFoot>
        {/* A refusal shows over the save it answers, wherever the form is scrolled to. */}
        <Show when={error()}>
          <p class="banner banner-warn" role="alert">
            {error()}
          </p>
        </Show>
        {/* Offline it waits for the connection, with what was typed kept: a save can be refused, so it isn't queued. */}
        <button
          type="submit"
          class="button-primary"
          disabled={busy() || !props.online}
          aria-describedby={props.online ? undefined : saveReasonId}
        >
          {busy() ? t("readyMade.saving") : t("readyMade.save")}
        </button>
        <button type="button" class="button-secondary" onClick={() => props.onCancel()}>
          {t("recipeForm.cancel")}
        </button>
        <NeedsConnection id={saveReasonId} online={props.online} />
      </FormFoot>
    </form>
  );
}
