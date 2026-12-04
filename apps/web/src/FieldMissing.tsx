import { type JSX, Show } from "solid-js";

/**
 * What a needed field left empty at Save says, in Mise's words, under that field: the forms are
 * `novalidate`, so the browser's bubble never speaks for them. The field names it as its
 * description and takes the focus, the first missing one of a form.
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

/** Moves the focus to the first of `fields` that is missing, and says whether any was. */
export function focusFirstMissing(fields: [missing: boolean, field: HTMLElement | undefined][]): boolean {
  const first = fields.find(([missing]) => missing);
  first?.[1]?.focus();
  return first !== undefined;
}
