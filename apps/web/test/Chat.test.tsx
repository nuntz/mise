import {
  type ChatMessage,
  type ChatReply,
  type ChatWhere,
  currentWeek,
  DEFAULT_EFFORT_BUDGETS,
  type Household,
  STORE_SECTIONS,
  type ToolResult,
  type VoiceAvailability,
  type VoiceStartReply,
} from "@mise/domain";
import { render, screen, waitFor, within } from "@solidjs/testing-library";
import userEvent from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { afterEach, expect, onTestFinished, test } from "vitest";
import { App } from "../src/App";
import { Chat } from "../src/Chat";
import type { MiseClient } from "../src/client";
import type { OpenVoice } from "../src/voice";
import { createFakeClient } from "./fakeClient";
import { fakeVoice } from "./fakeVoice";
import { fakeWakeLock } from "./fakeWakeLock";
import { tone } from "./tones";

const household: Household = {
  name: "The Tremblays",
  timezone: "America/Vancouver",
  dinnerTime: "18:00",
  weekStartsOn: "monday",
  weekStartChanges: [],
  units: "metric",
  locale: "en-CA",
  voiceMinutesPerDay: 30,
  members: [],
  effortBudgets: DEFAULT_EFFORT_BUDGETS,
  storeSections: [...STORE_SECTIONS],
};

/**
 * A client for Robin's device, in a Household whose conversation with the agent starts as `earlier`;
 * each message gets `reply`, and joins the conversation as Robin's own with the agent's answer, or
 * unanswered, as the household keeps it. A tap on a confirmation gets `confirm`. A Voice Session is
 * started and ended with `voice`.
 */
function fakeClient(
  earlier: ChatMessage[],
  reply: (text: string) => Promise<ChatReply>,
  confirm: (id: number) => ToolResult<unknown> = () => {
    throw new Error("Unexpected confirm");
  },
  voice: Partial<Pick<MiseClient, "startVoice" | "moveVoice" | "endVoice" | "voiceAvailability">> = {},
) {
  const conversation = [...earlier];
  const confirmed: number[] = [];
  const cancelled: number[] = [];
  const sent: string[] = [];
  const sentFrom: ChatWhere[] = [];
  const fake = createFakeClient(
    async (name, input) => {
      switch (name) {
        case "get_household":
          return { ok: true, value: household };
        case "get_caller":
          return { ok: true, value: null };
        case "get_week":
          return { ok: false, error: { code: "not_found", message: "" } };
        case "get_grocery_list":
          return { ok: true, value: null };
        case "list_due_staples":
          return { ok: true, value: { due: 0, staples: [] } };
        case "cancel_confirmation": {
          const id = input.id as number;
          cancelled.push(id);
          const index = conversation.findIndex((message) => message.role === "confirmation" && message.id === id);
          const turn = conversation[index];
          if (turn?.role !== "confirmation") return { ok: false, error: { code: "not_found", message: "" } };
          conversation[index] = { ...turn, status: "cancelled" };
          // The household announces the conversation once a confirmation is cancelled.
          queueMicrotask(() => fake.notify("chat"));
          return { ok: true, value: { id, summary: turn.summary } };
        }
        default:
          throw new Error(`Unexpected tool ${name}`);
      }
    },
    {
      conversation: async () => [...conversation],
      chat: async (text, where) => {
        sent.push(text);
        sentFrom.push(where);
        const answer = await reply(text);
        if (answer.ok) conversation.push({ role: "member", speaker: "Robin", text, own: true }, answer.value);
        else if (answer.error.code === "unanswered") {
          // The household keeps a turn it couldn't answer, and announces the conversation.
          conversation.push({ role: "member", speaker: "Robin", text, own: true, unanswered: true });
          queueMicrotask(() => fake.notify("chat"));
        }
        return answer;
      },
      confirm: async (id) => {
        confirmed.push(id);
        return confirm(id);
      },
      ...voice,
    },
  );
  return { ...fake, sent, sentFrom, conversation, confirmed, cancelled };
}

function messageBox(chat: HTMLElement): HTMLTextAreaElement {
  return within(chat).getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
}

async function openChat() {
  await userEvent.click(await screen.findByRole("button", { name: "Ask Mise" }));
  return screen.findByRole("dialog", { name: "Ask Mise" });
}

test("the chat opens from the header with the conversation so far, each turn saying who said it", async () => {
  const { client } = fakeClient(
    [
      { role: "member", speaker: "Robin", text: "What's for dinner Monday?" },
      { role: "agent", text: "Dal." },
      { role: "member", speaker: null, text: "And Tuesday?" },
    ],
    async () => ({ ok: true, value: { role: "agent", text: "" } }),
  );
  render(() => <App client={client} />);

  const chat = await openChat();

  const turns = await within(chat).findAllByRole("listitem");
  expect(turns.map((turn) => turn.textContent)).toEqual([
    "Robin: What's for dinner Monday?",
    "Mise: Dal.",
    "Someone: And Tuesday?",
  ]);
});

/** Each turn the chat shows, by its text, and on which side: the Caller's own on the right. */
function sides(chat: HTMLElement) {
  return within(chat)
    .getAllByRole("listitem")
    .map((turn) => `${turn.classList.contains("chat-turn-own") ? "right" : "left"} ${turn.textContent}`);
}

test("the Caller's own turns are on the right as You, others' on the left by name, before and after the conversation is read again", async () => {
  let answer!: (reply: ChatReply) => void;
  const { client } = fakeClient(
    [
      { role: "member", speaker: "Alex", text: "What's for dinner Thursday?" },
      { role: "agent", text: "Dal." },
      { role: "member", speaker: "Robin", text: "We're out of cumin", own: true },
      { role: "agent", text: "Cumin goes on the list." },
      { role: "member", speaker: null, text: "Plan Friday" },
    ],
    () => new Promise((resolve) => (answer = resolve)),
  );
  let reads = 0;
  const read = client.conversation;
  client.conversation = () => {
    reads++;
    return read();
  };
  render(() => <App client={client} />);
  const chat = await openChat();
  await within(chat).findByText("Plan Friday");
  const before = [
    "left Alex: What's for dinner Thursday?",
    "left Mise: Dal.",
    "right You: We're out of cumin",
    "left Mise: Cumin goes on the list.",
    "left Someone: Plan Friday",
  ];
  expect(sides(chat)).toEqual(before);

  await userEvent.type(messageBox(chat), "And Saturday?");
  await userEvent.click(within(chat).getByRole("button", { name: "Send" }));
  await within(chat).findByText("Mise is thinking…");
  expect(sides(chat)).toEqual([...before, "right You: And Saturday?"]);

  const readsBefore = reads;
  answer({ ok: true, value: { role: "agent", text: "Saturday is Dal again." } });

  // The conversation, read again once answered, names the turn the same.
  await waitFor(() => expect(reads).toBe(readsBefore + 1));
  await waitFor(() =>
    expect(sides(chat)).toEqual([...before, "right You: And Saturday?", "left Mise: Saturday is Dal again."]),
  );
});

