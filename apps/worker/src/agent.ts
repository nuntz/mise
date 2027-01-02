import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { AssistantMessage, Models, StopReason } from "@earendil-works/pi-ai";
import {
  type CompactionSettings,
  type Conversation,
  type ConversationId,
  type Cursor,
  type EntryId,
  type EntryRecord,
  type Extension,
  LiveDoc,
  type Session,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import {
  addDays,
  type Caller,
  type ChatMessage,
  type ConfirmationStatus,
  type Constraint,
  capitalised,
  changeTopicOf,
  type Household,
  ItemId,
  type LocalDate,
  localDate,
  offerLongList,
  type PendingConfirmation,
  ProposedWeek,
  type ToolName,
  type ToolResult,
  thisAndNextWeek,
  tools,
  Week,
  type WeekSpan,
  weekdayOf,
  weekForTheAgent,
  weekOf,
} from "@mise/domain";
import type { PiModel } from "agents/harness/pi";
import { z } from "zod";
import { anthropicModels } from "./llm";

/**
 * The agent's model (SPEC §2): Sonnet. On Haiku, a turn whose Week on screen disagreed with earlier
 * turns was answered with "Should I set it again?" rather than doing what was asked (#142).
 */
export const AGENT_MODEL: PiModel = { provider: "anthropic", id: "claude-sonnet-5-5" };

/** The models the agent can run on, and the one a new conversation starts with. */
export type AgentModels = { models: Models; model: PiModel };

let replacement: ((env: Env) => AgentModels) | undefined;

/**
 * Runs the agent on other models from the next household started, or on Claude again with
 * `undefined`. Tests put it on pi-ai's faux provider, so no test calls a real model.
 */
export function useAgentModels(open: ((env: Env) => AgentModels) | undefined): void {
  replacement = open;
}

/** The most of the conversation a request shows the model, every token of which each turn pays for again. */
const CONTEXT_LIMIT = 80_000;
/** From how many tokens the conversation is summarised in the background, while the chat carries on. */
const COMPACT_FROM = 50_000;
/** How much of the newest conversation a summary leaves as it was said. */
const KEEP_RECENT = 20_000;

/**
 * Compaction for the agent's model. Pi measures its thresholds back from the model's context window,
 * so on the agent's million tokens it would summarise only near a million, and every request would
 * carry the whole conversation. Pi has no setting for the context to work in, so `reserveTokens` (the room kept for the
 * answer) holds back all of the window but `CONTEXT_LIMIT`. It decides only when compaction starts: a summary's
 * length, like an answer's, is sized from the model's own output limit.
 */
export function agentCompaction({ models, model }: AgentModels): CompactionSettings {
  const window = models.getModel(model.provider, model.id)?.contextWindow ?? 0;
  if (window <= CONTEXT_LIMIT) return {};
  return {
    modelOverrides: {
      [`${model.provider}/${model.id}`]: {
        reserveTokens: window - CONTEXT_LIMIT,
        backgroundTokens: CONTEXT_LIMIT - COMPACT_FROM,
        keepRecentTokens: KEEP_RECENT,
      },
    },
  };
}

/**
 * Claude for the agent, calling with `apiKey`: the model `id`, the agent's own unless another is named.
 *
 * Every request leads with the system prompt and tools as they are now, and has no system message
 * later. pi-durable keeps a changed prompt section or tool (the preamble's date every day, a deploy's
 * new rule) as a system entry where it changed, and pi-ai sends that to a Claude model it marks as
 * taking one mid-conversation, just before the next answer: after the person's words, where the model
 * has recited or refused it as if it were theirs. With the two compat flags off, pi-ai folds every
 * system entry into the leading one; the prompt cache is then rewritten after each change.
 * Neither pi-ai nor pi-durable can override a model's compat, and pi-durable finds the model by
 * provider and id, so the Anthropic provider is registered again under its own id, its models changed.
 */
export function claudeAgentModels(apiKey: string | undefined, id = AGENT_MODEL.id): AgentModels {
  const models = anthropicModels(apiKey);
  const anthropic = models.getProvider(AGENT_MODEL.provider);
  if (!anthropic) throw new Error(`pi-ai has no provider ${AGENT_MODEL.provider}`);
  const leadingSystemOnly = <M extends { type?: string; compat?: unknown }>(model: M): M =>
    (model.type ?? "chat") === "chat"
      ? {
          ...model,
          compat: {
            ...(model.compat ?? {}),
            supportsMidConvoSystemMessages: false,
            supportsMidConvoToolChanges: false,
          },
        }
      : model;
  models.setProvider({
    ...anthropic,
    getModels: () => anthropic.getModels().map(leadingSystemOnly),
    getAllModels: () => (anthropic.getAllModels?.() ?? anthropic.getModels()).map(leadingSystemOnly),
  });
  return { models, model: { provider: AGENT_MODEL.provider, id } };
}

/** Claude, with the deployment's Anthropic key (a Worker secret). */
export function agentModels(env: Env): AgentModels {
  if (replacement) return replacement(env);
  return claudeAgentModels(env.ANTHROPIC_API_KEY);
}

/**
 * The transcript entry a Member's turn is placed as. Its data names the turn's speaker record (the
 * household's `chat_turn` row) and holds what they typed; the model is shown it with who said it and
 * from where (see `presentTurn`).
 */
export const TURN_ENTRY = "mise.turn";
export type TurnData = { turn: number; text: string };

/**
 * The transcript entry that marks a Member's turn unanswered for good: Pi forgets why a run ended once
 * the next one starts, and a run ended without a failed answer leaves nothing in the transcript to say
 * so. Its data names the turn's entry. A passive entry: the model never sees it.
 */
const UNANSWERED_ENTRY = "mise.unanswered";
type UnansweredData = { turn: EntryId };

/** A tool call from the agent: its result, or the confirmation it waits for, held instead of run (ADR 0024). */
export type AgentCallResult = ToolResult<unknown> | { held: PendingConfirmation };

/** What the agent needs from the household. */
export type AgentHost = {
  /**
   * A tool call through the household's validated entry point (ADR 0002), made as `caller`; held for
   * a person's tap when it needs one.
   */
  callTool(name: ToolName, input: unknown, caller: Caller | null): Promise<AgentCallResult>;
  /** The Caller of the turn the conversation is answering: the one its tools run as. */
  speakerIn(conversation: ConversationId): Promise<Caller | null>;
  /**
   * Moves Kitchen mode's screen to `step`, on the device a Voice Session from Kitchen mode talks
   * through, while the conversation answers one of its spoken turns: the step shown, or null.
   */
  showStep(step: number, conversation: ConversationId): Promise<number | null>;
  /** Whether the conversation is answering a turn spoken in a Voice Session: its answer is read aloud. */
  answersSpoken(conversation: ConversationId): Promise<boolean>;
};

/**
 * The tools the agent is offered, each described for the model. Left out: `setup_household`, which
 * would recreate the Household (ADR 0024); tools that take an upload, which comes over HTTP;
 * accepting a Suggestion or a Draft, resolving an Ingredient or stating an Item's Allergens, which
 * only a person does (ADR 0023); rotating the calendar token, which stops every subscribed calendar
 * until it is added again; Kitchen Displays, whose token is shown once and never to a model (ADR
 * 0027); and a device's notifications, which only that device can turn on.
 * Deleting, clearing, Overrides and loosening a Hard Constraint are offered, and wait for a person's
 * tap (ADR 0024).
 */
const AGENT_TOOLS: Partial<Record<ToolName, string>> = {
  get_household:
    "The Household: its settings, Members (with ids and Constraints), default Effort Budgets and Store Sections.",
  get_caller: "Who is speaking: their email, and the Member they sign in as, if any.",
  cancel_confirmation:
    "Withdraws a button still waiting for the person's tap, when they no longer want it (“never mind”, or a " +
    "plain “no” to it), by the confirmation id the held call gave. Never tell them to ignore a button: withdraw it.",
  update_household_settings: "Changes the Household's settings given: name, timezone, dinner time, week start, units.",
  set_effort_budgets: "Sets the Household's default Effort Budget (cooking minutes) for the weekdays given.",
  add_member: "Adds a Member to the Household, with any Constraints.",
  update_member:
    "Changes a Member's name, sign-in email or Constraints (the list given replaces theirs). A new name or email, " +
    "or loosening a Hard Constraint, waits for the person's tap.",
  update_member_constraints:
    "Replaces a Member's Constraints with the list given. Removing a Hard Constraint, or making one a dislike, " +
    "waits for the person's tap; adding one doesn't.",
  remove_member: "Removes a Member. Removing one with a Hard Constraint waits for the person's tap.",
  search_recipes:
    "Recipes in which every word of `query` starts a word, or is its singular, in the title, tags, Ingredient lines, cuisine, main protein or Course, or names an Item used, small words like `the` skipped and title matches first; with `tag` if given; Drafts left out. If none, search again on the one most telling word, then with an empty `query` for every title, before saying a Recipe isn't there.",
  get_recipe: "One Recipe in full: Ingredients, steps, servings, time, Course and tags.",
  create_recipe: "Creates a Recipe from a title, base servings and Ingredient lines as written.",
  update_recipe: "Changes the fields given of a Recipe, or of a Draft before a person accepts it.",
  delete_recipe: "Deletes a Recipe, once the person taps to confirm; pass `confirm: true`.",
  list_untagged_recipes: "Recipes missing a cuisine or a main protein.",
  list_unresolved_ingredients: "Ingredient lines no Item matches, grouped by text, most frequent first.",
  request_suggestions:
    "Asks the model for Suggestions for Unresolved Ingredients, one batch per call. Suggestions change nothing until a person accepts them on the Resolve Ingredients screen.",
  list_suggestions: "Suggestions waiting for a person to accept or dismiss them.",
  dismiss_suggestion: "Dismisses a Suggestion.",
  list_items: "Every Item (ingredient) Mise knows, with its id, name, aliases and Allergens.",
  import_url:
    "Imports the recipe at a link: a recipe page, a TikTok or an Instagram post. What a model read becomes a Draft for a person to check.",
  import_text: "Reads a recipe's pasted text into a Draft for a person to check.",
  sync_drive_folder:
    "Starts reading new and changed Google Docs from the Household's Drive folder into Drafts, and answers at once, before any is read. The sync takes minutes; its Import Run appears in list_import_runs when it finishes.",
  list_drafts: "Draft Recipes waiting for a person to check and accept them.",
  list_import_runs: "Import runs, newest first, with what each did.",
  list_import_flags: "Recipes an import flagged for a merge or as a possible duplicate.",
  get_week:
    "The Week containing `date` (YYYY-MM-DD), day by day; without one, the Week today is in, which may not be " +
    "the Week on screen, so pass a date of the Week they mean. It gives each day's date and weekday, " +
    "its dinner, and its breakfast and lunch unless they are unplanned with no note (those are left out), " +
    "each with its Recipe, Diners, Guests and Conflicts. A dinner with `pencilled: true` is pencilled: " +
    "a Re-roll may change it, and its `reason` says why Mise chose it; one with `pencilled: false` is the " +
    "Household's own: chosen, changed or cooked by someone, and no Proposal changes it.",
  set_slot:
    "Sets what a Slot is, at breakfast, lunch or dinner: a Recipe (not a Draft, `recipeId` with kind `recipe`), " +
    "leftovers, eating out, unplanned or skipped. Moving a dinner to another day takes two calls: " +
    "set the new day to it, then the old day to unplanned. When the new day holds a dinner of the Household's " +
    "own, first ask whether to replace it or swap the two, and do what they say. A pencilled dinner is replaced " +
    "without asking: Mise chose it, and planning over it is what Plan it on a Recipe's page does. Refused with " +
    "`constraint_conflict` if it would bring a Conflict, unless `overrides` gives the person's reason for each, " +
    "which waits for their tap.",
  set_diners:
    "Sets which Members eat a Slot, or every meal of a day when `meal` is left out; null goes back to everyone. " +
    "Refused with `constraint_conflict` if it would bring a Conflict; `overrides` as for set_slot.",
  set_guests:
    "Sets how many Guests eat a Slot, and their Constraints (kept when left out). Refused if it would bring a " +
    "Conflict; `overrides` as for set_slot. Removing a Hard Constraint of theirs waits for the person's tap.",
  link_leftovers:
    "Makes a Slot Leftovers of an earlier Slot that holds a Recipe, which is then cooked for both. Both become the " +
    "Household's own, so a Re-roll keeps them. `overrides` as for set_slot.",
  check_slot_constraints: "What Conflicts a change to a Slot would bring, without making it.",
  clear_week:
    "Puts every Slot of the Week back as it starts, the Household's own too, but not cooked ones, once the person taps " +
    "to confirm; pass `confirm: true`.",
  propose_week:
    "Fills the Week's unplanned and pencilled dinners, each with a reason, and leaves the Household's own " +
    "dinners as they are, favouring Recipes that use the Week's Use it up. `reroll: true` proposes again " +
    "differently. Returns `{ week, changed }`; a Re-roll with `changed: false` left the Week exactly as it was, " +
    "so tell the person “Nothing to re-roll: every dinner is yours, or has only one Recipe that fits.”, and for " +
    "each dinner whose reason is `recurring`, that it is a Recurring Recipe's night, and the Recipe's Recurring " +
    "rule is what to change to change it.",
  propose_dinner:
    "Hands one dinner back to Mise and proposes it again at once, as for “Let Mise choose Friday” or “pick " +
    "something else for Friday”: it becomes a pencilled dinner with a reason, with a Recipe other than the one it had " +
    "when another fits, and every other dinner stays as it is. Returns `{ week, changed }`. With `changed: false` " +
    "it came back as it was: when its reason is `recurring`, say that dinner is a Recurring Recipe's night, and " +
    "the Recipe's Recurring rule is what to change to change it; when the reason counts one candidate, say it " +
    "was the only Recipe that fits.",
  set_use_up:
    "Sets the Week's Use it up, replacing it: the Items on hand (ids from list_items) its Proposals favour " +
    'Recipes for, as in "use up the spinach". Add to `useUp` from get_week to keep what is there; `[]` clears ' +
    "it. A Week already proposed is proposed again from the same seed, so only pencilled and unplanned " +
    "dinners can change. Returns `{ week, changed }`; with `changed: false` on a proposed Week, the Items are " +
    "stored but tell the person “No dinner changed: nothing that fits uses <the Items> better than what's planned.”",
  set_week_effort_budgets: "Overrides the Effort Budget of the weekdays given for one Week; null goes back.",
  mark_cooked: "Marks a Slot cooked, today or earlier.",
  keep_slot:
    "Keeps a pencilled dinner (“keep Wednesday”): the dinner becomes the Household's own, loses its " +
    "reason, and no Re-roll changes it. Keeping Leftovers Mise placed keeps the dinner they are of too. " +
    "Refused with `nothing_to_keep` for a dinner already the Household's own, or with no Recipe or Leftovers.",
  rate_recipe: "Rates a cooked Slot's Recipe for the Member speaking.",
  set_store_section_order: "Puts the Store Sections given first, in the order the Household walks its store.",
  get_calendar_token: "The calendar feed's token, for the feed's address; null until one is made on the screen.",
  build_grocery_list:
    "Builds or rebuilds the Week's Grocery List from its plan as it is now and the Staples low, out or always bought.",
  get_grocery_list:
    "The Week's Grocery List as it was last built; null until it is first built. `planChanged` or `staplesChanged` " +
    "means it is out of date: rebuild it before saying what it holds or lacks. A Staple to buy that a planned Recipe " +
    "also needs is bought on that Recipe's line, in the Recipe's amount, not on a line of its own; each line's " +
    "`recipes` names the Recipes it is for.",
  set_have_tick: "Ticks a Grocery List line as already had, or unticks it, as of `at` (now).",
  add_grocery_line: "Adds a line to the Week's Grocery List.",
  remove_grocery_line:
    "Takes a line added by hand off the Grocery List, by its id from get_grocery_list, such as one typed wrong. " +
    "Refused with `built_line` for a line built from the plan or for a Staple, which the next Rebuild would bring back.",
  upsert_staple: "Makes an Item a Staple, or changes how it is kept and checked.",
  remove_staple: "Stops an Item being a Staple.",
  list_staples: "The Household's Staples, with how each stands (stocked, low, out).",
  list_due_staples: "The Staples a pantry check-in asks about today.",
  record_staple_status:
    "Records an Item as stocked, low or out (“we're out of cumin”), making it a Staple if it isn't one yet.",
};

/** Mise as a Pi extension: who the agent works for, and the tools it may call. */
export function miseExtension(host: AgentHost): Extension {
  return {
    name: "mise",
    sections: [
      { key: "preamble", tag: false, render: async () => preamble(await household(host)) },
      { key: "voice", tag: false, render: async () => SPOKEN_TURNS },
    ],
    tools: [
      ...Object.entries(AGENT_TOOLS).map(([name, description]) => agentTool(name as ToolName, description, host)),
      showStepTool(host),
    ],
  };
}

const ShowStepInput = z.object({ step: z.number().int().min(1) });

/**
 * Moves Kitchen mode's screen to the step the agent reads aloud. Not a registry tool: it changes no
 * Household data, only what one device shows, and only a Voice Session from Kitchen mode has a screen
 * to move.
 */
function showStepTool(host: AgentHost): ToolRegistration {
  return {
    name: "show_step",
    description:
      "In Kitchen mode, during a Voice Session: moves the screen to step `step`, counted from 1. Call it each time " +
      "you read a step aloud (“next step”, “back”, “repeat that”).",
    parameters: {
      type: "object",
      properties: { step: { type: "integer", minimum: 1, description: "The step's number, from 1" } },
      required: ["step"],
    },
    replay: "safe",
    async execute(args, api) {
      const input = ShowStepInput.safeParse(args);
      const shown = input.success ? await host.showStep(input.data.step, api.conversationId) : null;
      if (shown === null) throw new Error("Only a turn spoken in Kitchen mode has a screen to show a step on");
      return { output: [{ type: "text", text: `Step ${shown} is on the screen.` }] };
    },
  };
}

/** How to answer a turn spoken in a Voice Session: the answer is read aloud, to whoever is in the kitchen. */
const SPOKEN_TURNS = [
  "Spoken turns: a message marked “speaking” was said aloud in a Voice Session, and your answer is read aloud.",
  "- Answer in one or two plain sentences, with no Markdown, lists or symbols. Say dates as weekdays " +
    "(“this Friday”, “next Tuesday”), never as numbers.",
  "- Never name more than three things in one answer. With more, say how many there are, name up to three, " +
    "and end by telling them to say “more” for the next ones (“Twelve recipes use chicken, among them Butter " +
    "chicken and Chicken pho. Say more for others.”). Never end it with a question such as “Want the rest?”: " +
    "the voice answers a “no” to it itself, and you never hear it. Name the next ones only once asked for " +
    "them, such as with “more” or “what about the others?”: the offer names none of them (not “Say more for the last three, Risotto, Pho and Pie”, nor “Shall " +
    "I name the next three, starting with Risotto?”). Asked for the same list again, answer afresh the same way: " +
    "how many, up to three of them, then “say more”. This rule holds even when your earlier answers in the " +
    "conversation ended otherwise, such as with “Want the next three?”: answer by this rule, not by them.",
  "- Before changing a day that has already passed, ask first (“Tuesday has passed. Change it anyway?”), " +
    "and change it only once they say yes.",
  "- When a change waits for a tap, name the button by what it says (“tap Delete Lemon chicken on the " +
    "screen”), never “the button above”: the person may be across the kitchen.",
  "- In Kitchen mode, the message gives the Recipe's steps and its Ingredients as the screen shows them. For " +
    "“next step”, “back” or “repeat that”, read that step aloud as written and call show_step with its number. " +
    "For an amount, say the one given, already scaled: never work one out.",
  "- A spoken turn may come from anyone in the room: “I” and “me” mean the speaker shown, unless they say a " +
    "Member's name.",
  "- On the Pantry screen, the message lists the Staples due for the Check-in, in the order the screen's cards " +
    "ask about them. Lead the Check-in through them in that order by name alone (“Cumin?”). Record each answer " +
    "with record_staple_status as it comes: “out” is out, “low” is low, “fine”, “got it” or “plenty” is stocked. " +
    "On “skip”, record nothing and go on to the next: a Staple skipped stays listed as due, but isn't asked " +
    "about again in this Check-in. With more than three due, ask about three at once " +
    "(“Cumin, paprika, oregano: any low?”) and take the ones not named as stocked. Take answers out of order too " +
    "(“we're out of rice and cumin”). When a recorded Staple says suggestAlwaysBuy, ask whether to always buy it, " +
    "and set alwaysBuy with upsert_staple only if they say yes. When none is left, say in one sentence that the Check-in is done and what is out or low, leaving skipped ones unmentioned, and ask nothing more " +
    "(“That's the Check-in done: cumin's out and paprika's low.”).",
].join("\n");

/**
 * The preamble's line saying which dates This Week, Next Week and last week run on `today`, by the
 * Household's own Weeks, so that the model never counts days for them, even across the one a change
 * of week start stretches (ADR 0021).
 */
function weeksLine(today: LocalDate, household: Household): string {
  const { thisWeek, nextWeek } = thisAndNextWeek(today, household);
  const lastWeek = weekOf(addDays(thisWeek.startDate, -1), household);
  return `This Week runs ${spanOf(thisWeek)}; Next Week runs ${spanOf(nextWeek)}; last week ran ${spanOf(lastWeek)}.`;
}

/** "Monday 2026-11-09 to Sunday 2026-11-15" */
function spanOf(week: WeekSpan): string {
  const day = (date: LocalDate) => `${capitalised(weekdayOf(date))} ${date}`;
  return `${day(week.startDate)} to ${day(week.endDate)}`;
}

function preamble(household: Household | null): string {
  if (!household) return "You are Mise, a family meal planner. This Household is not set up yet.";
  const today = localDate(new Date(), household.timezone);
  return [
    `You are Mise, the meal planner of ${household.name}. You talk with its Members in a short, friendly way.`,
    "The chat shows plain text: write no Markdown. Don't say what you are about to do or which tools you call, " +
      "and never mention ids; just answer once you have done it.",
    `Today is ${capitalised(weekdayOf(today))} ${today} in the Household's timezone (${household.timezone}). ` +
      `Weeks start on ${capitalised(household.weekStartsOn)}; dinner is at ${household.dinnerTime}.`,
    weeksLine(today, household),
    "Members:",
    ...(household.members.length > 0
      ? household.members.map((member) => `- ${member.name} (Member ${member.id})${constraintsOf(member.constraints)}`)
      : ["- none yet"]),
    "",
    "Each message starts, in brackets, with who is speaking, the day they wrote it, and the screen (and the Week " +
      "or Recipe) they are looking at. From the Week screen, a line in brackets then gives that Week as it is now, day by " +
      "day: each dinner, pencilled or the Household's own, and the breakfasts and lunches that hold something. " +
      "“I”, “me” and “us” mean that speaker. " +
      "“Today”, “tonight” and “tomorrow” count from the day the message was written, whatever Week they see, " +
      "and so do “this week”, “next week” and “last week”: This Week, Next Week and the Week before This Week. " +
      "So with Next Week on screen, “next week” is the Week they see and “this week” the one before it. " +
      "Take them so without asking which Week is meant. " +
      "A day name on its own means that day of the Week they see, even when earlier turns were about another Week. " +
      "From a screen with no Week, a day name means the date the message gives for it, among the coming days: " +
      "on a Friday, “Tuesday” is next Tuesday. Only “last Tuesday”, or asking what was eaten, means one past. " +
      "From a Recipe's page, the message names the Recipe open on it: “this” and “it” mean that Recipe, so " +
      "“put this on Thursday” plans it with set_slot, for dinner unless they name another meal. One the message " +
      "calls a Draft can't be planned until a person accepts it on the screen: say so instead of planning it.",
    "Change things only through the tools. Answer from what they return: never guess what is planned, read it. " +
      "Don't say why something happened, or what a Week or list holds, unless a tool you just called, or this " +
      "message's Week, says so; " +
      "if the tools don't tell you, say you don't know. " +
      "Earlier turns may be out of date: people change things on the screens too. Check with a tool before " +
      "relying on what was said or done earlier, and when a tool disagrees with the conversation, the tool is right. " +
      "Meals named in earlier turns may be out of date too: a Week changed or cleared on a screen never shows up " +
      "in the conversation. Call a dinner pencilled or the Household's own only from this message's Week or from " +
      "a Week a tool returned in this turn.",
    "To explain a Proposal, use only each Slot's `reason` from `get_week`; don't invent others.",
    "When a change is refused for a Conflict, say who and which Allergen. Override it only with the reason the " +
      "person gave for planning it anyway.",
    "Deleting a Recipe, clearing a Week, overriding a Conflict, changing a Member's name or sign-in email, and " +
      "removing a Hard Constraint (a Member's or the Guests'), making one a dislike or removing a Member who has " +
      "one wait for the person: the tool changes nothing, and the chat shows them a button saying what will happen. " +
      "Asked for one of these, always make the call, even if earlier turns or a summary of them say otherwise: " +
      "it is what shows the button. Never send them to do it on a screen instead. " +
      "Only their tap does it, whatever they type: tell them to tap it, and never say it is done. If they no longer " +
      "want it, withdraw it with cancel_confirmation. " +
      "Once one has been held, each message says, in brackets after the first line, what is waiting for a tap now, " +
      "or that nothing is. That line is the truth: a button held in an earlier turn may have been tapped, cancelled " +
      "or expired on the screen since. Asked again for a change no longer waiting, make the call again, so that a " +
      "new button shows; never say an earlier one is still waiting. " +
      "You cannot accept Drafts and Suggestions: say the person can do it on the screen.",
  ].join("\n");
}

function constraintsOf(constraints: readonly Constraint[]): string {
  if (constraints.length === 0) return "";
  return `: ${constraints.map(describeConstraint).join("; ")}`;
}

function describeConstraint(constraint: Constraint): string {
  const allergen = constraint.allergen?.replaceAll("_", " ");
  const what = [allergen, constraint.term && `“${constraint.term}”`].filter(Boolean).join(" ");
  switch (constraint.kind) {
    case "allergy":
      return `allergic to ${what}`;
    case "intolerance":
      return `intolerant of ${what}`;
    case "diet":
      return `avoids ${what} (diet)`;
    case "dislike":
      return `dislikes ${what}`;
  }
}

async function household(host: AgentHost): Promise<Household | null> {
  const result = await host.callTool("get_household", {}, null);
  return "ok" in result && result.ok ? (result.value as Household | null) : null;
}

/**
 * A registry tool as Pi offers it: its input schema from the registry, the call through the household
 * as the turn's speaker. A call held for a person's tap tells the model so, and names its confirmation
 * in the result's details, where the chat finds it.
 */
function agentTool(name: ToolName, description: string, host: AgentHost): ToolRegistration {
  const inputSchema = z.toJSONSchema(tools[name].input, {
    io: "input",
    // An Item id is a shipped Item's key or a Household Item's: a string, as `list_items` gives it,
    // rather than every key of the catalogue.
    unrepresentable: "any",
    override: ({ zodSchema, jsonSchema }) => {
      if (zodSchema !== ItemId) return;
      for (const key of Object.keys(jsonSchema)) delete jsonSchema[key];
      Object.assign(jsonSchema, { type: "string", description: "An Item's id, as `list_items` gives it" });
    },
  });
  // A JSON round trip drops zod's non-enumerable `~standard`, which Pi would otherwise send the model.
  const { $schema: _, ...schema } = JSON.parse(JSON.stringify(inputSchema));
  return {
    name,
    description,
    parameters: asOneObject(schema),
    // A tool that only reads runs again if the household was evicted during it; one that changes
    // something is answered as interrupted instead, and never runs twice.
    replay: changeTopicOf(name) ? "unsafe" : "safe",
    async execute(args, api) {
      const result = await host.callTool(name, args, await host.speakerIn(api.conversationId));
      if ("held" in result) {
        const { id, summary } = result.held;
        const text =
          `Nothing is changed yet (confirmation ${id}). The chat now shows the person a button, just above your ` +
          `answer, saying what will happen (“${summary}”); only their tap does it. Tell them in a few words to tap ` +
          "it if they want it, without repeating what it says, and don't say it is done.";
        const details: ConfirmationDetails = { confirmation: id };
        return { output: [{ type: "text", text }], details };
      }
      if (!result.ok) throw new Error(JSON.stringify(result.error));
      const output = [{ type: "text" as const, text: JSON.stringify(resultForTheAgent(name, result.value)) }];
      const note = offerLongList(name, result.value);
      if (note && (await host.answersSpoken(api.conversationId))) output.push({ type: "text", text: note });
      return { output };
    },
  };
}

/**
 * What a tool returns, as the agent is given it: a Week day by day (`weekForTheAgent`), alone or with
 * whether a Proposal changed it; anything else as the tool returns it.
 */
function resultForTheAgent(name: ToolName, value: unknown): unknown {
  const { output } = tools[name];
  if (output === Week) return weekForTheAgent(value as Week);
  if (output === ProposedWeek) {
    const proposed = value as ProposedWeek;
    return { ...proposed, week: weekForTheAgent(proposed.week) };
  }
  return value;
}

type JsonSchema = {
  type?: string;
  properties?: Record<string, unknown>;
  required?: string[];
  oneOf?: JsonSchema[];
  anyOf?: JsonSchema[];
};

/**
 * A tool's input as one object. Anthropic takes a tool's input that way, and pi-ai sends the root's
 * `properties`, `required` and `additionalProperties` but no alternatives, so alternatives at the root (`set_slot`'s, one for a Recipe and
 * one for every other kind) would reach the model as a tool without parameters. Their properties are
 * merged, a property the alternatives describe differently taking any of its descriptions, and only
 * what every alternative requires is required; the household still validates the call as it is.
 */
function asOneObject(schema: JsonSchema): JsonSchema {
  const alternatives = schema.oneOf ?? schema.anyOf;
  if (!alternatives) return schema;
  const properties: Record<string, unknown[]> = {};
  for (const alternative of alternatives) {
    for (const [key, property] of Object.entries(alternative.properties ?? {})) {
      const seen = properties[key] ?? [];
      if (!seen.some((other) => JSON.stringify(other) === JSON.stringify(property))) seen.push(property);
      properties[key] = seen;
    }
  }
  const required = alternatives
    .map((alternative) => alternative.required ?? [])
    .reduce((all, some) => all.filter((key) => some.includes(key)));
  return {
    type: "object",
    properties: Object.fromEntries(
      Object.entries(properties).map(([key, [only, ...more]]) => [
        key,
        more.length > 0 ? { anyOf: [only, ...more] } : only,
      ]),
    ),
    required,
  };
}

/** What a held call's tool result keeps for the chat: the confirmation it waits for. */
type ConfirmationDetails = { confirmation: number };

/**
 * The turn the conversation is answering: the newest Member's turn placed in it. Turns are answered
 * one at a time, each placed as its run starts, so a run's tools find their own turn.
 */
export async function turnBeingAnswered(conversation: Conversation): Promise<number | null> {
  for await (const entry of newestFirst(conversation)) {
    if (entry.kind === TURN_ENTRY) return (entry.data as TurnData).turn;
  }
  return null;
}

/**
 * Whether the newest Member's turn placed in the conversation went unanswered, marking it so for as long
 * as the chat shows it (`UNANSWERED_ENTRY`). Called just before the next turn is submitted: Pi forgets
 * why a run ended once the next run starts. The mark is written at once, even mid-run, and changes
 * nothing the model sees; marking a turn twice writes once.
 */
export async function keepUnansweredMarked(pi: Session, conversation: Conversation): Promise<boolean> {
  const turn = await unansweredTurn(pi, conversation);
  if (turn === null) return false;
  const data: UnansweredData = { turn };
  await conversation.submit(
    { type: "write", requestId: `${UNANSWERED_ENTRY}:${turn}`, entry: { kind: UNANSWERED_ENTRY, data } },
    BACKGROUND_CONTEXT,
  );
  return true;
}

/**
 * The entry of the newest Member's turn placed in the conversation, if it went unanswered: its run
 * failed, or Pi ended it without an answer. A turn still being answered hasn't.
 */
async function unansweredTurn(pi: Session, conversation: Conversation): Promise<EntryId | null> {
  const failed = await failedRunStart(pi, conversation);
  let answerFailed = false;
  let lastAnswerRead = false;
  // A run's last answer comes before its turn.
  for await (const entry of newestFirst(conversation)) {
    if (entry.kind === TURN_ENTRY) return answerFailed || entry.id === failed ? entry.id : null;
    if (lastAnswerRead || entry.kind !== "pi.assistant") continue;
    const answer = lastAnswerIn(entry);
    if (!answer) continue;
    answerFailed = FAILED.has(answer.stopReason);
    if (!answerFailed && failed === undefined) return null;
    lastAnswerRead = true;
  }
  return null;
}

/**
 * The answer that failed the run answering `turn`: the newest failed model answer since the turn was
 * placed, before any later turn. None if its run made none, or the turn was never placed.
 */
export async function failedAnswer(conversation: Conversation, turn: number): Promise<AssistantMessage | null> {
  let failed: AssistantMessage | null = null;
  for await (const entry of newestFirst(conversation)) {
    if (entry.kind === TURN_ENTRY) {
      if ((entry.data as TurnData).turn === turn) return failed;
      // A later turn's run: what failed there is not this turn's.
      failed = null;
      continue;
    }
    if (failed || entry.kind !== "pi.assistant") continue;
    // Only a model that failed: a stopped run (`aborted`) is no failure to report.
    const answer = lastAnswerIn(entry);
    if (answer?.stopReason === "error") failed = answer;
  }
  return null;
}

/** The last model answer an entry holds, if it holds one. */
function lastAnswerIn(entry: EntryRecord): AssistantMessage | undefined {
  const answer = [...(entry.model ?? [])].reverse().find((message) => message.role === "assistant");
  return answer?.role === "assistant" ? answer : undefined;
}

/**
 * The first entry of the newest run Pi ended without an answer, until a later run starts: for a run
 * answering a Member, its turn. A run cut off too often ends so, with no failed answer in the transcript.
 */
async function failedRunStart(pi: Session, conversation: Conversation): Promise<EntryId | undefined> {
  return (await pi.snapshot(LiveDoc, conversation.id, BACKGROUND_CONTEXT))?.runFailure?.first;
}

/**
 * The confirmations held since `turn` was said, oldest first: the calls the run answering it made
 * that wait for a tap, and any a later run has made since.
 */
export async function confirmationsSince(conversation: Conversation, turn: number): Promise<number[]> {
  const ids: number[] = [];
  for await (const entry of newestFirst(conversation)) {
    if (entry.kind === TURN_ENTRY && (entry.data as TurnData).turn === turn) break;
    if (entry.kind !== "pi.assistant" && entry.kind !== "pi.tool-result") continue;
    for (const message of [...(entry.model ?? [])].reverse()) {
      const id = message.role === "toolResult" ? confirmationIn(message.details) : null;
      if (id !== null) ids.push(id);
    }
  }
  return ids.reverse();
}

/** The conversation's entries, newest first, read a page at a time as they are asked for. */
async function* newestFirst(conversation: Conversation): AsyncGenerator<EntryRecord> {
  let cursor: Cursor | undefined;
  do {
    const page = await conversation.entries({}, 50, cursor, BACKGROUND_CONTEXT);
    yield* page.items;
    cursor = page.next;
  } while (cursor);
}

/**
 * What the chat shows a transcript entry with: who said each turn, whether the Caller reading it did,
 * and what became of each confirmation.
 */
export type ChatLookups = {
  speakerOf(turn: number): string | null;
  isOwn(turn: number): boolean;
  confirmation(id: number): { summary: string; status: ConfirmationStatus } | null;
};

/**
 * The newest `count` turns of the conversation as the chat shows them, oldest first, each Member's
 * turn with its speaker and each confirmation as `lookups` give them. Read from its whole history:
 * what compaction summarised for the model stays in the chat.
 */
export async function recentChat(
  pi: Session,
  conversation: Conversation,
  count: number,
  lookups: ChatLookups,
): Promise<ChatMessage[]> {
  const failed = await failedRunStart(pi, conversation);
  let entries: EntryRecord[] = [];
  let messages: ChatMessage[] = [];
  let cursor: Cursor | undefined;
  do {
    // Newest first. Read again as a whole: a turn and the run answering it may be on two pages.
    const page = await conversation.entries({}, 100, cursor, BACKGROUND_CONTEXT);
    entries = [...[...page.items].reverse(), ...entries];
    messages = chatMessages(entries, lookups, failed);
    cursor = page.next;
  } while (cursor && messages.length < count);
  return messages.slice(-count);
}

type MemberMessage = Extract<ChatMessage, { role: "member" }>;

/**
 * Entries as the chat shows them, in their order: what Members said, the agent's answers, and the
 * confirmations its held calls wait for, where it made them. A turn whose run failed is marked
 * unanswered, whatever its run did before failing, as are a turn marked so (`keepUnansweredMarked`) and the
 * turn `failed`: the one whose run Pi ended without an answer, until the next run starts.
 */
function chatMessages(entries: readonly EntryRecord[], lookups: ChatLookups, failed?: EntryId): ChatMessage[] {
  const messages: ChatMessage[] = [];
  const turns = new Map<EntryId, MemberMessage>();
  let latestTurn: MemberMessage | undefined;
  for (const entry of entries) {
    if (entry.kind === TURN_ENTRY) {
      const { turn, text } = entry.data as TurnData;
      latestTurn = { role: "member", speaker: lookups.speakerOf(turn), text };
      if (lookups.isOwn(turn)) latestTurn.own = true;
      if (entry.id === failed) latestTurn.unanswered = true;
      turns.set(entry.id, latestTurn);
      messages.push(latestTurn);
      continue;
    }
    if (entry.kind === UNANSWERED_ENTRY) {
      const marked = turns.get((entry.data as UnansweredData).turn);
      if (marked) marked.unanswered = true;
      continue;
    }
    if (entry.kind !== "pi.assistant" && entry.kind !== "pi.tool-result") continue;
    for (const message of entry.model ?? []) {
      if (message.role === "toolResult") {
        const id = confirmationIn(message.details);
        const shown = id === null ? null : lookups.confirmation(id);
        if (id !== null && shown) messages.push({ role: "confirmation", id, ...shown });
      }
      if (message.role !== "assistant") continue;
      if (latestTurn && FAILED.has(message.stopReason)) latestTurn.unanswered = true;
      const text = textOf(message.content);
      if (text) messages.push({ role: "agent", text });
    }
  }
  return messages;
}

/** How a run that answered nothing ends: its model failed, or the run was stopped. */
const FAILED: ReadonlySet<StopReason> = new Set(["error", "aborted"]);

/** The confirmation a tool result's details name, if they name one. */
function confirmationIn(details: unknown): number | null {
  const id = (details as Partial<ConfirmationDetails> | undefined)?.confirmation;
  return typeof id === "number" ? id : null;
}

function textOf(content: string | readonly { type: string; text?: string }[]): string {
  if (typeof content === "string") return content;
  return content
    .flatMap((block) => (block.type === "text" && block.text ? [block.text] : []))
    .join("")
    .trim();
}
