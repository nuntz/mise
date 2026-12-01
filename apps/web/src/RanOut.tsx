import type { Staple, StapleStatus } from "@mise/domain";
import { createSignal, createUniqueId, For, onCleanup, Show } from "solid-js";
import type { MiseClient } from "./client";
import { keepFresh } from "./fresh";
import { Icon } from "./icons";
import { nameMatches } from "./items";
import { nameText, t } from "./messages";
import { NeedsConnection } from "./NeedsConnection";
import { StapleStatusChip } from "./Pantry";
import { Sheet } from "./Sheet";

/** How long the note saying what was recorded stays up. */
const NOTE_MS = 6000;

/**
 * "Ran out", in the app header: records any Staple low or out the moment it runs out, from whatever
 * screen is open. It needs the connection: offline, only Grocery Lists can be changed.
 */
export function RanOut(props: {
  client: MiseClient;
  online: boolean;
  /** Just its icon, named for screen readers: the Week puts it at the end of its title's line. */
  iconOnly?: boolean;
}) {
  const [open, setOpen] = createSignal(false);
  const [note, setNote] = createSignal<string>();
  const reasonId = createUniqueId();
  let timer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(timer));

  const recorded = (staple: Staple, status: StapleStatus) => {
    setOpen(false);
    setNote(t(`ranOut.recorded.${status === "out" ? "out" : "low"}`, { name: staple.name }));
    clearTimeout(timer);
    timer = setTimeout(() => setNote(undefined), NOTE_MS);
  };

  return (
    <>
      <Show when={note()}>
        <p class="app-header-note" role="status">
          {note()}
        </p>
      </Show>
      <div class="control">
        <button
          type="button"
          class={props.iconOnly ? "icon-button" : "button-row"}
          aria-label={props.iconOnly ? t("ranOut.action") : undefined}
          title={props.iconOnly ? t("ranOut.action") : undefined}
          disabled={!props.online}
          aria-describedby={props.online ? undefined : reasonId}
          onClick={() => {
            setNote(undefined);
            setOpen(true);
          }}
        >
          <Icon name="low" />
          <Show when={!props.iconOnly}>{t("ranOut.action")}</Show>
        </button>
        <NeedsConnection id={reasonId} online={props.online} />
      </div>
      <Show when={open()}>
        <Picker client={props.client} online={props.online} onRecorded={recorded} onClose={() => setOpen(false)} />
      </Show>
    </>
  );
}

/** The Household's Staples to search, each to record low or out; a sheet over the page. */
function Picker(props: {
  client: MiseClient;
  online: boolean;
  onRecorded: (staple: Staple, status: StapleStatus) => void;
  onClose: () => void;
}) {
  const titleId = createUniqueId();
  const [staples, setStaples] = createSignal<Staple[]>();
  const [query, setQuery] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal(false);

  keepFresh(
    props.client,
    ["grocery"],
    () => props.client.call("list_staples", {}),
    (result) => {
      setError(!result.ok);
      if (result.ok) setStaples(result.value);
    },
    () => setError(true),
  );

  const shown = () => {
    return (staples() ?? []).filter((staple) => nameMatches([staple.name], query(), "part"));
  };

  const record = async (staple: Staple, status: StapleStatus) => {
    setBusy(true);
    try {
      const result = await props.client.call("record_staple_status", {
        item: staple.item,
        status,
        at: new Date().toISOString(),
      });
      setError(!result.ok);
      if (result.ok) props.onRecorded(staple, status);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet labelledBy={titleId} class="ran-out-picker" onEscape={() => props.onClose()}>
      <div class="sheet-header">
        <div class="page-heading">
          <p class="overline">{t("ranOut.overline")}</p>
          <h2 id={titleId} class="dish-title">
            {t("ranOut.title")}
          </h2>
        </div>
        <button type="button" class="icon-button" aria-label={t("ranOut.close")} onClick={() => props.onClose()}>
          <Icon name="close" />
        </button>
      </div>
      <div class="sheet-body">
        <label>
          {t("ranOut.search")}
          <input type="search" value={query()} onInput={(event) => setQuery(event.currentTarget.value)} />
        </label>
        <Show when={!props.online}>
          <p class="banner banner-amber" role="status">
            {t("ranOut.needsConnection")}
          </p>
        </Show>
        {/* The Staples are listed again on the next change, and one not recorded can be tapped again:
            nothing is lost, so amber. */}
        <Show when={error()}>
          <p class="banner banner-amber" role="alert">
            {t("app.error")}
          </p>
        </Show>
        <Show when={staples()} fallback={<Show when={!error()}>{<p>{t("app.loading")}</p>}</Show>}>
          {(all) => (
            <Show when={all().length > 0} fallback={<p>{t("pantry.noStaples")}</p>}>
              <ul class="rows">
                <For each={shown()} fallback={<li>{t("ranOut.noMatch", { query: query().trim() })}</li>}>
                  {(staple) => (
                    <li>
                      <fieldset class="row" aria-label={nameText(staple.name)}>
                        <span class="row-body">
                          <span class="row-title name">{nameText(staple.name)}</span>
                          <span class="row-meta">{t(`location.${staple.location}`)}</span>
                          <span class="chips">
                            <StapleStatusChip status={staple.status} />
                          </span>
                        </span>
                        <For each={["low", "out"] as const}>
                          {(status) => (
                            <button
                              type="button"
                              class="button-row"
                              disabled={busy() || !props.online}
                              aria-pressed={staple.status === status}
                              onClick={() => record(staple, status)}
                            >
                              {t(`staple.${status}`)}
                            </button>
                          )}
                        </For>
                      </fieldset>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          )}
        </Show>
      </div>
    </Sheet>
  );
}
