/**
 * How a banner is drawn: amber for a caution without danger, warn for an error or a danger (DESIGN.md's
 * Status colours). The tone is the colour the styles draw, which has no accessible role or name of its
 * own and which jsdom doesn't compute, so this reads the banner's class, as `primaries` reads the
 * button roles; a test finds the banner itself by its role and text.
 */
export const tone = (banner: Element): "caution" | "error" | undefined =>
  banner.classList.contains("banner-amber")
    ? "caution"
    : banner.classList.contains("banner-warn")
      ? "error"
      : undefined;
