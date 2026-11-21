import type { ImageTier } from "@local-chrome-mcp/shared";
import { cssToScreenshotBox, scaleFor } from "@local-chrome-mcp/shared/imageScale";
import { computeAccessibleName } from "dom-accessibility-api";
import { clip, roleOf } from "./describe.js";
import { CursorCheck, directText, isInteractive, offscreen } from "./readPage.js";
import { refFor } from "./refs.js";
import { walkVisible } from "./visibility.js";

/** Content op `page.find` params. The service worker adds `tier` from `chrome.storage.session`. */
export interface FindParams {
  query: string;
  limit: number;
  tier: ImageTier;
}

export interface FindMatch {
  ref: string;
  role: string;
  name: string;
  /** `(x, y, width, height)` in screenshot px. */
  box: [number, number, number, number];
  score: number;
  offscreen: boolean;
}

export interface FindResult {
  matches: FindMatch[];
}

const MAX_ELEMENTS = 10000;
const DIRECT_TEXT_MAX = 200;
const CONTENT_TEXT_MAX = 120;
const NAME_MAX = 100;
const THRESHOLD = 0.3;

const STOP_WORDS = new Set(["the", "a", "an", "to", "for", "on", "of"]);

/** Role words (TSD-05 section 5.2). Two-word entries are checked before one-word entries. */
const ROLE_WORDS: Record<string, string[]> = {
  "text box": ["textbox", "searchbox"],
  "check box": ["checkbox"],
  "menu item": ["menu", "menuitem"],
  button: ["button"],
  btn: ["button"],
  link: ["link"],
  input: ["textbox", "searchbox"],
  field: ["textbox", "searchbox"],
  textbox: ["textbox", "searchbox"],
  box: ["textbox", "searchbox"],
  search: ["searchbox"],
  checkbox: ["checkbox"],
  radio: ["radio"],
  dropdown: ["combobox", "listbox"],
  select: ["combobox", "listbox"],
  combo: ["combobox", "listbox"],
  tab: ["tab"],
  menu: ["menu", "menuitem"],
  image: ["img"],
  icon: ["img"],
  logo: ["img"],
  heading: ["heading"],
  title: ["heading"],
};

export interface Query {
  /** Content terms, in query order, without stop words. */
  terms: string[];
  /** Quoted phrases, as normalized tokens. Each must appear in a field. */
  phrases: string[][];
  /** Roles that the query names. Empty if it names none. */
  roles: Set<string>;
  /** True if the query has the role word `search`: names that contain "search" count as a role match. */
  search: boolean;
}

/** Lowercase words of `text`, split on anything that is not a letter or digit, without stop words. */
function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t !== "" && !STOP_WORDS.has(t));
}

/** Split `id`-like values on `-`, `_`, and camelCase before `tokens`. */
function idTokens(text: string): string[] {
  return tokens(text.replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2").replace(/[-_]/g, " "));
}

/** Parse the query (TSD-05 section 5.2). */
export function parseQuery(query: string): Query {
  const phrases: string[][] = [];
  const terms: string[] = [];
  const roles = new Set<string>();
  let search = false;
  // One left-to-right pass keeps the terms in query order. Odd segments are inside quotes,
  // except the text after an unmatched last quote.
  const segments = query.split('"');
  segments.forEach((segment, index) => {
    if (index % 2 === 1 && index < segments.length - 1) {
      const words = tokens(segment);
      if (words.length > 0) {
        phrases.push(words);
        terms.push(...words);
      }
      return;
    }
    const words = segment
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean);
    for (let i = 0; i < words.length; i++) {
      const pair = `${words[i]} ${words[i + 1]}`;
      const word = words[i] ?? "";
      const pairRoles = i + 1 < words.length ? ROLE_WORDS[pair] : undefined;
      if (pairRoles) {
        pairRoles.forEach((r) => roles.add(r));
        i++;
      } else if (Object.hasOwn(ROLE_WORDS, word)) {
        ROLE_WORDS[word]?.forEach((r) => roles.add(r));
        if (word === "search") search = true;
      } else if (!STOP_WORDS.has(word)) {
        terms.push(word);
      }
    }
  });
  return { terms, phrases, roles, search };
}

/** True if `seq` appears in `field` as consecutive tokens. */
function containsSeq(field: string[], seq: string[]): boolean {
  if (seq.length === 0 || seq.length > field.length) return false;
  for (let i = 0; i + seq.length <= field.length; i++) {
    if (seq.every((t, j) => field[i + j] === t)) return true;
  }
  return false;
}

/** Field score (TSD-05 section 5.3). */
function fieldScore(field: string[], terms: string[]): number {
  if (terms.length === 0 || field.length === 0) return 0;
  if (field.length === terms.length && containsSeq(field, terms)) return 1;
  if (containsSeq(field, terms)) return 0.8;
  const matched = terms.filter((t) => field.includes(t)).length;
  return (0.6 * matched) / terms.length;
}

interface Field {
  tokens: string[];
  weight: number;
}