/** What the chat last scrolled into view, by its text; jsdom has no scrolling of its own. */
function watchScrolling() {
  const scrolled: string[] = [];
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this.textContent ?? "");
  };
  return { last: () => scrolled.at(-1), count: () => scrolled.length };
}

/**
 * The message box as a browser would lay it out, since the test's page doesn't: 30 characters to a line
 * of 20px, or `perLine`, taller than its rows once its text is, and a pixel over even when its text
 * fits, as a fractional line height can round.
 */
function layOutBox(box: HTMLTextAreaElement, perLine: () => number = () => 30) {
  const lines = () =>
    box.value.split("\n").reduce((sum, text) => sum + Math.max(1, Math.ceil(text.length / perLine())), 0);
  Object.defineProperties(box, {
    clientHeight: { get: () => box.rows * 20, configurable: true },
    scrollHeight: { get: () => Math.max(box.rows, lines()) * 20 + 1, configurable: true },
  });
}

/** A message two lines long in the box `layOutBox` lays out, and what makes it three. */
const TWO_LINES = "Can Friday be something quicker? Sam has practice";
const THIRD_LINE = " until six, and no olives";

afterEach(() => {
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  delete (window as { matchMedia?: unknown }).matchMedia;
});

test("the chat opens at its newest turn and follows the conversation as it grows", async () => {
  const scrolling = watchScrolling();
  let answer!: (reply: ChatReply) => void;
  const { client } = fakeClient(
    [
      { role: "member", speaker: "Robin", text: "What's for dinner Monday?" },
      { role: "agent", text: "Dal." },
    ],
    () => new Promise((resolve) => (answer = resolve)),
  );
  render(() => <App client={client} />);
  const chat = await openChat();
  await within(chat).findByText("Dal.");

  expect(scrolling.last()).toBe("Mise: Dal.");

  await userEvent.type(messageBox(chat), "And Tuesday?");
  await userEvent.click(within(chat).getByRole("button", { name: "Send" }));
  expect(scrolling.last()).toBe("Mise is thinking…");

  answer({ ok: true, value: { role: "agent", text: "Pasta." } });
  await within(chat).findByText("Pasta.");
  expect(scrolling.last()).toBe("Mise: Pasta.");
});

test("as the message box grows a line, the log above it keeps its newest turn in view", async () => {
  const scrolling = watchScrolling();
  const { client } = fakeClient(
    [
      { role: "member", speaker: "Robin", text: "What's for dinner Monday?" },
      { role: "agent", text: "Dal." },
    ],
    async () => ({ ok: true, value: { role: "agent", text: "" } }),
  );
  render(() => <App client={client} />);
  const chat = await openChat();
  await within(chat).findByText("Dal.");
  const box = messageBox(chat);
  layOutBox(box);
  // Two lines of text, which the box already has room for.
  await userEvent.type(box, TWO_LINES);
  const before = scrolling.count();

  await userEvent.type(box, THIRD_LINE);

  expect(box.rows).toBe(3);
  expect(scrolling.count()).toBeGreaterThan(before);
  expect(scrolling.last()).toBe("Mise: Dal.");
});

test("a message shows at once, then the agent's answer", async () => {
  let answer!: (reply: ChatReply) => void;
  const { client, sent } = fakeClient([], () => new Promise((resolve) => (answer = resolve)));
  render(() => <App client={client} />);
  const chat = await openChat();

  await userEvent.type(messageBox(chat), "What's for dinner Thursday?");
  await userEvent.click(within(chat).getByRole("button", { name: "Send" }));

  expect(sent).toEqual(["What's for dinner Thursday?"]);
  expect(messageBox(chat).value).toBe("");
  expect(within(chat).getByText("What's for dinner Thursday?")).toBeTruthy();
  expect(within(chat).getByRole("status").textContent).toBe("Mise is thinking…");

  answer({ ok: true, value: { role: "agent", text: "Lemon chicken." } });

  expect(await within(chat).findByText("Lemon chicken.")).toBeTruthy();
  expect(within(chat).queryByText("Mise is thinking…")).toBeNull();
});

test("in an empty conversation, the example question is a chip that sends it", async () => {
  const { client, sent } = fakeClient([], async () => ({ ok: true, value: { role: "agent", text: "Lemon chicken." } }));
  render(() => <App client={client} />);
  const chat = await openChat();

  await userEvent.click(await within(chat).findByRole("button", { name: "What's for dinner Thursday?" }));

  expect(sent).toEqual(["What's for dinner Thursday?"]);
  expect(await within(chat).findByText("Lemon chicken.")).toBeTruthy();
  expect(within(chat).queryByRole("button", { name: "What's for dinner Thursday?" })).toBeNull();
});

test("tapping the example keeps what someone had started typing", async () => {
  const { client, sent } = fakeClient([], async () => ({
    ok: false,
    error: { code: "unanswered", message: "model_error" },
  }));
  render(() => <App client={client} />);
  const chat = await openChat();
  await userEvent.type(messageBox(chat), "Is Friday");

  await userEvent.click(within(chat).getByRole("button", { name: "What's for dinner Thursday?" }));

  expect(sent).toEqual(["What's for dinner Thursday?"]);
  await within(chat).findByRole("alert");
  expect(messageBox(chat).value).toBe("Is Friday");
});

test("the send button shows once there's a message, and the AI disclosure stays", async () => {
  const { client } = fakeClient([], async () => ({ ok: true, value: { role: "agent", text: "" } }));
  render(() => <App client={client} />);
  const chat = await openChat();
  await within(chat).findByRole("button", { name: "What's for dinner Thursday?" });

  expect(within(chat).queryByRole("button", { name: "Send" })).toBeNull();
  await userEvent.type(messageBox(chat), "What's on Friday?");
  expect(within(chat).getByRole("button", { name: "Send" })).toBeTruthy();
  await userEvent.clear(messageBox(chat));
  expect(within(chat).queryByRole("button", { name: "Send" })).toBeNull();
  expect(
    within(chat).getByText("Mise's answers come from an AI model reading your plan. Check anything that matters."),
  ).toBeTruthy();
});

