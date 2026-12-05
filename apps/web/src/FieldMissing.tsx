import { BASE_SERVINGS_RANGE, EFFORT_MINUTES_RANGE } from "@mise/domain";
import { type JSX, Show } from "solid-js";
import { t } from "./messages";

/**
 * What a field refused at Save says, in Mise's words, under that field: a needed one left empty, or a
 * number out of range. The forms are `novalidate`, so the browser's bubble never speaks for them. The
 * field names it as its description and takes the focus, the first refused one of a form.
 */
export function FieldMissing(props: { id: string; when: boolean; children: JSX.Element }) {
  return (
    <Show when={props.when}>
      <p id={props.id} class="field-missing">
        {props.children}
      </p>
    </Show>
  );
}

/** A field's description from the ids of what shows under it now, in order, or none. */
export function describedBy(...ids: (string | false | undefined)[]): string | undefined {
  return ids.filter(Boolean).join(" ") || undefined;
}

/**
 * Whether a number field's text, when there is any, is a number the domain's `field` refuses: the
 * household would refuse it the same way, too late to say so under the field.
 */
export function outOfRange(text: string, field: { safeParse: (value: unknown) => { success: boolean } }): boolean {
  return text.trim() !== "" && !field.safeParse(Number(text)).success;
}

/**
 * Whether a number field holds text that isn't a number, such as "1,5". Its value then reads "", as an
 * empty one's does, and with the forms `novalidate` the browser no longer refuses it, so a form refuses
 * it as out of range rather than saving it as empty.
 */
export function unreadable(field: HTMLInputElement | undefined): boolean {
  return field?.validity.badInput ?? false;
}

/** What Serves out of range says, with the domain's bounds. */
export const servesRangeText = () => t("recipeForm.servesRange", rangeParams(BASE_SERVINGS_RANGE));
/** What an Effort out of range says, with the domain's bounds: on a Ready-made, its hands-on time. */
export const effortRangeText = () => t("recipeForm.effortRange", rangeParams(EFFORT_MINUTES_RANGE));

function rangeParams(range: { min: number; max: number }): Record<string, string> {
  return { min: String(range.min), max: String(range.max) };
}

/** Moves the focus to the first of `fields` that is missing, and says whether any was. */
export function focusFirstMissing(fields: [missing: boolean, field: HTMLElement | undefined][]): boolean {
  const first = fields.find(([missing]) => missing);
  first?.[1]?.focus();
  return first !== undefined;
}
