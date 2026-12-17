import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SearchCheck, type SearchCheckTransport } from "../ui.js";

/**
 * The section's heading is the host's to place (QA 2026-12-16): an admin
 * page with its own H1 "Search check" got a second heading from the
 * component. `headingLevel: "none"` leaves it out; the section stays named
 * by its aria-label.
 */

const never: SearchCheckTransport = {
  overview: () => new Promise(() => undefined),
  check: () => new Promise(() => undefined),
};

describe("SearchCheck's heading", () => {
  it("is an h2 by default, an h3 on request, and absent with \"none\"", () => {
    expect(renderToStaticMarkup(<SearchCheck transport={never} />)).toContain('<h2 class="aisc-title">Search check</h2>');
    expect(renderToStaticMarkup(<SearchCheck transport={never} headingLevel={3} />)).toContain('<h3 class="aisc-title">Search check</h3>');
    const none = renderToStaticMarkup(<SearchCheck transport={never} headingLevel="none" />);
    expect(none).not.toContain("aisc-title");
    expect(none).toContain('aria-label="Search check"');
    expect(none).toContain("How Google, Bing and AI assistants");
  });
});
