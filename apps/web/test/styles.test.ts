import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { literals, sources, withoutComments } from "./sources";

/** The component styles, without their comments. */
const appCss = readFileSync(join(import.meta.dirname, "../src/styles/app.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

/** Each web component's path under src and its source. */
const srcDir = join(import.meta.dirname, "../src");
const components = readdirSync(srcDir, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".tsx"))
  .map((file) => ({ file, source: readFileSync(join(srcDir, file), "utf8") }));

/** Every match of `pattern` in the web components, as "file: match". */
function inComponents(pattern: RegExp): string[] {
  return components.flatMap(({ file, source }) => [...source.matchAll(pattern)].map(([match]) => `${file}: ${match}`));
}

test("type sizes come from the tokens, never a pixel size in the component styles", () => {
  const pixelType = appCss.match(/(?:^|[;{\s])(?:font|font-size|line-height)\s*:[^;}]*\d+(?:\.\d+)?px[^;}]*/g) ?? [];
  expect(pixelType.map((declaration) => declaration.trim())).toEqual([]);
  expect(
    inComponents(/["']?(?:font|font-size|fontSize|line-height|lineHeight)["']?\s*:\s*["']?[^"';,}]*\d+(?:\.\d+)?px/g),
  ).toEqual([]);
});

test("spacing and radii come from the tokens, so kitchen mode scales them; 0 to 2px is an optical nudge", () => {
  const declarations = appCss.matchAll(
    /(?:^|[;{\s])((?:padding|margin|gap|row-gap|column-gap)[a-z-]*|[a-z-]*radius)\s*:([^;}]*)/g,
  );
  const offScale = [...declarations].filter(([, , value = ""]) =>
    // A safe-area inset's fallback, env(…, 0px), is not spacing.
    [...value.replace(/env\([^)]*\)/g, "").matchAll(/(\d+(?:\.\d+)?)px/g)].some(([, px]) => Number(px) > 2),
  );
  expect(offScale.map(([, property, value]) => `${property}: ${value?.trim()}`)).toEqual([]);
});

test("colours come from the tokens, never a hex colour in the component styles", () => {
  expect(appCss.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
});

test("every alert in the web components is a banner, so no error reads as body text", () => {
  expect(
    inComponents(/<[a-z]+\b[^>]*\brole="alert"[^>]*>/g).filter((tag) => !/\bclass="[^"]*\bbanner\b/.test(tag)),
  ).toEqual([]);
});

test("a novalidate form with a number field reads text that isn't a number, which the browser no longer refuses for it", () => {
  // Such a field's value reads "" to the code, so unless the form checks `unreadable` it saves the
  // field as empty: Serves and Time did, until #257's review.
  const unchecked = components.filter(
    ({ source }) =>
      /<form\b[^>]*\bnovalidate\b/.test(source) && /type="number"/.test(source) && !/\bunreadable\(/.test(source),
  );
  expect(unchecked.map(({ file }) => file)).toEqual([]);
});

test("every token is used, so a component's removal takes its tokens with it", () => {
  // The screen transition's duration and the out curve, described in the Design System's Motion, before anything uses them.
  const described = ["duration-screen", "ease-out"];
  const tokens = withoutComments(tokensCss);
  const code = `${appCss}${tokens}${sources.map(({ code }) => code).join("")}`;
  // A use reads a token, var(--name), or a component sets one as a style property, "--name".
  const used = new Set([...code.matchAll(/var\(--([\w-]+)|["'`]--([\w-]+)/g)].map(([, read, set]) => read ?? set));
  const defined = [...new Set([...tokens.matchAll(/--([\w-]+)\s*:/g)].map(([, name]) => name as string))];
  expect(defined.filter((name) => !used.has(name) && !described.includes(name))).toEqual([]);
});

test("every class the styles name is one a component sets, so a component's removal takes its rules with it", () => {
  const code = sources.map(({ code }) => code).join("");
  // A class is set as a word of a string, or by a class template's stem, such as `answer-${status}`.
  const words = new Set(literals(code).flatMap((text) => text.split(/\s+|\$\{[^}]*\}/)));
  const stems = [...code.matchAll(/class(?:List)?=\{`([^`]*)`/g)].flatMap(([, template]) =>
    [...(template ?? "").matchAll(/([\w-]+-)\$\{/g)].map(([, stem]) => stem as string),
  );
  const classes = [...new Set([...appCss.matchAll(/\.([a-z][\w-]*)/g)].map(([, name]) => name as string))];
  expect(classes.filter((name) => !words.has(name) && !stems.some((stem) => name.startsWith(stem)))).toEqual([]);
});

/** Every rule in the component styles, in order: its selector list on one line, and its declarations. */
const rules = [...appCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selectors = "", body = ""]) => ({
  selector: selectors.replace(/\s+/g, " ").trim(),
  body,
}));

/** The declarations of the rule whose selector list is exactly `selector`. */
function declarations(selector: string): string {
  return rules.find((rule) => rule.selector === selector)?.body ?? "";
}

/** The declarations of every rule whose selector list names `selector` on its own, in order. */
function declarationsNaming(selector: string): string {
  return rules
    .filter((rule) => rule.selector.split(/\s*,\s*/).includes(selector))
    .map((rule) => rule.body)
    .join("");
}

test("the primary fill comes after the icon button's ground, so a card's icon Cook keeps it", () => {
  const start = (selector: string) => rules.findIndex((rule) => rule.selector === selector);
  expect(declarations(".button-primary, .icon-button-primary")).toMatch(/background:\s*var\(--plum\)/);
  expect(start(".button-primary, .icon-button-primary")).toBeGreaterThan(start(".icon-button"));
});

test("a bare button takes the row look, so it never reads as disabled", () => {
  expect(declarations("button, .button")).toMatch(/border:\s*var\(--hairline\) solid var\(--line-control\)/);
  expect(declarations('button:disabled, button[aria-disabled="true"]')).toMatch(
    /border:\s*var\(--hairline\) dashed var\(--line-control\)/,
  );
  expect(declarations('button:disabled, button[aria-disabled="true"]')).toMatch(/background:\s*transparent/);
});

test("a Grocery List line ticks from anywhere along it, the gaps between its columns and its padding too", () => {
  expect(declarations(".tick-row")).toMatch(/position:\s*relative/);
  const reach = declarations(".tick-row > label::before");
  expect(reach).toMatch(/position:\s*absolute/);
  expect(reach).toMatch(/inset:\s*0/);
});

test("the Grocery List's quantity column is as wide as its token: the gaps between columns are the list's own", () => {
  // A subgrid with a column gap of its own takes half of each gap out of the tracks either side of it,
  // so the gap belongs on the grid the rows share.
  expect(declarations(".tick-list")).toMatch(/column-gap:\s*var\(--space-3\)/);
  const row = declarations(".tick-row");
  expect(row).not.toMatch(/(^|[^-])gap:/);
  expect(row).not.toMatch(/column-gap:/);
  expect(row).toMatch(/row-gap:\s*var\(--space-1\)/);
});

test("at the end of the Grocery List, its progress still sits on the nav, over the page's foot padding", () => {
  expect(declarations(".page")).toMatch(/padding:\s*var\(--space-5\) var\(--space-4\) var\(--space-6\)/);
  expect(declarations(".progress")).toMatch(
    /margin:\s*0 calc\(-1 \* var\(--space-4\)\) calc\(-1 \* var\(--space-6\)\)/,
  );
});

test("the Grocery List's Add a line sits at the progress bar's right end, beside its words and its bar", () => {
  expect(declarations(".progress")).toMatch(/display:\s*grid/);
  expect(declarations(".progress")).toMatch(/grid-template-columns:\s*minmax\(0, 1fr\) auto/);
  const add = declarations(".progress > .icon-button");
  expect(add).toMatch(/grid-column:\s*2/);
  expect(add).toMatch(/grid-row:\s*1 \/ span 2/);
});

test("the Grocery List's done check is a leaf check as tall as its words, so the bar doesn't move when the last line is ticked", () => {
  const check = declarations(".progress-done .icon");
  expect(check).toMatch(/color:\s*var\(--leaf\)/);
  expect(check).toMatch(/width:\s*1lh/);
  expect(check).toMatch(/height:\s*1lh/);
});

test("the Grocery List's Change the walking order sits at its start, its words in line with the Store Sections' names", () => {
  const toggle = declarations(".walking-order-toggle");
  expect(toggle).toMatch(/align-self:\s*flex-start/);
  expect(toggle).toMatch(/padding-inline-start:\s*0/);
});

test("Add a line's status sits close under its field, and takes no room until a line is added", () => {
  const field = declarations(".field-status");
  expect(field).toMatch(/flex-direction:\s*column/);
  expect(field).not.toMatch(/gap:/);
  expect(declarations('.field-status > [role="status"]:not(:empty)')).toMatch(/margin-top:\s*var\(--space-2\)/);
});

test("a ticked Grocery List line keeps its height, so the lines under it never move under the thumb", () => {
  const ticked = declarations(".tick-row:has(input:checked) .line-meta");
  expect(ticked).toMatch(/visibility:\s*hidden/);
  expect(ticked).not.toMatch(/display:\s*none/);
});

test("a ticked Grocery List line's disc steps back to a soft leaf fill, and a line still to get is ringed in muted ink", () => {
  expect(declarations(".tick input")).toMatch(/border:\s*2px solid var\(--ink-muted\)/);
  const ticked = declarations(".tick input:checked");
  expect(ticked).toMatch(/border-color:\s*var\(--leaf-soft\)/);
  expect(ticked).toMatch(/background:\s*var\(--leaf-soft\)/);
  expect(declarations(".tick .icon")).toMatch(/color:\s*var\(--leaf\)/);
});

test("a Grocery List tick waiting to sync keeps its amber ring, soft amber fill and clock over a ticked disc", () => {
  const start = (selector: string) => rules.findIndex((rule) => rule.selector === selector);
  const pending = declarations(".tick-pending input, .tick-pending input:checked");
  expect(pending).toMatch(/border-color:\s*var\(--amber\)/);
  expect(pending).toMatch(/background:\s*var\(--amber-soft\)/);
  expect(start(".tick-pending input, .tick-pending input:checked")).toBeGreaterThan(start(".tick input:checked"));
  expect(declarations(".tick-pending input ~ .icon-pending")).toMatch(/color:\s*var\(--amber\)/);
  expect(declarations(".tick-pending input ~ .icon-check, .tick-pending input:checked ~ .icon-check")).toMatch(
    /visibility:\s*hidden/,
  );
});

test("a line added by hand has its remove at its end, over the line's tap area, with its name kept clear of it", () => {
  // Positioned, and after the label, so it is drawn over the label's tap area, which a press would tick.
  const remove = declarations(".line-remove");
  expect(remove).toMatch(/position:\s*absolute/);
  expect(remove).toMatch(/inset-inline-end:\s*0/);
  expect(declarations(".tick-row:has(> .line-remove)")).toMatch(
    /padding-inline-end:\s*calc\(var\(--touch-min\) \+ var\(--space-2\)\)/,
  );
});

test("a line added by hand keeps its reason's room while online, so the lines under it don't move when the connection drops", () => {
  // One line in the reason's type, where the reason goes.
  const room = declarations(".tick-row:has(> .line-remove)::after");
  expect(room).toMatch(/content:\s*"\\00a0"/);
  expect(room).toMatch(/font:\s*var\(--type-meta\)/);
  expect(declarations(".control-reason")).toMatch(/font:\s*var\(--type-meta\)/);
});

test("a ticked line added by hand still says why its remove can't work offline: only notes hide when ticked", () => {
  // Its reason sits in the notes row, beside the notes, without being one.
  const reasonRow = declarations(".tick-row:has(> .line-remove)::after, .tick-row > .control-reason");
  expect(reasonRow).toMatch(/grid-row:\s*2/);
  expect(declarations(".tick-row .tick-details")).toMatch(/grid-row:\s*2/);
  const hidden = rules.filter(
    (rule) => rule.selector.includes("input:checked") && /visibility:\s*hidden|display:\s*none/.test(rule.body),
  );
  expect(hidden.map((rule) => rule.selector).filter((selector) => selector.startsWith(".tick-row"))).toEqual([
    ".tick-row:has(input:checked) .line-meta",
  ]);
});

test("the Caller's own turn sits on the right and another Member's on the left, the own rule after so it wins", () => {
  const start = (selector: string) => rules.findIndex((rule) => rule.selector === selector);
  expect(declarations(".chat-turn-member")).toMatch(/align-self:\s*flex-start/);
  expect(declarations(".chat-turn-own")).toMatch(/align-self:\s*flex-end/);
  expect(start(".chat-turn-own")).toBeGreaterThan(start(".chat-turn-member"));
});

test("during a Voice Session a held change spans the log, not the 85% a turn takes", () => {
  expect(declarations(".chat-confirmation-voice")).toMatch(/max-width:\s*none/);
});

test("a held change keeps its Cancel beside it in kitchen mode's larger type, as in daylight", () => {
  expect(declarations(".chat-confirmation-actions")).toMatch(/flex-wrap:\s*nowrap/);
});

test("the chat's newest line scrolls into view clear of the composer, by the log's own bottom padding", () => {
  expect(declarations(".chat-log")).toMatch(/scroll-padding-bottom:\s*var\(--space-6\)/);
});

test("Ran out's picker, like Choose a Recipe, is as tall as a sheet gets, so it never jumps while a search narrows it", () => {
  expect(declarations(".recipe-picker, .ran-out-picker")).toMatch(/height:\s*92dvh/);
});

test("a banner's button is an outline in the banner's ink, never the primary's fill, so a screen's one plum action stays its own", () => {
  const banner = declarations(".banner button");
  expect(banner).toMatch(/background:\s*transparent/);
  expect(banner).toMatch(/border:\s*2px solid currentColor/);
  expect(banner).toMatch(/color:\s*inherit/);
  expect(banner).toMatch(/font:\s*var\(--type-button\)/);
  // The 2px outline takes from the padding what it adds over a hairline, so the button is as wide as a
  // hairline button and stays beside its sentence (On the plan's Show the Week has no room to spare).
  expect(banner).toMatch(/padding-inline:\s*calc\(var\(--space-4\) \+ var\(--hairline\) - 2px\)/);
  // No rule for a banner's button, of any kind, fills it or inks it as the primary does.
  const bannerButtons = rules.filter((rule) => /\.banner[\w-]*\s[^,]*\bbutton\b/.test(rule.selector));
  expect(bannerButtons.length).toBeGreaterThan(0);
  expect(
    bannerButtons.filter((rule) => /var\(--(?:plum|on-plum)\)/.test(rule.body)).map((rule) => rule.selector),
  ).toEqual([]);
  // Disabled is none of the roles, in a banner as anywhere: a dashed outline in muted text. Its hairline
  // takes back the full padding, so going offline never narrows the Pantry check's Check now.
  const disabled = declarations(".banner button:disabled");
  expect(disabled).toMatch(/border:\s*var\(--hairline\) dashed var\(--line-control\)/);
  expect(disabled).toMatch(/color:\s*var\(--ink-muted\)/);
  expect(disabled).toMatch(/padding-inline:\s*var\(--space-4\)/);
});

test("a stacked banner's button, such as the Override sheet's Resolve them, hugs its label rather than spanning the sheet", () => {
  // Stretched, it would read as one more of the sheet's actions, over Save anyway.
  expect(declarations(".banner.stack > button")).toMatch(/align-self:\s*flex-start/);
});

test("a danger button is a hairline and text in warn", () => {
  expect(declarations(".button-danger")).toMatch(/border-color:\s*var\(--warn\)/);
  expect(declarations(".button-danger")).toMatch(/color:\s*var\(--warn\)/);
});

test("a danger button takes the button type at the control's height, so a confirm sheet's action is never smaller than its Cancel", () => {
  const danger = declarationsNaming(".button-danger");
  expect(danger).toMatch(/font:\s*var\(--type-button\)/);
  expect(danger).toMatch(/padding-inline:\s*var\(--space-4\)/);
  expect(danger).toMatch(/min-height:\s*var\(--control\)/);
});

test("h2, h3 and h4 are three heading roles: section head, overline and body at 600", () => {
  expect(declarations("h2")).toMatch(/font:\s*var\(--type-title-sm\)/);
  expect(declarations("h3")).toMatch(/font:\s*var\(--type-label\)/);
  expect(declarations("h3")).toMatch(/text-transform:\s*uppercase/);
  expect(declarations("h4")).toMatch(/font:\s*var\(--type-body\)/);
  expect(declarations("h4")).toMatch(/font-weight:\s*600/);
});

test("a sheet's title takes the header's remaining width, so the close button sits at the right edge", () => {
  expect(declarations(".sheet-header .page-heading")).toMatch(/flex:\s*1/);
});

test("the Week's actions leave the title's line while a banner tops the app, so they never cover it", () => {
  const lifted = [...appCss.matchAll(/^([^{}]*\.week-screen:first-child[^{}]*)\{/gm)].map(
    ([, selector = ""]) => selector,
  );
  expect(lifted.length).toBeGreaterThan(0);
  for (const selector of lifted) expect(selector.replace(/\s+/g, "")).toContain(":not(:has(>.banner-top,");
});

test("a sheet's foot stays in view at its bottom edge while the sheet scrolls", () => {
  expect(declarations(".sheet-foot")).toMatch(/position:\s*sticky/);
  expect(declarations(".sheet-foot")).toMatch(/bottom:\s*0/);
});

test("a Recipe form's save and Cancel stay in view at the bottom edge, above the nav, across the page's width", () => {
  const foot = declarations(".form-foot");
  expect(foot).toMatch(/position:\s*sticky/);
  expect(foot).toMatch(/bottom:\s*calc\(var\(--nav\) \+ env\(safe-area-inset-bottom, 0px\)\)/);
  expect(foot).toMatch(/margin-inline:\s*calc\(-1 \* var\(--space-4\)\)/);
  expect(foot).toMatch(/background:\s*var\(--surface\)/);
});

test("a field focused under a Recipe form's held foot scrolls clear of it and the nav", () => {
  // The formatter wraps the sum over several lines.
  expect(declarations("html:has(.form-foot)").replace(/\s+/g, " ")).toMatch(
    /scroll-padding-bottom: calc\( ?var\(--nav\) \+ env\(safe-area-inset-bottom, 0px\) \+ var\(--form-foot-height, 0px\) \+ var\(--space-4\) ?\)/,
  );
});

test("Delete Recipe is set apart from the held foot, after a rule, at a section's rhythm or more", () => {
  const end = declarations(".form-end");
  expect(end).toMatch(/border-top:\s*var\(--hairline\) solid var\(--line\)/);
  // The screen's gap is space-4: the margin tops it up to a section's space-6 before the rule.
  expect(end).toMatch(/margin-top:\s*calc\(var\(--space-6\) - var\(--space-4\)\)/);
  expect(end).toMatch(/padding-top:\s*var\(--space-6\)/);
});

test("offline, a Recipe form's Needs a connection takes its own line under the held save and Cancel, which keep theirs", () => {
  expect(declarations(".form-foot > .control-reason")).toMatch(/flex-basis:\s*100%/);
});

test("offline, Delete Recipe keeps the edit view's width over the line saying why, as it has online", () => {
  expect(
    rules.find((rule) => /\.form-end\b/.test(rule.selector) && rule.selector.includes("> .control"))?.body,
  ).toMatch(/align-items:\s*stretch/);
});

test("offline, Remove photo's Needs a connection takes its own line under the edit view's photo row", () => {
  expect(declarations(".photo-edit > .control-reason")).toMatch(/flex-basis:\s*100%/);
});

test("no list renders the browser's markers", () => {
  expect(declarations("ul, ol")).toMatch(/list-style:\s*none/);
  expect(appCss).not.toMatch(/list-style:\s*(?!none)[a-z]/);
});

test("every list in the web components is classed, so none falls back to the browser's look", () => {
  expect(inComponents(/<(?:ul|ol)\b[^>]*>/g).filter((tag) => !/\bclass=/.test(tag))).toEqual([]);
});

test("a file input is only ever Mise's file picker, never the browser's", () => {
  expect(inComponents(/type="file"/g).filter((match) => !match.startsWith("FilePicker.tsx"))).toEqual([]);
});

test("a checkbox is drawn from the tokens, never the browser's", () => {
  expect(declarations('input[type="checkbox"]')).toMatch(/appearance:\s*none/);
});

const tokensCss = readFileSync(join(import.meta.dirname, "../src/styles/tokens.css"), "utf8");

/** The hex colour tokens set in the first rule for `selector` in tokens.css, by name. */
function colours(selector: string): Record<string, string> {
  const block = tokensCss.match(new RegExp(`${selector.replace(/[[\]]/g, "\\$&")}\\s*\\{([^}]*)\\}`))?.[1] ?? "";
  return Object.fromEntries(
    [...block.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6,8})\s*;/g)].map(([, name, hex]) => [name, hex]),
  );
}

/** The colour tokens in daylight and in the kitchen theme, which overrides daylight's. */
const daylight = colours(":root");
const themes = { daylight, kitchen: { ...daylight, ...colours('[data-theme="kitchen"]') } };

test("the app icon's, the manifest's and the page's first colours are daylight tokens, so the app matches before it styles itself", () => {
  const webDir = join(import.meta.dirname, "..");
  const tokenValues = new Set(Object.values(daylight).map((hex) => hex.toLowerCase()));
  const offPalette = ["public/icons/icon.svg", "public/manifest.webmanifest", "index.html"].flatMap((file) =>
    [...readFileSync(join(webDir, file), "utf8").matchAll(/#[0-9a-fA-F]{6}\b/g)]
      .map(([hex]) => hex.toLowerCase())
      .filter((hex) => !tokenValues.has(hex))
      .map((hex) => `${file}: ${hex}`),
  );
  expect(offPalette).toEqual([]);
});

type Rgb = [number, number, number];

/** A hex colour token as sRGB channels 0–255 and its alpha 0–1; fails the test if the token isn't a hex. */
function parseHex(hex: string | undefined): { rgb: Rgb; alpha: number } {
  expect(hex).toMatch(/^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/);
  const [r, g, b, a] = [1, 3, 5, 7].map((i) => Number.parseInt(hex?.slice(i, i + 2) || "ff", 16));
  return { rgb: [r ?? 0, g ?? 0, b ?? 0], alpha: (a ?? 255) / 255 };
}

/** WCAG relative luminance. */
function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, 1 to 21. */
function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** `hex` laid over an opaque `under`, as a browser blends them. */
function over(hex: string | undefined, under: Rgb): Rgb {
  const { rgb, alpha } = parseHex(hex);
  const [r, g, b] = rgb.map((c, i) => alpha * c + (1 - alpha) * under[i as 0 | 1 | 2]);
  return [r ?? 0, g ?? 0, b ?? 0];
}

/** The two extremes a photo under a translucent scrim can be. */
const photos: Rgb[] = [
  [255, 255, 255],
  [0, 0, 0],
];

test.each(Object.entries(themes))("on-photo text reads at 4.5:1 on the scrim over any photo, %s", (_, theme) => {
  for (const photo of photos) {
    expect(contrast(parseHex(theme["on-photo"]).rgb, over(theme.scrim, photo))).toBeGreaterThanOrEqual(4.5);
  }
});

test("in kitchen mode the scrim stands off the page at 3:1 over any photo, so a Leftovers thumb's corner mark shows", () => {
  const surface = parseHex(themes.kitchen.surface).rgb;
  for (const photo of photos) {
    expect(contrast(over(themes.kitchen.scrim, photo), surface)).toBeGreaterThanOrEqual(3);
  }
});

test.each(Object.entries(themes))(
  "today's day is a plum-soft ground in a plum ring, and what's on it reads, %s",
  (_, theme) => {
    const today = declarations('.day[aria-current="date"]');
    expect(today).toMatch(/background:\s*var\(--plum-soft\)/);
    expect(today).toMatch(/border:\s*2px solid var\(--plum\)/);
    // Keep, Change and Choose are outlined in plum-ink there: line-control is under 3:1 on plum-soft.
    expect(today).toMatch(/--line-control:\s*var\(--plum-ink\)/);
    const ground = parseHex(theme["plum-soft"]).rgb;
    expect(contrast(parseHex(theme.ink).rgb, ground)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(parseHex(theme["ink-muted"]).rgb, ground)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(parseHex(theme["plum-ink"]).rgb, ground)).toBeGreaterThanOrEqual(3);
    expect(contrast(parseHex(theme.plum).rgb, ground)).toBeGreaterThanOrEqual(3);
    expect(contrast(parseHex(theme.plum).rgb, parseHex(theme.surface).rgb)).toBeGreaterThanOrEqual(3);
  },
);

test("every mic is the chat sheet's, a field-sized circle, so none is smaller where you stand further off", () => {
  expect(declarations(".mic")).toMatch(/width:\s*var\(--field\)/);
  expect(declarations(".mic")).toMatch(/height:\s*var\(--field\)/);
  const mics = inComponents(/<button\b[^>]*aria-label=\{t\("chat\.voice\.start"\)\}/g);
  expect(mics.length).toBeGreaterThanOrEqual(2);
  expect(mics.filter((mic) => !/\bclass="icon-button mic"/.test(mic))).toEqual([]);
});

test("the listening indicator's mic is icon-sized, so it grows with kitchen mode", () => {
  expect(declarations(".voice-listening .icon")).toMatch(/width:\s*var\(--icon\)/);
  expect(declarations(".voice-listening .icon")).toMatch(/height:\s*var\(--icon\)/);
});

test("End voice keeps its width beside the listening indicator, so in a longer language its words wrap, not End voice", () => {
  expect(declarations(".voice-listening button")).toMatch(/flex:\s*none/);
});

test("a Recipe page's Edit and photo buttons start at the page's edge, with no thumb to start in from", () => {
  const actions = declarations(".recipe-actions");
  expect(actions).toMatch(/flex-wrap:\s*wrap/);
  expect(actions).not.toMatch(/padding/);
});

test("the Recipes list's two add buttons share a line as 44px row buttons, wrapping only when their words don't fit, in kitchen mode too", () => {
  const recipes = components.find(({ file }) => file === "Recipes.tsx")?.source ?? "";
  const add = recipes.match(/<div class="recipes-add">([\s\S]*?)<\/div>/)?.[1] ?? "";
  expect([...add.matchAll(/<button[^>]*class="([^"]*)"/g)].map(([, classes]) => classes)).toEqual([
    "button-row",
    "button-row",
  ]);
  expect(declarations("button, .button")).toMatch(/min-height:\s*var\(--touch-min\)/);
  const line = declarations(".recipes-add");
  expect(line).toMatch(/display:\s*flex/);
  expect(line).toMatch(/flex-wrap:\s*wrap/);
  // Kitchen mode changes colour and size, never this layout, and nothing sizes the buttons down from a row's.
  const naming = rules.filter((rule) => rule.selector.includes(".recipes-add"));
  expect(naming.map((rule) => rule.selector)).toEqual([".recipes-add"]);
});

test("an Ingredient's Unresolved chip is centred on its line, and stays beside it in kitchen mode's larger type", () => {
  const line = declarations(".ingredients li:has(> .chip-button)");
  expect(line).toMatch(/align-items:\s*center/);
  expect(line).toMatch(/flex-wrap:\s*nowrap/);
  expect(declarations(".ingredients li:has(> .chip-button) > :not(.chip-button)")).toMatch(/min-width:\s*0/);
  expect(declarations(".ingredients li > .chip-button")).toMatch(/flex:\s*none/);
});

test("a Recipe page's Allergens unknown and On the plan banners keep their button beside the sentence in kitchen mode, as in daylight", () => {
  const recipes = components.find(({ file }) => file === "Recipes.tsx")?.source ?? "";
  const planIt = components.find(({ file }) => file === "PlanIt.tsx")?.source ?? "";
  expect(recipes).toMatch(/class="banner banner-amber banner-nowrap">\s*<p>\{allergensText/);
  expect(planIt).toMatch(/class="banner banner-plum banner-nowrap" role="status">\s*<p>\{text\(\)\}/);
  expect(declarations(".banner-nowrap")).toMatch(/flex-wrap:\s*nowrap/);
});

test("a loading Recipe row's lines take their own type's height, so they grow with kitchen mode as the row does", () => {
  expect(declarations(".sk-row-title")).toMatch(/font:\s*var\(--type-title-sm\)/);
  expect(declarations(".sk-row-meta")).toMatch(/font:\s*var\(--type-meta\)/);
  expect(declarations(".sk-page-title")).toMatch(/font:\s*var\(--type-display\)/);
});

test("a field's placeholder is muted ink at full strength, never the browser's faint grey", () => {
  const placeholder = declarations("input::placeholder, textarea::placeholder");
  expect(placeholder).toMatch(/color:\s*var\(--ink-muted\)/);
  expect(placeholder).toMatch(/opacity:\s*1/);
});
