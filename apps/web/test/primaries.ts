/**
 * The name of each primary on the page: a screen or sheet has at most one. An icon primary, such as a
 * Week card's Cook, is named by its label. Within `root`, such as a sheet, only its own.
 */
export const primaries = (root: ParentNode = document) =>
  [...root.querySelectorAll(".button-primary, .icon-button-primary")].map(
    (primary) => primary.getAttribute("aria-label") ?? primary.textContent,
  );
