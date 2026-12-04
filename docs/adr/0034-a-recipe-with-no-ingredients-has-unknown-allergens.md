# A Recipe with no Ingredients has unknown Allergens

Accepted 2026-12-03; built by #234. Until then, a Recipe with no Ingredients still reads "No Allergens.".

A Recipe's Allergens were computed from its Ingredients, so a Recipe with none, such as a Link-only Draft, came out "known, none" and its page read "No Allergens.", the sentence a fully checked Recipe earns. Nothing backs that claim: no line was read. A Recipe with no Ingredients now has Allergens unknown, exactly as one with an Unresolved Ingredient does: amber wherever it shows, and a Conflict with every Hard Constraint if it is ever planned. Mise fails closed on what it hasn't seen (#234). Its page and its Conflicts say why in words of their own ("it has no Ingredients yet"), since the Unresolved sentences would be untrue of it.

## Considered Options

- **Say so on the page only**, keeping "known, none" underneath. The list, the Proposer and Conflicts would still treat the Recipe as safe for everyone, so a Recipe accepted with no lines could be planned for someone with an allergy without a word.
- **Leave it**, since a Draft is never planned. An accepted Recipe can still have no Ingredients, and the sentence is read as a safety statement wherever it shows.