test("the message box grows a line at a time with its text, up to four lines, and is two again once sent", async () => {
  const { client } = fakeClient([], async () => ({ ok: true, value: { role: "agent", text: "Dal." } }));
  render(() => <App client={client} />);
  const chat = await openChat();
  const box = messageBox(chat);
  layOutBox(box);
  expect(box.rows).toBe(2);

  await userEvent.type(box, TWO_LINES);
  expect(box.rows).toBe(2);
  await userEvent.type(box, THIRD_LINE);
  expect(box.rows).toBe(3);
  // Five lines.
  await userEvent.type(box, " please, or capers or anchovies either. Thanks!");
  expect(box.rows).toBe(4);

  await userEvent.click(within(chat).getByRole("button", { name: "Send" }));
  await within(chat).findByText("Dal.");
  expect(box.value).toBe("");
  expect(box.rows).toBe(2);
});

test("the message box fits its text again once it turns narrower or wider, as when the mic comes back", async () => {
  // The browser's word on each element's width, since the test's page lays nothing out.
  const observed = new Map<Element, (width: number) => void>();
  const original = Object.getOwnPropertyDescriptor(window, "ResizeObserver");
  onTestFinished(() => {
    if (original) Object.defineProperty(window, "ResizeObserver", original);
    else Reflect.deleteProperty(window, "ResizeObserver");
  });
  window.ResizeObserver = class {
    constructor(private readonly callback: ResizeObserverCallback) {}
    observe(element: Element) {
      const resize = (width: number) =>
        this.callback([{ borderBoxSize: [{ inlineSize: width, blockSize: 40 }] } as never], this as never);
      observed.set(element, resize);
      resize(300);
    }
    unobserve() {}
    disconnect() {}
  } as never;
  const { client } = fakeClient([], async () => ({ ok: true, value: { role: "agent", text: "Dal." } }));
  render(() => <App client={client} />);
  const chat = await openChat();
  const box = messageBox(chat);
  let perLine = 30;
  layOutBox(box, () => perLine);
  await userEvent.type(box, TWO_LINES + THIRD_LINE);
  expect(box.rows).toBe(3);

  perLine = 20;
  observed.get(box)?.(200);
  expect(box.rows).toBe(4);

  perLine = 40;
  observed.get(box)?.(400);
  expect(box.rows).toBe(2);
});

test("a message put back after going unanswered shows whole in the box again", async () => {
  const { client } = fakeClient([], async () => ({ ok: false, error: { code: "unanswered", message: "model_error" } }));
  render(() => <App client={client} />);
  const chat = await openChat();
  const box = messageBox(chat);
  layOutBox(box);
  await userEvent.type(box, TWO_LINES + THIRD_LINE);

  await userEvent.click(within(chat).getByRole("button", { name: "Send" }));

  await within(chat).findByRole("alert");
  expect(box.value).toBe(TWO_LINES + THIRD_LINE);
  expect(box.rows).toBe(3);
});

test("sent from the Send button by keyboard, the message leaves focus in the box for the next one", async () => {
  const { client } = fakeClient([], async () => ({ ok: true, value: { role: "agent", text: "Dal." } }));
  render(() => <App client={client} />);
  const chat = await openChat();
  await within(chat).findByRole("button", { name: "What's for dinner Thursday?" });

  await userEvent.type(messageBox(chat), "What's on Friday?");
  await userEvent.tab();
  expect(document.activeElement).toBe(within(chat).getByRole("button", { name: "Send" }));
  await userEvent.keyboard("{Enter}");

  await within(chat).findByText("Dal.");
  expect(document.activeElement).toBe(messageBox(chat));
});

test("a message the agent could not answer says so as a caution, and stays to send again", async () => {
  const { client } = fakeClient([], async () => ({ ok: false, error: { code: "unanswered", message: "model_error" } }));
  render(() => <App client={client} />);
  const chat = await openChat();

  await userEvent.type(messageBox(chat), "What's for dinner?");
  await userEvent.click(within(chat).getByRole("button", { name: "Send" }));

  const alert = await within(chat).findByRole("alert");
  expect(alert.textContent).toBe("Mise couldn't answer that. Try again.");
  // Nothing was lost and it can be sent again: amber, as warn is kept for a safety conflict or Out.
  expect(tone(alert)).toBe("caution");
  expect(messageBox(chat).value).toBe("What's for dinner?");
  await waitFor(() =>
    expect(
      within(chat)
        .getAllByRole("listitem")
        .map((turn) => turn.textContent),
    ).toEqual(["You: What's for dinner? (Not answered)"]),
  );
});

test("a conversation that can't be read says so as a caution, as Ran out's picker does", async () => {
  const fake = fakeClient([], async () => ({ ok: true, value: { role: "agent", text: "" } }));
  fake.client.conversation = async () => {
    throw new Error("Request timed out");
  };
  render(() => <App client={fake.client} />);
  const chat = await openChat();

  const alert = await within(chat).findByRole("alert");
  expect(alert.textContent).toBe("Something went wrong talking to Mise. It will retry when the connection comes back.");
  // The chat reads it again on the next change: a caution, not the warn of a safety conflict.
  expect(tone(alert)).toBe("caution");
});

test("a turn Mise couldn't answer shows as not answered among the others", async () => {
  const { client } = fakeClient(
    [
      { role: "member", speaker: "Robin", text: "Plan Friday", unanswered: true },
      { role: "member", speaker: "Alex", text: "Plan Saturday" },
      { role: "agent", text: "Saturday is Dal." },
    ],
    async () => ({ ok: true, value: { role: "agent", text: "" } }),
  );
  render(() => <App client={client} />);

  const chat = await openChat();

  const turns = await within(chat).findAllByRole("listitem");
  expect(turns.map((turn) => turn.textContent)).toEqual([
    "Robin: Plan Friday (Not answered)",
    "Alex: Plan Saturday",
    "Mise: Saturday is Dal.",
  ]);
});

test("offline, the chat can't be opened, and the offline banner above Ask Mise is its reason", async () => {
  const { client, goOffline } = fakeClient([], async () => ({ ok: true, value: { role: "agent", text: "" } }));
  render(() => <App client={client} />);
  const button = (await screen.findByRole("button", { name: "Ask Mise" })) as HTMLButtonElement;

  goOffline();

  expect(button.disabled).toBe(true);
  // The banner already says why, so the header doesn't say it again under each action.
  const reason = document.getElementById(String(button.getAttribute("aria-describedby")));
  expect(reason?.textContent).toBe(
    "Offline: showing what was last loaded. Ticks and lines you add are kept and sync when the connection comes back.",
  );
  expect(within(button.closest("header") as HTMLElement).queryByText("Needs a connection.")).toBeNull();
});

