// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { capChars, extractText, fallbackRoot, pageText, toText } from "../src/content/text.js";

const sentence =
  "Tide tables give the time and height of high and low water for one harbor, computed from years of gauge readings. ";

function html(markup: string): Element {
  const div = document.createElement("div");
  div.innerHTML = markup;
  return div;
}

beforeEach(() => {
  document.head.innerHTML = "<title>Fixture</title>";
  document.body.innerHTML = "";
});

describe("toText", () => {
  it("marks headings with # per level and lists with - ", () => {
    const root = html(
      "<h1>Top</h1><h3> Sub  title </h3><ul><li>One</li><li>Two <b>bold</b></li></ul>",
    );
    expect(toText(root)).toBe("# Top\n\n### Sub title\n\n- One\n- Two bold");
  });

  it("separates blocks with a blank line and collapses other whitespace", () => {
    const root = html(
      "<p>First\n   para  <em>here</em></p><div>Second</div>Tail <span>text</span>",
    );
    expect(toText(root)).toBe("First para here\n\nSecond\n\nTail text");
  });

  it("keeps the whitespace of pre", () => {
    const root = html("<p>Before</p><pre>\na  =  1\n    b = 2\n</pre><p>After</p>");
    expect(toText(root)).toBe("Before\n\na  =  1\n    b = 2\n\nAfter");
  });
});

describe("fallbackRoot", () => {
  it("uses main and removes navigation, page chrome, and hidden parts", () => {
    document.body.innerHTML = `
      <div>OUTSIDE</div>
      <main>
        <header>HEADER</header><nav>NAV</nav><aside>ASIDE</aside><footer>FOOTER</footer>
        <div aria-hidden="true">HIDDEN</div><div role="navigation">RNAV</div>
        <div role="banner">BANNER</div><div role="contentinfo">INFO</div>
        <div role="complementary">COMP</div><script>SCRIPT</script><style>.x{}</style>
        <noscript>NOSCRIPT</noscript><svg><text>SVG</text></svg>
        <p>Body text</p>
      </main>`;
    expect(toText(fallbackRoot(document))).toBe("Body text");
    // The page itself is not changed.
    expect(document.querySelector("main nav")).not.toBeNull();
  });

  it("B-065: the clone belongs to an inert document, not the live document", () => {
    document.body.innerHTML = `<main><video src="/v.mp4"></video><img src="/i.png"><p>Text</p></main>`;
    const root = fallbackRoot(document);
    expect(root.ownerDocument).not.toBe(document);
    expect(root.querySelector("video")).not.toBeNull();
    expect(document.querySelector("main video")).not.toBeNull();
  });

  it("takes [role=main], then article, then body", () => {
    document.body.innerHTML = `<p>B</p><article>A</article><div role="main">R</div>`;
    expect(toText(fallbackRoot(document))).toBe("R");
    document.body.innerHTML = `<p>B</p><article>A</article>`;
    expect(toText(fallbackRoot(document))).toBe("A");
    document.body.innerHTML = `<p>B</p>`;
    expect(toText(fallbackRoot(document))).toBe("B");
  });
});

describe("extractText", () => {
  it("uses Readability on an article page", () => {
    document.body.innerHTML = `
      <nav><a href="#a">NAV-MARKER Home</a></nav>
      <article>
        <h1>How tides work</h1>
        ${`<p>${sentence.repeat(4)}</p>`.repeat(5)}
        <ul><li>M2 constituent</li><li>S2 constituent</li></ul>
      </article>
      <footer>FOOTER-MARKER</footer>`;
    const { text, source } = extractText(document);
    expect(source).toBe("readability");
    expect(text).toContain("Tide tables give the time");
    expect(text).toContain("- M2 constituent\n- S2 constituent");
    expect(text).not.toContain("NAV-MARKER");
    expect(text).not.toContain("FOOTER-MARKER");
  });

  it("uses the fallback on a short page", () => {
    document.body.innerHTML = `<nav>NAV</nav><main><h2>Short</h2><p>Only a little text.</p></main>`;
    expect(extractText(document)).toEqual({
      text: "## Short\n\nOnly a little text.",
      source: "fallback",
    });
  });
});

describe("capChars and pageText", () => {
  it("leaves short text alone", () => {
    expect(capChars("abc", 1000)).toEqual({ text: "abc", truncated: false });
  });

  it("cuts to maxChars and adds the truncation marker", () => {
    const { text, truncated } = capChars("x".repeat(1500), 1000);
    expect(truncated).toBe(true);
    expect(text).toBe(
      `${"x".repeat(1000)}\n[truncated: 500 more characters; use read_page or find for a part of the page]`,
    );
  });

  it("returns title, url, source, and the capped text", () => {
    document.body.innerHTML = `<main><p>${"word ".repeat(400)}</p></main>`;
    const result = pageText({ maxChars: 1000 });
    expect(result).toMatchObject({
      title: "Fixture",
      url: location.href,
      source: "readability",
      truncated: true,
    });
    expect(result.text).toMatch(/\n\[truncated: \d+ more characters; .+\]$/);
  });
});
