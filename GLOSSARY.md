# Mise

A household meal planner covering everything that happens in the kitchen: recipes, the plan, groceries and the pantry.

## Household

**Household**:
The single family a Mise deployment serves, with its members, timezone, week start, units and locale.
_Avoid_: Family, account, tenant

**Member**:
A person who belongs to the Household and can be a Diner; may or may not be someone who signs in.
_Avoid_: User, person

**Caller**:
The signed-in person a tool call is made for, known by the email Cloudflare Access vouched for; not necessarily a Member.
_Avoid_: User, current user

**Turn**:
One message of the Household's conversation with the agent: a Member's, typed or spoken in a Voice Session, or Mise's answer. A Member's turn the agent failed to answer stays shown, marked Not answered.

**Pending Confirmation**:
A call the agent made that only a person's tap runs (a delete, a cleared Week, an Override, a Member's new name or sign-in email, or loosening a Member's or the Guests' Hard Constraint), shown in the chat as a button saying what will happen; it can be cancelled, and expires once what it describes changes.
_Avoid_: Approval, consent

**Voice Session**:
A spoken conversation with the agent, started from the chat, Kitchen mode or the Pantry check-in by one Caller; its turns join the Household's one conversation, and it counts against the Household's daily voice minutes.
_Avoid_: Call, voice chat

**Diner**:
A Member eating a particular Slot.
_Avoid_: Eater, attendee

**Guest**:
A non-Member eating a particular Slot, counted by number with optional Constraints.

**Servings**:
How many portions a Slot needs: one per Diner plus one per Guest.
_Avoid_: Portions, covers