test("with the chat open, losing the connection disables Send and the example, says why, and keeps the message", async () => {
  const fake = fakeClient([], async () => ({ ok: true, value: { role: "agent", text: "Dal." } }));
  const asked: string[] = [];
  const chat = fake.client.chat;
  fake.client.chat = (text, where) => {
    asked.push(text);
    return chat(text, where);
  };
  render(() => <App client={fake.client} />);
  const sheet = await openChat();
  const example = (await within(sheet).findByRole("button", {
    name: "What's for dinner Thursday?",
  })) as HTMLButtonElement;
  await userEvent.type(messageBox(sheet), "What's on Friday?");
  const send = within(sheet).getByRole("button", { name: "Send" }) as HTMLButtonElement;

  fake.goOffline();

  await waitFor(() => expect(send.disabled).toBe(true));
  expect(example.disabled).toBe(true);
  const reason = document.getElementById(String(send.getAttribute("aria-describedby")));
  expect(reason?.textContent).toBe("Needs a connection.");
  expect(example.getAttribute("aria-describedby")).toBe(reason?.id);
  expect(within(sheet).getAllByText("Needs a connection.")).toHaveLength(1);
  // Enter sends nothing, and what's typed stays to send once the connection is back.
  await userEvent.type(messageBox(sheet), "{Enter}");
  expect(asked).toEqual([]);
  expect(messageBox(sheet).value).toBe("What's on Friday?");

  fake.goOnline();

  await waitFor(() => expect(send.disabled).toBe(false));
  expect(send.getAttribute("aria-describedby")).toBeNull();
  expect(within(sheet).queryByText("Needs a connection.")).toBeNull();
  await userEvent.click(send);
  expect(await within(sheet).findByText("Dal.")).toBeTruthy();
  expect(asked).toEqual(["What's on Friday?"]);
});

test("offline, the chat says it needs a connection under a control that can't work, not under nothing", async () => {
  const { client, goOffline } = fakeClient(
    [
      { role: "member", speaker: "Alex", text: "Plan Saturday" },
      { role: "agent", text: "Saturday is Dal." },
    ],
    async () => ({ ok: true, value: { role: "agent", text: "" } }),
  );
  render(() => <App client={client} />);
  const chat = await openChat();
  await within(chat).findByText("Saturday is Dal.");

  goOffline();

  // No mic where voice isn't available, no example in a conversation under way, and nothing to send.
  await screen.findByText(/^Offline: showing what was last loaded/);
  expect(within(chat).queryByText("Needs a connection.")).toBeNull();
  await userEvent.type(messageBox(chat), "What's on Friday?");
  const send = within(chat).getByRole("button", { name: "Send" }) as HTMLButtonElement;
  expect(send.disabled).toBe(true);
  expect(document.getElementById(String(send.getAttribute("aria-describedby")))?.textContent).toBe(
    "Needs a connection.",
  );
});

/** A screen touched by a finger, where focusing a field brings up the keyboard; jsdom has no `matchMedia`. */
function touchScreen() {
  window.matchMedia = (query: string) => ({ matches: query === "(pointer: coarse)" }) as MediaQueryList;
}

test("on a touch screen, a tap on Send that focused it doesn't bring the keyboard back over the answer", async () => {
  touchScreen();
  const { client } = fakeClient([], async () => ({ ok: true, value: { role: "agent", text: "Dal." } }));
  render(() => <App client={client} />);
  const chat = await openChat();
  await within(chat).findByRole("button", { name: "What's for dinner Thursday?" });

  await userEvent.type(messageBox(chat), "What's on Friday?");
  // Android focuses a tapped button.
  const send = within(chat).getByRole("button", { name: "Send" });
  send.focus();
  await userEvent.keyboard("{Enter}");

  await within(chat).findByText("Dal.");
  expect(document.activeElement).not.toBe(messageBox(chat));
});

test("with a mouse, the chat opens ready to type", async () => {
  const { client } = fakeClient([], async () => ({ ok: true, value: { role: "agent", text: "" } }));
  render(() => <App client={client} />);

  const chat = await openChat();

  await waitFor(() => expect(document.activeElement).toBe(messageBox(chat)));
});

test("on a touch screen, the chat opens on the conversation, not the keyboard", async () => {
  touchScreen();
  const { client } = fakeClient([], async () => ({ ok: true, value: { role: "agent", text: "" } }));
  render(() => <App client={client} />);

  const chat = await openChat();

  await waitFor(() => expect(document.activeElement).toBe(chat));
});

test("the chat closes with its close button", async () => {
  const { client } = fakeClient([], async () => ({ ok: true, value: { role: "agent", text: "" } }));
  render(() => <App client={client} />);
  await openChat();

  await userEvent.click(screen.getByRole("button", { name: "Close the chat" }));

  expect(screen.queryByRole("dialog", { name: "Ask Mise" })).toBeNull();
});

test("closing the chat puts the focus back on Ask Mise", async () => {
  const { client } = fakeClient([], async () => ({ ok: true, value: { role: "agent", text: "" } }));
  render(() => <App client={client} />);
  const chat = await openChat();

  await userEvent.click(within(chat).getByRole("button", { name: "Close the chat" }));

  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Ask Mise" })));
});

test("a message says which screen, and which Week, the chat was opened from", async () => {
  const { client, sentFrom } = fakeClient([], async () => ({ ok: true, value: { role: "agent", text: "Done." } }));
  render(() => <App client={client} />);

  let chat = await openChat();
  await userEvent.type(messageBox(chat), "What's this week?");
  await userEvent.click(within(chat).getByRole("button", { name: "Send" }));
  await within(chat).findByText("Done.");
  await userEvent.click(within(chat).getByRole("button", { name: "Close the chat" }));
  await userEvent.click(screen.getByRole("button", { name: "Groceries" }));
  chat = await openChat();
  await userEvent.type(messageBox(chat), "Build the list");
  await userEvent.click(within(chat).getByRole("button", { name: "Send" }));
  await within(chat).findAllByText("Done.");

  expect(sentFrom).toEqual([
    // The Week screen shows no Week until one loads.
    { screen: "week" },
    { screen: "grocery", week: currentWeek(new Date(), household).startDate },
  ]);
});

test("someone else's turn shows once the conversation changes", async () => {
  const { client, conversation, notify } = fakeClient([], async () => ({
    ok: true,
    value: { role: "agent", text: "" },
  }));
  render(() => <App client={client} />);
  const chat = await openChat();
  await within(chat).findByRole("button", { name: "What's for dinner Thursday?" });

  conversation.push(
    { role: "member", speaker: "Alex", text: "Just the two of us Friday" },
    { role: "agent", text: "Done." },
  );
  notify("chat");

  expect(await within(chat).findByText("Just the two of us Friday")).toBeTruthy();
});

