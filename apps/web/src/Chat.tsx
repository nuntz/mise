import type { ChatMessage, ChatWhere, Household } from "@mise/domain";
import { createEffect, createSignal, createUniqueId, For, on, onCleanup, onMount, Show } from "solid-js";
import type { MiseClient } from "./client";
import { confirmationTaps, TAP_REFUSALS, type TapRefusal } from "./confirmations";
import { keepFresh } from "./fresh";
import { Icon } from "./icons";
import { t } from "./messages";
import { NeedsConnection } from "./NeedsConnection";
import { Sheet, touch } from "./Sheet";
import { VoiceListening } from "./VoiceControls";
import type { OpenVoice } from "./voice";
import { createVoiceSession } from "./voiceSession";

/**
 * "Ask Mise", in the app header: a chat with the agent from whatever screen is open, which each
 * message names, with the Week it shows (`where`). Kitchen mode covers the header, so it has none.
 * The agent needs the connection: offline, the offline banner above the header says so, which it names
 * as its description (`offlineReasonId`, that sentence's id). With `voice`, the chat has a mic for a
 * Voice Session, whose times are on the `household`'s clock.
 */
export function Chat(props: {
  client: MiseClient;
  online: boolean;
  offlineReasonId: string;
  where: () => ChatWhere;
  voice?: OpenVoice;
  household?: Household | null;
  /** Just its icon, named for screen readers: the Week puts it at the end of its title's line. */
  iconOnly?: boolean;
}) {
  const [open, setOpen] = createSignal(false);

  return (
    <>
      <button
        type="button"
        class={props.iconOnly ? "icon-button" : "button-row"}
        aria-label={props.iconOnly ? t("chat.action") : undefined}
        title={props.iconOnly ? t("chat.action") : undefined}
        disabled={!props.online}
        aria-describedby={props.online ? undefined : props.offlineReasonId}
        onClick={() => setOpen(true)}
      >
        <Icon name="chat" />
        <Show when={!props.iconOnly}>{t("chat.action")}</Show>
      </button>
      <Show when={open()}>
        <ChatSheet
          client={props.client}
          online={props.online}
          where={props.where}
          voice={props.voice}
          household={props.household}
          onClose={() => setOpen(false)}
        />
      </Show>
    </>
  );
}

const ERRORS = {
  load: "app.error",
  answer: "chat.unanswered",
  ...TAP_REFUSALS,
  voice: "chat.voice.failed",
  voiceInUse: "chat.voice.inUse",
  voiceSpent: "chat.voice.spent",
  voiceOff: "chat.voice.off",
  voiceEnded: "chat.voice.ended",
} as const;

/** How near its end the log counts as at its end, for a rounded scroll position. */
const AT_END_PX = 8;

/** The message box's lines: two when empty, growing with its text up to four, past which it scrolls. */
const BOX_LINES = { least: 2, most: 4 } as const;

/** How far text that fits can read over its box, from a fractional line height's rounding. */
const ROUNDED_PX = 1;

/**
 * The Household's shared conversation with the agent, and a message to add to it; a sheet over the
 * page. Turns others send show as the conversation changes, and a turn Mise couldn't answer says so.
 * A call the agent asked to make that waits for a person shows as a button saying what it will do,
 * large while a Voice Session runs, since only a tap runs it (ADR 0024). A Voice Session's turns show
 * as they are answered; it ends with a tap, when the sheet closes, or when the page is hidden (a
 * locked phone turns the mic off). The mic shows only where voice is available, and says before a
 * tap why it can't start: someone else talking, the day's minutes spent, or voice turned off.
 * Offline, Send, the example and the mic are disabled, all described by one line under the composer
 * saying they need a connection; what's typed stays, to send once it's back (a message isn't held to
 * send later: ADR 0018 queues only Grocery changes).
 */
