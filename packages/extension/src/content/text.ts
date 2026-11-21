import { Readability } from "@mozilla/readability";

/** Params of the `page.text` op (TSD-01 section 5.2). */
export interface PageTextParams {
  maxChars: number;
}

export interface PageTextResult {
  title: string;
  url: string;
  text: string;
  source: "readability" | "fallback";
  truncated: boolean;
}

/** Readability output with less text than this uses the fallback (TSD-05 section 6). */
const MIN_READABLE_CHARS = 200;

const FALLBACK_ROOTS = ["main", "[role=main]", "article", "body"];

const FALLBACK_REMOVE = [
  "nav",
  "header",
  "footer",
  "aside",
  "script",
  "style",
  "noscript",
  "svg",
  "[aria-hidden=true]",
  "[role=navigation]",
  "[role=banner]",
  "[role=contentinfo]",
  "[role=complementary]",
].join(",");

const BLOCKS = new Set([
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "CAPTION",
  "DD",
  "DETAILS",
  "DIALOG",
  "DIV",
  "DL",
  "DT",
  "FIELDSET",
  "FIGCAPTION",
  "FIGURE",
  "FOOTER",
  "FORM",
  "HEADER",
  "HR",
  "MAIN",
  "NAV",
  "OL",
  "P",
  "SECTION",
  "SUMMARY",
  "TABLE",
  "TR",
  "UL",
]);

const HEADING = /^H([1-6])$/;

/** The hint at the end of the truncation marker. */
const MORE_HINT = "use read_page or find for a part of the page";

/** The fallback root: a clone of the first match, without navigation and other page chrome. */
export function fallbackRoot(doc: Document): Element {
  const found = FALLBACK_ROOTS.map((s) => doc.querySelector(s)).find((el) => el !== null);
  const root = (found ?? doc.documentElement).cloneNode(true) as Element;
  for (const el of root.querySelectorAll(FALLBACK_REMOVE)) el.remove();
  return root;
}

interface Block {
  text: string;
  item: boolean;
}

/**
 * Convert a DOM subtree to plain text (TSD-05 section 6, step 3). Headings get `#` marks,
 * list items `- `, `pre` keeps its whitespace. Blocks are separated by a blank line;
 * consecutive list items by one line break.
 */
export function toText(root: Node): string {
  const blocks: Block[] = [];
  let line = "";
  let item = false;

  const flush = (): void => {
    const text = line.replace(/ *\n */g, "\n").trim();
    if (text) blocks.push({ text: item ? `- ${text}` : text, item });
    line = "";
    item = false;
  };

  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      line += (node.nodeValue ?? "").replace(/\s+/g, " ");
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    const heading = HEADING.exec(el.tagName);
    if (heading) {
      flush();
      line = `${"#".repeat(Number(heading[1]))} ${(el.textContent ?? "").replace(/\s+/g, " ").trim()}`;
      flush();
    } else if (el.tagName === "PRE") {
      flush();
      const text = (el.textContent ?? "").replace(/^\n+|\s+$/g, "");
      if (text) blocks.push({ text, item: false });
    } else if (el.tagName === "BR") {
      line += "\n";
    } else if (el.tagName === "LI") {
      flush();
      item = true;
      for (const child of el.childNodes) walk(child);
      flush();
    } else if (BLOCKS.has(el.tagName)) {
      flush();
      for (const child of el.childNodes) walk(child);
      flush();
    } else {
      if (el.tagName === "TD" || el.tagName === "TH") line += " ";
      for (const child of el.childNodes) walk(child);
    }
  };

  walk(root);
  flush();
  return blocks
    .map((b, i) => (i === 0 ? b.text : `${b.item && blocks[i - 1]?.item ? "\n" : "\n\n"}${b.text}`))
    .join("");
}

/** Cut `text` to `maxChars` and add the marker of TSD-02 section 1. */
export function capChars(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false };
  const rest = text.length - maxChars;
  return {
    text: `${text.slice(0, maxChars)}\n[truncated: ${rest} more characters; ${MORE_HINT}]`,
    truncated: true,
  };
}

/** The readable text of the document: Readability first, the fallback root second. */
export function extractText(doc: Document): { text: string; source: PageTextResult["source"] } {
  const clone = doc.cloneNode(true) as Document;
  const article = new Readability(clone, { charThreshold: 500 }).parse();
  if (article?.content && (article.textContent ?? "").trim().length >= MIN_READABLE_CHARS) {
    // DOMParser does not run scripts in the parsed document.
    const parsed = new DOMParser().parseFromString(article.content, "text/html");
    return { text: toText(parsed.body), source: "readability" };
  }
  return { text: toText(fallbackRoot(doc)), source: "fallback" };
}

/** The `page.text` op (TSD-05 section 6). */
export function pageText(params: unknown): PageTextResult {
  const { maxChars } = params as PageTextParams;
  const { text, source } = extractText(document);
  return { title: document.title, url: location.href, source, ...capChars(text, maxChars) };
}