test("a confirmation the agent asked for shows as a button saying what will happen; a tap runs it", async () => {
  const { client, conversation, confirmed } = fakeClient(
    [
      { role: "member", speaker: "Robin", text: "Delete the Satay" },
      { role: "confirmation", id: 7, summary: "Delete “Satay”", status: "pending" },
      { role: "agent", text: "Tap the button to delete it." },
    ],
    async () => ({ ok: true, value: { role: "agent", text: "" } }),
    (id) => {
      const index = conversation.findIndex((message) => message.role === "confirmation" && message.id === id);
      conversation[index] = { role: "confirmation", id, summary: "Delete “Satay”", status: "done" };
      return { ok: true, value: {} };
    },
  );
  render(() => <App client={client} />);
  const chat = await openChat();

  await userEvent.click(await within(chat).findByRole("button", { name: "Delete “Satay”" }));

  expect(confirmed).toEqual([7]);
  expect(await within(chat).findByText((_, element) => element?.textContent === "Done: Delete “Satay”")).toBeTruthy();
  expect(within(chat).queryByRole("button", { name: "Delete “Satay”" })).toBeNull();
});

test("a confirmation that has expired shows no button, and a tap refused says so", async () => {
  const { client } = fakeClient(
    [
      { role: "confirmation", id: 1, summary: "Delete “Satay”", status: "expired" },
      { role: "confirmation", id: 2, summary: "Clear the Week of Monday, October 26", status: "pending" },
    ],
    async () => ({ ok: true, value: { role: "agent", text: "" } }),
    () => ({ ok: false, error: { code: "expired", message: "" } }),
  );
  render(() => <App client={client} />);
  const chat = await openChat();

  await within(chat).findByText("Delete “Satay”");
  expect(within(chat).queryByRole("button", { name: "Delete “Satay”" })).toBeNull();
  await userEvent.click(within(chat).getByRole("button", { name: "Clear the Week of Monday, October 26" }));

  const alert = await within(chat).findByRole("alert");
  expect(alert.textContent).toBe("That has changed since Mise asked. Ask again if you still want it.");
  // Nothing was lost: a caution, not the warn of a safety conflict.
  expect(tone(alert)).toBe("caution");
});

test.each([
  [
    "a tap on a change someone already made elsewhere says so as a caution",
    (): ToolResult<unknown> => ({ ok: false, error: { code: "not_found", message: "" } }),
    "That has already been done.",
  ],
  [
    "a tap that never reached Mise says so as a caution",
    (): ToolResult<unknown> => {
      throw new Error("Request timed out");
    },
    "That didn't go through. Try again.",
  ],
])("%s", async (_, confirm, said) => {
  const { client } = fakeClient(
    [{ role: "confirmation", id: 2, summary: "Clear the Week of Monday, October 26", status: "pending" }],
    async () => ({ ok: true, value: { role: "agent", text: "" } }),
    confirm,
  );
  render(() => <App client={client} />);
  const chat = await openChat();

  await userEvent.click(await within(chat).findByRole("button", { name: "Clear the Week of Monday, October 26" }));

  const alert = await within(chat).findByRole("alert");
  expect(alert.textContent).toBe(said);
  expect(tone(alert)).toBe("caution");
});

test("a confirmation can be cancelled from the chat", async () => {
  const { client, conversation, cancelled } = fakeClient(
    [{ role: "confirmation", id: 3, summary: "Delete “Satay”", status: "pending" }],
    async () => ({ ok: true, value: { role: "agent", text: "" } }),
  );
  render(() => <App client={client} />);
  const chat = await openChat();

  await userEvent.click(await within(chat).findByRole("button", { name: "Cancel: Delete “Satay”" }));

  expect(cancelled).toEqual([3]);
  expect(conversation).toEqual([{ role: "confirmation", id: 3, summary: "Delete “Satay”", status: "cancelled" }]);
  await waitFor(() => expect(within(chat).getByRole("listitem").textContent).toBe("Cancelled: Delete “Satay”"));
  expect(within(chat).queryByRole("button", { name: "Delete “Satay”" })).toBeNull();
});

/**
 * A Household where Robin's spoken turns join the conversation, and the household's voice calls;
 * voice is as `availability` says until a test changes it and announces it.
 */
function talkingClient(
  start: (offer: string, where: ChatWhere) => Promise<VoiceStartReply> = async (offer) => ({
    ok: true,
    value: { sdp: `answer to ${offer}` },
  }),
  availability: VoiceAvailability = { status: "available" },
) {
  const voiceIs = { availability };
  const started: { offer: string; where: ChatWhere }[] = [];
  const moved: ChatWhere[] = [];
  let ended = 0;
  let answered = 0;
  const fake = fakeClient([], async () => ({ ok: true, value: { role: "agent", text: "" } }), undefined, {
    startVoice: async (offer, where) => {
      started.push({ offer, where });
      return start(offer, where);
    },
    moveVoice: async (where) => {
      moved.push(where);
      return true;
    },
    endVoice: async () => {
      ended++;
    },
    voiceAvailability: async () => {
      answered++;
      return voiceIs.availability;
    },
  });
  /** Announces that voice is now `availability`, and waits until the screens have had the answer. */
  const voiceNow = async (now: VoiceAvailability) => {
    voiceIs.availability = now;
    const before = answered;
    fake.notify("voice");
    await waitFor(() => expect(answered).toBeGreaterThan(before));
    await new Promise((resolve) => setTimeout(resolve));
  };
  return { ...fake, started, moved, ended: () => ended, voiceIs, voiceNow };
}

test("the chat's mic starts a Voice Session, shows its turns as they're answered, and ends it with a tap", async () => {
  const fake = talkingClient();
  const voice = fakeVoice();
  render(() => <App client={fake.client} voice={voice.open} />);
  const chat = await openChat();

  await userEvent.click(await within(chat).findByRole("button", { name: "Talk to Mise" }));

  expect(await within(chat).findByText("Listening. Talk to Mise.")).toBeTruthy();
  // The Week screen shows no Week here, as none loads.
  expect(fake.started).toEqual([{ offer: "offer 1", where: { screen: "week" } }]);
  expect(voice.calls[0]?.connected).toBe("answer to offer 1");
  // The household records each spoken turn, the starting Caller's own, and its answer, then announces
  // the conversation.
  fake.conversation.push(
    { role: "member", speaker: "Robin", text: "What's for dinner Thursday?", own: true },
    { role: "agent", text: "Dal." },
  );
  fake.notify("chat");
  const turns = await within(chat).findAllByRole("listitem");
  expect(turns.map((turn) => turn.textContent)).toEqual(["You: What's for dinner Thursday?", "Mise: Dal."]);

  await userEvent.click(within(chat).getByRole("button", { name: "End voice" }));

  expect(fake.ended()).toBe(1);
  await waitFor(() => expect(voice.calls[0]?.hungUp).toBe(true));
  expect(within(chat).queryByText("Listening. Talk to Mise.")).toBeNull();
  expect(within(chat).getByRole("button", { name: "Talk to Mise" })).toBeTruthy();
});