function ChatSheet(props: {
  client: MiseClient;
  online: boolean;
  where: () => ChatWhere;
  voice?: OpenVoice;
  household?: Household | null;
  onClose: () => void;
}) {
  const titleId = createUniqueId();
  const [turns, setTurns] = createSignal<ChatMessage[]>();
  const [draft, setDraft] = createSignal("");
  const [boxLines, setBoxLines] = createSignal<number>(BOX_LINES.least);
  const [waiting, setWaiting] = createSignal(false);
  const [error, setError] = createSignal<keyof typeof ERRORS>();
  const [tapping, setTapping] = createSignal(false);
  let log!: HTMLDivElement;
  let box!: HTMLTextAreaElement;
  let sendButton: HTMLButtonElement | undefined;

  // While a message waits for its answer, the turns shown keep it; the conversation is read again after.
  const refetch = keepFresh(
    props.client,
    ["chat"],
    () => props.client.conversation(),
    (conversation) => {
      if (!waiting()) setTurns(conversation);
    },
    () => {
      if (turns()) return;
      setTurns([]);
      setError("load");
    },
  );

  // The example, sent with a tap, leaves what's being typed in the box. Offline nothing is sent, and
  // what's typed stays for when the connection comes back.
  const send = async (example?: string) => {
    const text = (example ?? draft()).trim();
    const before = turns();
    if (!text || waiting() || !before || !props.online) return;
    setError(undefined);
    setWaiting(true);
    if (!example) setDraft("");
    // Their own, as the conversation read again will say. An own turn is named "You", so it needs no speaker.
    const sent: ChatMessage[] = [...before, { role: "member", speaker: null, own: true, text }];
    setTurns(sent);
    let answer: ChatMessage | undefined;
    try {
      const reply = await props.client.chat(text, props.where());
      if (reply.ok) answer = reply.value;
    } catch {
      // Shown as unanswered below.
    }
    setWaiting(false);
    if (answer) {
      setTurns([...sent, answer]);
      void refetch();
      return;
    }
    // Unanswered: the message goes back in the box to send again.
    setTurns(before);
    if (!example) setDraft(text);
    setError("answer");
  };

  // A tap on a confirmation runs the call the agent asked for, which only a person can (ADR 0024), or
  // cancels it.
  const taps = confirmationTaps(props.client);
  const tap = async (answer: () => Promise<TapRefusal | undefined>) => {
    if (tapping()) return;
    setError(undefined);
    setTapping(true);
    const refused = await answer();
    setTapping(false);
    if (refused) setError(refused);
    void refetch();
  };

  const voice = createVoiceSession({
    get client() {
      return props.client;
    },
    get online() {
      return props.online;
    },
    where: () => props.where(),
    get voice() {
      return props.voice;
    },
    get household() {
      return props.household;
    },
    onStarting: () => setError(undefined),
    onRefused: setError,
  });
  const talking = voice.talking;
  const micId = createUniqueId();
  const offlineId = createUniqueId();
  const alertId = createUniqueId();
  /** Whether Send shows: once there's a message to send. */
  const sendShown = () => draft().trim() !== "";
  /** Whether the mic shows: where voice is available, and not while a Voice Session runs. */
  const micOnScreen = () => !talking() && voice.micShown();
  /** Whether the example shows: in an empty conversation. */
  const exampleShown = () => turns()?.length === 0;
  /**
   * Whether Send, the mic or the example shows: offline, one line under the composer says why none of
   * them can work, and each names it as its description.
   */
  const connectedControlsShown = () => sendShown() || micOnScreen() || exampleShown();
  const offlineDescribedBy = () => (props.online ? undefined : offlineId);
  /** What the log's alert says, if one shows. */
  const alertText = () => {
    const failed = error();
    if (!failed) return undefined;
    return failed === "voiceInUse" && voice.speaker()
      ? t("chat.voice.talking", { name: voice.speaker() ?? "" })
      : t(ERRORS[failed], { time: voice.minutesBackAt() });
  };
  /** Whether a refused start's alert already says why the mic can't start, word for word. */
  const reasonInAlert = () => voice.micReason() !== undefined && voice.micReason() === alertText();
  /** Whether the mic's own reason shows under the composer: not offline, where the offline line says it. */
  const micReasonShown = () => micOnScreen() && props.online && voice.micReason() !== undefined && !reasonInAlert();
  /**
   * What says why the mic can't start, if it can't: offline, the offline line; otherwise its reason
   * under the composer, or the alert saying it.
   */
  const micDescribedBy = () => {
    if (!props.online) return offlineId;
    if (micReasonShown()) return micId;
    return reasonInAlert() ? alertId : undefined;
  };

  // The box fits its text, a line at a time up to its most, whenever its text changes: typed, cleared once
  // sent, or put back unanswered. Its rows set its height, so kitchen mode's larger type sizes the lines.
  // Text taller than the box overflows by a whole line, past a rounded pixel. Measuring shortens the box
  // and lengthens the log for a moment, which a browser may scroll back to fit, so the log's place is put
  // back after. `boxLines` keeps the count for the log's end to follow.
  const fitBox = () => {
    const place = log.scrollTop;
    box.rows = BOX_LINES.least;
    while (box.rows < BOX_LINES.most && box.scrollHeight - box.clientHeight > ROUNDED_PX) box.rows++;
    log.scrollTop = place;
    setBoxLines(box.rows);
  };
  createEffect(on(draft, fitBox, { defer: true }));
  // A box made wider or narrower wraps its text anew, so it fits it again: the mic hidden while this
  // device's Voice Session runs and back after it, a phone turned. Its own height, which fitting changes,
  // is no reason to.
  onMount(() => {
    if (typeof ResizeObserver === "undefined") return;
    let width: number | undefined;
    const observer = new ResizeObserver(([entry]) => {
      const now = entry?.borderBoxSize?.[0]?.inlineSize ?? box.offsetWidth;
      if (width !== undefined && now !== width) fitBox();
      width = now;
    });
    observer.observe(box);
    onCleanup(() => observer.disconnect());
  });

  // The newest turn, the note that Mise is thinking, or what went wrong.
  const showEnd = () =>
    (
      log.querySelector('[role="alert"]') ??
      log.querySelector('[role="status"]') ??
      log.querySelector(".chat-turns > li:last-child")
    )?.scrollIntoView?.({ block: "end" });
  // Whether the person is at the log's end, rather than scrolled back through earlier turns.
  let atEnd = true;
  // The end stays in view as the conversation grows.
  createEffect(() => {
    turns();
    waiting();
    error();
    showEnd();
  });
  // And as the composer under it grows, by the message box's lines, a Voice Session's line, the mic's reason,
  // which others' sessions change, or the offline line: only for someone at the end, never pulling back
  // someone reading earlier turns.
  createEffect(
    on(
      [boxLines, talking, voice.micReason, () => !props.online && connectedControlsShown()],
      () => {
        if (atEnd) showEnd();
      },
      { defer: true },
    ),
  );

  return (
    <Sheet labelledBy={titleId} class="sheet-chat" onEscape={() => props.onClose()}>
      <div class="sheet-header">
        <div class="page-heading">
          <p class="overline">{t("chat.overline")}</p>
          <h2 id={titleId} class="dish-title">
            {t("chat.title")}
          </h2>
        </div>
        <button type="button" class="icon-button" aria-label={t("chat.close")} onClick={() => props.onClose()}>
          <Icon name="close" />
        </button>
      </div>
      {/* Only the conversation scrolls: the close button and the message box stay in reach. */}
      <div
        class="sheet-body chat-log"
        ref={log}
        onScroll={() => {
          atEnd = log.scrollTop + log.clientHeight >= log.scrollHeight - AT_END_PX;
        }}
      >
        <Show when={turns()} fallback={<p>{t("app.loading")}</p>}>
          {(shown) => (
            <Show
              when={shown().length > 0}
              fallback={
                <div class="stack">
                  <p class="body-muted">{t("chat.empty")}</p>
                  {/* The example asks itself with a tap. */}
                  <div class="chips">
                    <button
                      type="button"
                      class="chip-button"
                      disabled={waiting() || !props.online}
                      aria-describedby={offlineDescribedBy()}
                      onClick={() => void send(t("chat.example"))}
                    >
                      <span class="chip">{t("chat.example")}</span>
                    </button>
                  </div>
                </div>
              }
            >
              <ol class="chat-turns">
                <For each={shown()}>
                  {(turn) =>
                    turn.role === "confirmation" ? (
                      <li
                        class={`chat-turn chat-turn-confirmation chat-confirmation-${turn.status}`}
                        classList={{ "chat-confirmation-voice": talking() }}
                      >
                        <span class="chat-speaker">
                          {t(`chat.confirmation.${turn.status}`)}
                          <span class="visually-hidden">: </span>
                        </span>
                        <Show when={turn.status === "pending"} fallback={<span>{turn.summary}</span>}>
                          <div class="chat-confirmation-actions">
                            <button
                              type="button"
                              classList={{ "button-secondary button-block": talking() }}
                              disabled={tapping()}
                              onClick={() => void tap(() => taps.confirm(turn.id))}
                            >
                              {turn.summary}
                            </button>
                            <button
                              type="button"
                              class="button-quiet"
                              disabled={tapping()}
                              aria-label={t("chat.confirmation.cancelLabel", { summary: turn.summary })}
                              onClick={() => void tap(() => taps.cancel(turn.id))}
                            >
                              {t("chat.confirmation.cancel")}
                            </button>
                          </div>
                        </Show>
                      </li>
                    ) : (
                      <li
                        class={`chat-turn chat-turn-${turn.role}`}
                        classList={{ "chat-turn-own": turn.role === "member" && turn.own }}
                      >
                        <span class="chat-speaker">
                          {turn.role === "agent"
                            ? t("chat.speaker.agent")
                            : turn.own
                              ? t("chat.speaker.you")
                              : (turn.speaker ?? t("chat.speaker.someone"))}
                          <span class="visually-hidden">: </span>
                        </span>
                        {turn.text}
                        <Show when={turn.role === "member" && turn.unanswered}>
                          <small class="chat-unanswered">
                            <span class="visually-hidden"> (</span>
                            {t("chat.notAnswered")}
                            <span class="visually-hidden">)</span>
                          </small>
                        </Show>
                      </li>
                    )
                  }
                </For>
              </ol>
            </Show>
          )}
        </Show>
        <Show when={waiting()}>
          <p class="meta" role="status">
            {t("chat.waiting")}
          </p>
        </Show>
        {/* Nothing the chat can fail at loses anything: a caution, never warn. */}
        <Show when={error()}>
          <p id={alertId} class="banner banner-amber" role="alert">
            {alertText()}
          </p>
        </Show>
      </div>
      <div class="chat-composer">
        <VoiceListening voice={voice} />
        <form
          class="chat-form"
          onSubmit={(event) => {
            event.preventDefault();
            // Send hides with the message it sent; the focus it held goes back to the box, not the page,
            // except on a touch screen, where the keyboard would cover the answer.
            if (document.activeElement === sendButton && !touch()) box.focus();
            void send();
          }}
        >
          <textarea
            ref={box}
            rows={boxLines()}
            aria-label={t("chat.message")}
            value={draft()}
            onInput={(event) => setDraft(event.currentTarget.value)}
            onKeyDown={(event) => {
              // Enter sends; Shift+Enter starts a new line.
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void send();
              }
            }}
          />
          <Show when={micOnScreen()}>
            <button
              type="button"
              class="icon-button mic"
              aria-label={t("chat.voice.start")}
              disabled={voice.micReason() !== undefined}
              aria-describedby={micDescribedBy()}
              onClick={() => void voice.start()}
            >
              <Icon name="mic" />
            </button>
          </Show>
          <Show when={sendShown()}>
            <button
              ref={sendButton}
              type="submit"
              class="icon-button chat-send"
              aria-label={t("chat.send")}
              disabled={waiting() || turns() === undefined || !props.online}
              aria-describedby={offlineDescribedBy()}
            >
              <Icon name="arrowUp" />
            </button>
          </Show>
        </form>
        {/* Under the composer, not beside the mic, where it would squeeze the message box; not while
            a refused start's alert says the same. Offline, one line says it for the mic, Send and the example. */}
        <Show when={micReasonShown()}>
          <p id={micId} class="control-reason">
            {voice.micReason()}
          </p>
        </Show>
        <Show when={connectedControlsShown()}>
          <NeedsConnection id={offlineId} online={props.online} />
        </Show>
        <small>{t("chat.disclaimer")}</small>
      </div>
    </Sheet>
  );
}