**Base Servings**:
How many a Recipe serves as written, which its amounts are scaled from to a Slot's Servings; a screen says "Serves".
_Avoid_: Servings (when meaning a Recipe's), yield

**Constraint**:
A rule about what a Member or Guest can eat; either Hard or Soft.
_Avoid_: Restriction, preference

**Hard Constraint**:
An allergy, intolerance or diet, always naming an Allergen; a Recipe that violates it is excluded, never merely scored down.

**Soft Constraint**:
A dislike; a Recipe that violates it is scored down but can still be chosen.

**Allergen**:
A substance from the canonical list (peanut, milk, sesame, …) that a Hard Constraint can name.

**Backup**:
A copy of all Household data taken every night, which can be restored into an empty household. Recipe photos are referenced, not copied.
_Avoid_: Export, dump, snapshot

## Recipes and ingredients

**Recipe**:
A dish Mise can plan, with ingredients, steps and a base number of servings.

**Course**:
What a Recipe is served as: a main dish, side, dessert, drink, breakfast or snack, or unknown. It belongs to the Recipe, not to a Slot: pancakes are breakfast even when eaten at dinner, and a Slot's meal says only when it is eaten. Only a main, or a Recipe of unknown Course, is proposed for dinner (ADR 0022).
_Avoid_: Meal, category (when meaning the Course), type

**Item**:
A canonical grocery thing ("garlic", "eggs", "soy sauce") with its aliases, store section and Allergens.
_Avoid_: Product (except a Ready-made's), food, ingredient (when meaning the canonical thing)

**Store Section**:
An area of the store (produce, dairy, frozen, …); the Household orders its sections in walking order.
_Avoid_: Aisle, category

**Ingredient**:
One line of a Recipe: an amount of an Item, as written in the source and as parsed.
_Avoid_: Item (when meaning a recipe line)

**Unresolved Ingredient**:
An Ingredient not yet matched to an Item; its Allergens are unknown and treated as conflicting.

**Allergens unknown**:
A Recipe's Allergens while any of its Ingredients is Unresolved, or while it has no Ingredients at all: it conflicts with every Hard Constraint, never reads as having none (ADR 0034).

**Suggestion**:
An LLM's guess at the Item an Unresolved Ingredient refers to: an existing Item, or a new one with its Allergens. It changes nothing until a person accepts it.
_Avoid_: Proposal (that is a Week's), tag, guess

**Draft Recipe**:
An imported Recipe kept but not yet accepted by a person, because an LLM read it from an unreliable source (a video's caption, a screenshot, pasted text, a web page without recipe data), or because nothing could be read at its link (a Link-only Draft). It is never proposed, planned or shopped until accepted, and can be discarded.
_Avoid_: Pending recipe, review item

**Link-only Draft**:
A Draft Recipe that holds only a link, its title and its photo if the page or video had one, because Mise could not read a recipe there (the site refused it, its page holds none, TikTok gives no caption, or one that says "recipe in bio", or it is an Instagram link). It waits for someone to add screenshots of the recipe or paste its text.
_Avoid_: Bookmark, stub

**Imported Preference**:
How much the Household liked a Recipe before Mise, carried over from its source; separate from Ratings made in Mise.

**Drive Folder**:
The shared Google Drive folder whose Google Docs become Draft Recipes, every night or on "sync now": an inbox, not a mirror, so nothing is written back to it, and a Doc removed from it leaves its Recipe.
_Avoid_: Drive sync folder, mirror

**Import Run**:
One import of a source's export, logged with how many Recipes it created, updated, skipped and flagged, and what it could not read.

**Import Flag**:
A Recipe an Import Run left for someone to look at: changed in the source after it was edited in Mise, so not overwritten; or possibly the same dish as a Recipe from another source, so kept beside it.
_Avoid_: Conflict, review item

**Rating**:
A verdict on a Recipe after cooking it for a Slot: again, meh or never, with an optional note, given by a Member or by someone unnamed.

## Planning

**Week**:
The run of days from the Household's week start that is planned and shopped together; seven days, except the one Week a change of week start makes run on to the new start day (ADR 0021).
_Avoid_: Plan (when meaning the week itself)

**This Week**:
The Week holding today in the Household's timezone; "this week" means it whichever Week a screen shows.

**Next Week**:
The Week after This Week; "next week" means it whichever Week a screen shows, so said with Next Week on screen it is the Week on screen. "Last week" is likewise the Week before This Week.

**Slot**:
One meal on one date (for example, dinner on 2026-10-26); there is exactly one Slot per date and meal.
_Avoid_: Meal (when meaning the planned occurrence), entry

**Conflict**:
A Hard Constraint of a Diner, or of a Slot's Guests, that the Slot's Recipe violates: it contains the Allergen, or its Allergens are unknown.
_Avoid_: Clash, warning

**Override**:
A reason, recorded on a Slot, for planning it despite one Conflict ("we'll make hers without the nuts"); it holds only while the Slot keeps its Recipe.
_Avoid_: Exception, waiver

**Recurring Recipe**:
A Recipe explicitly pinned to come back every week or on a given weekday.
_Avoid_: Favourite (when meaning pinned)

**Ready-made**:
A Recipe for a dish bought finished and only heated, whose one Ingredient is the product itself; planned, shopped, cooked and rated like any Recipe (ADR 0026). Its Product is the name it is sold under, which names its Item.
_Avoid_: Store-bought, convenience meal, prepared meal

**Effort**:
The minutes a Recipe takes from starting to eating; for a Ready-made, only the minutes someone spends on it, not the oven's (ADR 0026). It is what an Effort Budget is measured against. A Recipe's form says "Time (minutes)", and a Ready-made's "Hands-on time (minutes)".
_Avoid_: Cooking time, hands-on time (for a cooked Recipe), duration

**Effort Budget**:
The most Effort the Household wants to spend on a given weekday's dinner.

**Leftovers**:
A Slot filled by food already cooked. When it names the earlier Slot it comes from, that Slot is cooked for both; otherwise it comes from food not planned in Mise, such as a batch in the freezer.

**Proposal**:
The Recipes Mise chooses for a Week's pencilled and unplanned dinners, with a reason for each choice.

**Pencilled dinner**:
A dinner Mise chose, which a later Proposal may change; every other dinner is the Household's own and stays. The Week marks it with a Pencilled chip (ADR 0032).
_Avoid_: Suggestion (that is an Unresolved Ingredient's), Mise's pick, proposed dinner, tentative dinner

**Keep**:
Making a pencilled dinner the Household's own, so no Proposal changes it.
_Avoid_: Lock, pin, hold

**Re-roll**:
Proposing a Week again from a new seed, for different pencilled dinners; the Household's own dinners stay.
_Avoid_: Shuffle, regenerate, re-proposal

**Use it up**:
The Items on hand that a Week's Proposals favour Recipes for.
_Avoid_: On hand, pantry, leftovers

**Prep-ahead note**:
What a Recipe needs doing the day before, such as soaking beans; the Calendar Feed shows it as its own event that day.

**Notification**:
A web push to every device that turned on its kind (next week proposed, pantry check due, Prep-ahead note, waiting for review, Drive sync flagged a Recipe); devices choose, not Members.
_Avoid_: Alert, nudge, reminder

**Calendar Feed**:
The plan's dinners as an iCalendar subscription, read without signing in by whoever has its token; read-only.
_Avoid_: Calendar sync, export

**Kitchen Display**:
An Xteink X4 Classic running Mise Display firmware, paired to the Household with its own token, showing the Household's day read-only.
_Avoid_: Reader, e-reader, device, screen

**Day Sheet**:
A read-only snapshot of one Household date for a Kitchen Display: that date's Slots, each Recipe scaled to what its Slot is cooked for, and the Prep-ahead notes due that day. It carries nothing private.
_Avoid_: Menu, feed, payload, snapshot

**Kitchen mode**:
A Recipe cooked one step at a time in the high-contrast theme, with the screen kept awake and the Ingredients a tap away, scaled to what its Slot is cooked for (its Leftovers included). Also the name of that theme, which a device can use everywhere.
_Avoid_: Cooking mode, dark mode

## Groceries and pantry

**Staple**:
An Item the Household keeps on hand and checks by status (stocked, low, out) rather than by quantity.
_Avoid_: Inventory, pantry item

**Check-in**:
A short pantry check that asks how the Staples that are due stand, at most 10 at a time; each answer adapts how often that Staple is asked about.
_Avoid_: Inventory count, stocktake

**Always-buy**:
A Staple bought every shop at its usual quantity, and so never asked about in a Check-in.

**Grocery List**:
What to buy for a Week: Ingredients scaled to what each Slot is cooked for (its Servings and its Leftovers') and merged, plus Staples that are due to be bought.
_Avoid_: Shopping list, cart

**Plan Revision**:
What a Week's Grocery List was built from: the Recipe of each of its Slots and how many it is cooked for, and those Recipes' Ingredients. A list built from another Plan Revision is out of date.
_Avoid_: Revision (the number change notices carry)

**Have Tick**:
A mark on a Grocery List line saying the Household has it, already at home or now in the basket, so it isn't to buy.
_Avoid_: In the basket (only half of what it marks)
