import { createSignal, createUniqueId, Show } from "solid-js";
import { t } from "./messages";

/**
 * A Mise file picker, never the browser's "Choose File / No file chosen": a row button named
 * `label` (such as "Choose screenshots"), and a meta line naming what was chosen. The input is
 * cleared once picked, so the same files can be picked again. When `onPick` returns a promise that
 * resolves to true, such as a photo saved, the files are taken and their names go, so nothing suggests
 * they're still waiting.
 */
export function FilePicker(props: {
  label: string;
  accept: string;
  multiple?: boolean;
  disabled?: boolean;
  /** The id of what describes the picker, such as why it is disabled. */
  describedBy?: string;
  onPick: (files: File[]) => unknown;
}) {
  const id = createUniqueId();
  const [chosen, setChosen] = createSignal<File[]>([]);

  return (
    <div class="file-picker">
      <input
        id={id}
        type="file"
        accept={props.accept}
        multiple={props.multiple}
        disabled={props.disabled}
        aria-describedby={props.describedBy}
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])];
          e.currentTarget.value = "";
          if (files.length === 0) return;
          setChosen(files);
          const input = e.currentTarget;
          const picked = props.onPick(files);
          if (!(picked instanceof Promise)) return;
          void picked.then((taken: unknown) => {
            // A later pick has its own names: only these files' going clears them.
            if (taken === true && chosen() === files) setChosen([]);
            // Disabled while it worked, the input lost the focus to the page; it takes it back, unless moved on.
            const now = document.activeElement;
            if ((now === null || now === document.body) && input.isConnected && !input.disabled) input.focus();
          });
        }}
      />
      <label for={id} class="button button-row">
        {props.label}
      </label>
      <Show when={chosen().length > 0}>
        <p class="meta">
          {chosen().length === 1
            ? t("file.chosenOne", { name: chosen()[0]?.name ?? "" })
            : t("file.chosen", { count: String(chosen().length) })}
        </p>
      </Show>
    </div>
  );
}