function fieldsOf(el: Element, name: string, text: string): Field[] {
  const fields: Field[] = [
    { tokens: tokens(name), weight: 1 },
    { tokens: tokens(text), weight: 0.8 },
  ];
  for (const attr of ["placeholder", "title", "alt", "aria-description"]) {
    const value = el.getAttribute(attr);
    if (value) fields.push({ tokens: tokens(value), weight: 0.7 });
  }
  for (const attr of ["id", "name", "data-testid", "aria-label"]) {
    const value = el.getAttribute(attr);
    if (value) fields.push({ tokens: idTokens(value), weight: 0.5 });
  }
  return fields;
}

interface Scored {
  el: Element;
  order: number;
  name: string;
  text: string;
  box: DOMRect;
  score: number;
  interactive: boolean;
  /** Tokens of the best field, joined. Dedupe compares it. */
  matched: string;
}

/**
 * Score one candidate, or return null if it is not a match (TSD-05 section 5.3, D-067).
 * With content terms, an element must match at least one term and reach the threshold.
 * With role words only, every element with a matching role is a match, with no threshold.
 */
function scoreOf(
  el: Element,
  q: Query,
  name: string,
  text: string,
  box: DOMRect,
  interactive: boolean,
): { score: number; matched: string } | null {
  const roleOnly = q.terms.length === 0;
  const roleMatch = q.roles.has(roleOf(el)) || (q.search && tokens(name).includes("search"));
  let best = 0;
  let matched = "";
  if (!roleOnly) {
    const fields = fieldsOf(el, name, text);
    if (!q.phrases.every((p) => fields.some((f) => containsSeq(f.tokens, p)))) return null;
    for (const f of fields) {
      const s = f.weight * fieldScore(f.tokens, q.terms);
      if (s > best) {
        best = s;
        matched = f.tokens.join(" ");
      }
    }
    if (best === 0) return null;
  } else if (!roleMatch) {
    return null;
  }
  let score = best;
  if (q.roles.size > 0) score = roleMatch ? score + 0.2 : score * 0.5;
  if (interactive) score += 0.05;
  if (!offscreen(box)) score += 0.05;
  // Round away float noise such as 0.2 + 0.05 + 0.05 = 0.30000000000000004.
  score = Math.round(Math.min(1, Math.max(0, score)) * 1e6) / 1e6;
  return !roleOnly && score < THRESHOLD ? null : { score, matched };
}

/** The parent in the composed tree: crosses shadow roots to the host. */
function composedParent(el: Element): Element | null {
  if (el.parentElement) return el.parentElement;
  const parent = el.parentNode;
  return parent instanceof ShadowRoot ? parent.host : null;
}

/**
 * Dedupe (TSD-05 section 5.3): when an element and its descendant match with the same matched
 * text, keep the interactive one, else the descendant.
 */
function dedupe(matches: Scored[]): Scored[] {
  const byEl = new Map(matches.map((m) => [m.el, m]));
  const dropped = new Set<Scored>();
  for (const m of matches) {
    for (let a = composedParent(m.el); a && !dropped.has(m); a = composedParent(a)) {
      const anc = byEl.get(a);
      if (!anc || dropped.has(anc) || anc.matched !== m.matched) continue;
      dropped.add(anc.interactive && !m.interactive ? m : anc);
    }
  }
  return matches.filter((m) => !dropped.has(m));
}

/** Run `find` (TSD-05 section 5). */
export function find(params: FindParams): FindResult {
  const q = parseQuery(params.query);
  if (q.terms.length === 0 && q.roles.size === 0) return { matches: [] };
  const cursor = new CursorCheck();
  const scored: Scored[] = [];
  let order = 0;
  walkVisible(
    document.body ?? document.documentElement,
    {
      enter(el, box) {
        order++;
        if (!box) return;
        const text = directText(el);
        const name = computeAccessibleName(el).replace(/\s+/g, " ").trim();
        const interactive = isInteractive(el, cursor);
        if (!interactive && name === "" && (text === "" || text.length > DIRECT_TEXT_MAX)) return;
        const result = scoreOf(el, q, name, text, box, interactive);
        if (result) scored.push({ el, order, name, text, box, interactive, ...result });
      },
    },
    MAX_ELEMENTS,
  );

  // Role-only matches have no matched text, so there is nothing to dedupe.
  const top = (q.terms.length === 0 ? scored : dedupe(scored))
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, params.limit);
  // Refs in document order among the returned matches (TSD-05 section 3).
  [...top].sort((a, b) => a.order - b.order).forEach((m) => refFor(m.el));

  const s = scaleFor(innerWidth, innerHeight, params.tier);
  return {
    matches: top.map((m) => ({
      ref: refFor(m.el),
      role: roleOf(m.el),
      name: m.name ? clip(m.name, NAME_MAX) : clip(m.text, CONTENT_TEXT_MAX),
      box: cssToScreenshotBox(m.box, s),
      score: m.score,
      offscreen: offscreen(m.box),
    })),
  };
}