test("the chat's Voice Session leads with the mic, starting and listening, as the screens' own does", async () => {
  let answer = (_reply: VoiceStartReply) => {};
  const fake = talkingClient(() => new Promise((resolve) => (answer = resolve)));
  render(() => <App client={fake.client} voice={fakeVoice().open} />);
  const chat = await openChat();
  /** The status line's parts in order: the icon's tag, then its words. */
  const parts = (status: HTMLElement) =>
    [...status.childNodes].map((node) => (node instanceof SVGElement ? node.tagName : node.textContent));

  await userEvent.click(await within(chat).findByRole("button", { name: "Talk to Mise" }));

  const starting = await within(chat).findByText("Starting voice…");
  expect(parts(starting)).toEqual(["svg", "Starting voice…"]);
  expect(starting.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  answer({ ok: true, value: { sdp: "answer" } });
  expect(parts(await within(chat).findByText("Listening. Talk to Mise."))).toEqual(["svg", "Listening. Talk to Mise."]);
});

test("a Voice Session from the chat keeps the screen awake until it ends", async () => {
  const { request, release } = fakeWakeLock();
  render(() => <App client={talkingClient().client} voice={fakeVoice().open} />);
  const chat = await openChat();
  expect(request).not.toHaveBeenCalled();

  await userEvent.click(await within(chat).findByRole("button", { name: "Talk to Mise" }));
  await within(chat).findByText("Listening. Talk to Mise.");
  await waitFor(() => expect(request).toHaveBeenCalledWith("screen"));
  expect(release).not.toHaveBeenCalled();

  await userEvent.click(within(chat).getByRole("button", { name: "End voice" }));
  await waitFor(() => expect(release).toHaveBeenCalled());
});

test("while a Voice Session runs, a change waiting for a tap shows as a large button, to tap from across the kitchen", async () => {
  const fake = talkingClient();
  const voice = fakeVoice();
  render(() => <App client={fake.client} voice={voice.open} />);
  const chat = await openChat();
  await userEvent.click(await within(chat).findByRole("button", { name: "Talk to Mise" }));
  await within(chat).findByText("Listening. Talk to Mise.");

  fake.conversation.push(
    { role: "member", speaker: "Robin", text: "Delete the Satay.", own: true },
    { role: "confirmation", id: 7, summary: "Delete “Satay”", status: "pending" },
    { role: "agent", text: "It's waiting for you." },
  );
  fake.notify("chat");
  const button = await within(chat).findByRole("button", { name: "Delete “Satay”" });

  expect([...button.classList]).toEqual(expect.arrayContaining(["button-secondary", "button-block"]));
  await userEvent.click(within(chat).getByRole("button", { name: "End voice" }));
  await waitFor(() =>
    expect(within(chat).getByRole("button", { name: "Delete “Satay”" }).classList.contains("button-block")).toBe(false),
  );
});

test("a Voice Session follows the screen and Week the person moves to, until it ends", async () => {
  const fake = talkingClient();
  const voice = fakeVoice();
  const [where, setWhere] = createSignal<ChatWhere>({ screen: "week" });
  render(() => <Chat client={fake.client} online={true} offlineReasonId="offline" where={where} voice={voice.open} />);
  const chat = await openChat();
  await userEvent.click(await within(chat).findByRole("button", { name: "Talk to Mise" }));
  await within(chat).findByText("Listening. Talk to Mise.");

  setWhere({ screen: "week", week: "2026-10-26" });
  setWhere({ screen: "pantry" });
  await waitFor(() => expect(fake.moved).toEqual([{ screen: "week", week: "2026-10-26" }, { screen: "pantry" }]));

  await userEvent.click(within(chat).getByRole("button", { name: "End voice" }));
  setWhere({ screen: "recipes" });
  expect(fake.moved).toHaveLength(2);
});

test("closing the chat ends its Voice Session", async () => {
  const fake = talkingClient();
  const voice = fakeVoice();
  render(() => <App client={fake.client} voice={voice.open} />);
  const chat = await openChat();
  await userEvent.click(await within(chat).findByRole("button", { name: "Talk to Mise" }));
  await within(chat).findByText("Listening. Talk to Mise.");

  await userEvent.click(within(chat).getByRole("button", { name: "Close the chat" }));

  expect(fake.ended()).toBe(1);
  await waitFor(() => expect(voice.calls[0]?.hungUp).toBe(true));
});

test("a Voice Session ends when the page is hidden, since a locked phone turns the mic off", async () => {
  const fake = talkingClient();
  const voice = fakeVoice();
  render(() => <App client={fake.client} voice={voice.open} />);
  const chat = await openChat();
  await userEvent.click(await within(chat).findByRole("button", { name: "Talk to Mise" }));
  await within(chat).findByText("Listening. Talk to Mise.");

  Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
  Reflect.deleteProperty(document, "visibilityState");

  expect(fake.ended()).toBe(1);
  await waitFor(() => expect(voice.calls[0]?.hungUp).toBe(true));
  expect(within(chat).getByRole("button", { name: "Talk to Mise" })).toBeTruthy();
});

test("a Voice Session GPT-Live ended goes back to the mic", async () => {
  const fake = talkingClient();
  const voice = fakeVoice();
  render(() => <App client={fake.client} voice={voice.open} />);
  const chat = await openChat();
  await userEvent.click(await within(chat).findByRole("button", { name: "Talk to Mise" }));
  await within(chat).findByText("Listening. Talk to Mise.");

  voice.calls[0]?.endFromLive();

  expect(await within(chat).findByRole("button", { name: "Talk to Mise" })).toBeTruthy();
  expect(within(chat).queryByText("Listening. Talk to Mise.")).toBeNull();
  expect(within(chat).getByRole("alert").textContent).toBe(VOICE_ENDED);
  // A refusal, not a danger: amber, as warn is kept for a safety conflict or Out.
  expect(tone(within(chat).getByRole("alert"))).toBe("caution");
});

const VOICE_ENDED = "Voice ended. Talk to Mise to start again.";

test("a Voice Session the household no longer holds, after a restart or deploy, is closed and says it ended", async () => {
  const fake = talkingClient();
  const voice = fakeVoice();
  render(() => <App client={fake.client} voice={voice.open} />);
  const chat = await openChat();
  await userEvent.click(await mic(chat));
  await within(chat).findByText("Listening. Talk to Mise.");

  // The household started up again without the session, and says voice is free.
  await fake.voiceNow({ status: "available" });

  expect(await within(chat).findByRole("alert")).toHaveProperty("textContent", VOICE_ENDED);
  expect(voice.calls[0]).toMatchObject({ closed: true, hungUp: true });
  expect(within(chat).queryByText("Listening. Talk to Mise.")).toBeNull();
  expect((await mic(chat)).disabled).toBe(false);
});

test("a Voice Session goes on while the household says this device's session runs through another connection", async () => {
  const fake = talkingClient();
  const voice = fakeVoice();
  render(() => <App client={fake.client} voice={voice.open} />);
  const chat = await openChat();
  await userEvent.click(await mic(chat));
  await within(chat).findByText("Listening. Talk to Mise.");

  // The connection came back after a blip: the household still holds the session, as the old connection's.
  await fake.voiceNow({ status: "in_use", by: "Robin", yours: false });

  expect(within(chat).getByText("Listening. Talk to Mise.")).toBeTruthy();
  expect(voice.calls[0]).toMatchObject({ closed: false, hungUp: false });
});

test("a Voice Session the household refused to start says so and lets go of the mic", async () => {
  const fake = talkingClient(async () => ({ ok: false, error: { code: "in_use", message: "", by: "Alex" } }));
  const voice = fakeVoice();
  render(() => <App client={fake.client} voice={voice.open} />);
  const chat = await openChat();

  await userEvent.click(await within(chat).findByRole("button", { name: "Talk to Mise" }));

  expect((await within(chat).findByRole("alert")).textContent).toBe("Alex is talking to Mise.");
  expect(tone(within(chat).getByRole("alert"))).toBe("caution");
  expect(voice.calls[0]?.hungUp).toBe(true);
  expect(within(chat).getByRole("button", { name: "Talk to Mise" })).toBeTruthy();
});

test("a start refused because the day's voice minutes are spent says when they come back", async () => {
  const until = "2026-10-29T07:00:00.000Z";
  const fake = talkingClient(async () => ({ ok: false, error: { code: "spent", message: "", until } }));
  const voice = fakeVoice();
  render(() => <App client={fake.client} voice={voice.open} />);
  const chat = await openChat();

  await userEvent.click(await within(chat).findByRole("button", { name: "Talk to Mise" }));

  expect((await within(chat).findByRole("alert")).textContent).toBe(
    "Today's voice minutes are used up. Talk to Mise again from 12:00 a.m. tomorrow.",
  );
  expect(tone(within(chat).getByRole("alert"))).toBe("caution");
  expect(voice.calls[0]?.hungUp).toBe(true);
});

test("a refused start's alert is scrolled into view below a long conversation", async () => {
  const scrolling = watchScrolling();
  const fake = talkingClient(async () => ({ ok: false, error: { code: "in_use", message: "", by: null } }));
  fake.conversation.push(
    { role: "member", speaker: "Robin", text: "What's for dinner Monday?" },
    { role: "agent", text: "Dal." },
  );
  const voice = fakeVoice();
  render(() => <App client={fake.client} voice={voice.open} />);
  const chat = await openChat();
  await within(chat).findByText("Dal.");

  await userEvent.click(await within(chat).findByRole("button", { name: "Talk to Mise" }));

  await within(chat).findByRole("alert");
  expect(scrolling.last()).toBe("Someone else is talking to Mise.");
});

test("a Voice Session starting keeps the change waiting for a tap in view over the composer's new line", async () => {
  const scrolling = watchScrolling();
  const fake = talkingClient();
  fake.conversation.push(
    { role: "member", speaker: "Robin", text: "Delete the Satay." },
    { role: "confirmation", id: 7, summary: "Delete “Satay”", status: "pending" },
  );
  render(() => <App client={fake.client} voice={fakeVoice().open} />);
  const chat = await openChat();
  await within(chat).findByRole("button", { name: "Delete “Satay”" });
  const before = scrolling.count();

  await userEvent.click(await within(chat).findByRole("button", { name: "Talk to Mise" }));
  await within(chat).findByText("Listening. Talk to Mise.");

  // Its button is drawn full width now, and the composer has grown by the session's line.
  await waitFor(() => expect(scrolling.count()).toBeGreaterThan(before));
  expect(scrolling.last()).toBe("Tap to confirm: Delete “Satay”Cancel");
});

test("the mic's reason showing under the composer keeps the newest turn in view", async () => {
  const scrolling = watchScrolling();
  const fake = talkingClient();
  fake.conversation.push(
    { role: "member", speaker: "Robin", text: "What's for dinner Monday?" },
    { role: "agent", text: "Dal." },
  );
  render(() => <App client={fake.client} voice={fakeVoice().open} />);
  const chat = await openChat();
  await within(chat).findByText("Dal.");
  const before = scrolling.count();

  await fake.voiceNow({ status: "in_use", by: "Alex", yours: false });

  expect(within(chat).getByText("Alex is talking to Mise.")).toBeTruthy();
  expect(scrolling.count()).toBeGreaterThan(before);
  expect(scrolling.last()).toBe("Mise: Dal.");
});

test("someone scrolled back through the conversation stays there when the mic's reason changes", async () => {
  const scrolling = watchScrolling();
  const fake = talkingClient();
  fake.conversation.push(
    { role: "member", speaker: "Robin", text: "What's for dinner Monday?" },
    { role: "agent", text: "Dal." },
  );
  render(() => <App client={fake.client} voice={fakeVoice().open} />);
  const chat = await openChat();
  await within(chat).findByText("Dal.");
  // Scrolled back to the first turns: the log as the browser would lay it out, since the test's page doesn't.
  const log = (await within(chat).findByRole("list")).parentElement as HTMLElement;
  Object.defineProperties(log, {
    scrollHeight: { value: 1000, configurable: true },
    clientHeight: { value: 400, configurable: true },
  });
  log.scrollTop = 0;
  log.dispatchEvent(new Event("scroll"));
  const before = scrolling.count();

  await fake.voiceNow({ status: "in_use", by: "Alex", yours: false });

  expect(within(chat).getByText("Alex is talking to Mise.")).toBeTruthy();
  expect(scrolling.count()).toBe(before);
});

test("a start refused because someone else is talking disables the mic, described by the alert that says who", async () => {
  // Alex started a moment ago, before any notice reached this device: the household now says so.
  const fake = talkingClient(async () => {
    fake.voiceIs.availability = { status: "in_use", by: "Alex", yours: false };
    return { ok: false, error: { code: "in_use", message: "", by: "Alex" } };
  });
  render(() => <App client={fake.client} voice={fakeVoice().open} />);
  const chat = await openChat();

  await userEvent.click(await within(chat).findByRole("button", { name: "Talk to Mise" }));

  const button = await mic(chat);
  await waitFor(() => expect(button.disabled).toBe(true));
  const described = document.getElementById(String(button.getAttribute("aria-describedby")));
  expect(described?.textContent).toBe("Alex is talking to Mise.");
  expect(within(chat).getAllByText("Alex is talking to Mise.")).toHaveLength(1);
});

test("after a refused start, a reason that changes describes the mic, not the alert's earlier one", async () => {
  const fake = talkingClient(async () => {
    fake.voiceIs.availability = { status: "in_use", by: "Alex", yours: false };
    return { ok: false, error: { code: "in_use", message: "", by: "Alex" } };
  });
  render(() => <App client={fake.client} voice={fakeVoice().open} />);
  const chat = await openChat();
  await userEvent.click(await within(chat).findByRole("button", { name: "Talk to Mise" }));
  await waitFor(async () => expect((await mic(chat)).disabled).toBe(true));

  await fake.voiceNow({ status: "off" });

  const button = await mic(chat);
  await waitFor(() => {
    const described = document.getElementById(String(button.getAttribute("aria-describedby")));
    expect(described?.textContent).toBe("Voice is turned off. Give it minutes a day in the Household's settings.");
  });
  expect(within(chat).getByRole("alert").textContent).toBe("Alex is talking to Mise.");
});

test("a start refused because the Household turned voice off says so", async () => {
  const fake = talkingClient(async () => ({ ok: false, error: { code: "off", message: "" } }));
  const voice = fakeVoice();
  render(() => <App client={fake.client} voice={voice.open} />);
  const chat = await openChat();

  await userEvent.click(await within(chat).findByRole("button", { name: "Talk to Mise" }));

  expect((await within(chat).findByRole("alert")).textContent).toBe(
    "Voice is turned off. Give it minutes a day in the Household's settings.",
  );
  expect(tone(within(chat).getByRole("alert"))).toBe("caution");
});

test("a start the household didn't answer ends whatever session it made, and lets go of the mic", async () => {
  const fake = talkingClient(async () => {
    throw new Error("Request timed out");
  });
  const voice = fakeVoice();
  render(() => <App client={fake.client} voice={voice.open} />);
  const chat = await openChat();

  await userEvent.click(await within(chat).findByRole("button", { name: "Talk to Mise" }));

  const alert = await within(chat).findByRole("alert");
  expect(alert.textContent).toBe("Voice couldn't start. Try again.");
  // It can be tried again, and nothing was lost: a caution, as every voice refusal is.
  expect(tone(alert)).toBe("caution");
  expect(fake.ended()).toBe(1);
  await waitFor(() => expect(voice.calls[0]?.hungUp).toBe(true));
});

test("a mic the browser refused says voice couldn't start", async () => {
  const fake = talkingClient();
  const refused: OpenVoice = async () => {
    throw new Error("NotAllowedError");
  };
  render(() => <App client={fake.client} voice={refused} />);
  const chat = await openChat();

  await userEvent.click(await within(chat).findByRole("button", { name: "Talk to Mise" }));

  expect((await within(chat).findByRole("alert")).textContent).toBe("Voice couldn't start. Try again.");
  expect(fake.started).toEqual([]);
});

/** The mic, found by its name. */
function mic(chat: HTMLElement) {
  return within(chat).findByRole("button", { name: "Talk to Mise" }) as Promise<HTMLButtonElement>;
}

test("the mic is hidden on a deployment where voice isn't available", async () => {
  const fake = talkingClient(undefined, { status: "unavailable" });
  render(() => <App client={fake.client} voice={fakeVoice().open} />);
  const chat = await openChat();
  await within(chat).findByText("Ask about the Week, for example:");

  // Given time to load what voice can do, it still shows no mic.
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(within(chat).queryByRole("button", { name: "Talk to Mise" })).toBeNull();
});

test("offline, the mic and Send are disabled, both described by the one line saying they need a connection", async () => {
  const fake = talkingClient();
  render(() => <App client={fake.client} voice={fakeVoice().open} />);
  const chat = await openChat();
  expect((await mic(chat)).disabled).toBe(false);
  await userEvent.type(messageBox(chat), "What's on Friday?");

  fake.goOffline();

  await waitFor(async () => expect((await mic(chat)).disabled).toBe(true));
  const send = within(chat).getByRole("button", { name: "Send" }) as HTMLButtonElement;
  expect(send.disabled).toBe(true);
  const reason = within(chat).getByText("Needs a connection.");
  expect((await mic(chat)).getAttribute("aria-describedby")).toBe(reason.id);
  expect(send.getAttribute("aria-describedby")).toBe(reason.id);
  expect(within(chat).queryByText("Voice needs a connection.")).toBeNull();
});

test("while someone else talks to Mise, the mic is disabled and says who, until their session ends", async () => {
  const fake = talkingClient(undefined, { status: "in_use", by: "Alex", yours: false });
  const voice = fakeVoice();
  render(() => <App client={fake.client} voice={voice.open} />);
  const chat = await openChat();

  await waitFor(async () => expect((await mic(chat)).disabled).toBe(true));
  expect(within(chat).getByText("Alex is talking to Mise.")).toBeTruthy();

  fake.voiceIs.availability = { status: "available" };
  fake.notify("voice");

  await waitFor(async () => expect((await mic(chat)).disabled).toBe(false));
  expect(within(chat).queryByText("Alex is talking to Mise.")).toBeNull();
});

test("with the day's voice minutes spent, the mic is disabled and says when they come back, before anyone taps it", async () => {
  const until = "2026-10-29T07:00:00.000Z";
  const fake = talkingClient(undefined, { status: "spent", until });
  render(() => <App client={fake.client} voice={fakeVoice().open} />);
  const chat = await openChat();

  await waitFor(async () => expect((await mic(chat)).disabled).toBe(true));
  // Midnight in the Household's timezone, Vancouver, whatever the browser's.
  expect(
    within(chat).getByText("Today's voice minutes are used up. Talk to Mise again from 12:00 a.m. tomorrow."),
  ).toBeTruthy();
  expect(fake.started).toEqual([]);
});

test("with voice turned off in the Household's settings, the mic is disabled and says so", async () => {
  const fake = talkingClient(undefined, { status: "off" });
  render(() => <App client={fake.client} voice={fakeVoice().open} />);
  const chat = await openChat();

  await waitFor(async () => expect((await mic(chat)).disabled).toBe(true));
  expect(
    within(chat).getByText("Voice is turned off. Give it minutes a day in the Household's settings."),
  ).toBeTruthy();
});

test("once this device hangs up, its own session closing doesn't say someone is talking to Mise", async () => {
  const fake = talkingClient();
  render(() => <App client={fake.client} voice={fakeVoice().open} />);
  const chat = await openChat();
  await userEvent.click(await mic(chat));
  await within(chat).findByText("Listening. Talk to Mise.");
  // The household announced the session this device started; it holds it until Live has closed it.
  fake.voiceIs.availability = { status: "in_use", by: "Robin", yours: true };
  fake.notify("voice");

  await userEvent.click(within(chat).getByRole("button", { name: "End voice" }));

  expect(within(chat).queryByText("Robin is talking to Mise.")).toBeNull();
  fake.voiceIs.availability = { status: "available" };
  fake.notify("voice");
  await waitFor(async () => expect((await mic(chat)).disabled).toBe(false));
});
