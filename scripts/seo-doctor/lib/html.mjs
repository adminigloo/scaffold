// @ts-check
//
// READING SERVED HTML WITH REGULAR EXPRESSIONS, AND SAYING SO. The doctor
// reads the handful of shapes title, meta, link, h1, img and JSON-LD tags take
// in a served page. It is not a DOM. The same approach as
// @adminigloo/seo-reports' audit, kept here with no dependency so the doctor
// runs from a fresh checkout with nothing built.

/** @type {Readonly<Record<string, string>>} */
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };

/**
 * The few entities titles and descriptions actually carry.
 * @param {string} text
 * @returns {string}
 */
export function decodeEntities(text) {
  return text.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+[0-9]*);/gi, (whole, /** @type {string} */ name) => {
    const lower = name.toLowerCase();
    const known = ENTITIES[lower];
    if (known !== undefined) return known;
    if (lower.startsWith("#x")) return String.fromCodePoint(parseInt(lower.slice(2), 16) || 32);
    if (lower.startsWith("#")) return String.fromCodePoint(Number(lower.slice(1)) || 32);
    return whole;
  });
}

/**
 * An attribute's value from one tag, entities read; null when absent.
 * @param {string} tag
 * @param {string} name
 * @returns {string | null}
 */
export function attrOf(tag, name) {
  const match = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(tag);
  if (!match) return null;
  return decodeEntities(match[2] ?? match[3] ?? match[4] ?? "");
}

/**
 * Whether a tag carries an attribute at all (`<img alt>` counts as present).
 * @param {string} tag
 * @param {string} name
 */
export function hasAttr(tag, name) {
  return new RegExp(`\\s${name}(\\s*=|[\\s/>])`, "i").test(tag);
}

/**
 * The page without scripts, styles, inline SVG, noscript and comments, so a
 * `<title>` inside an SVG icon or an `<h1>` inside a script string is never
 * read as the page's own.
 * @param {string} html
 */
export function visibleMarkup(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, " ")
    .replace(/<svg\b[\s\S]*?<\/svg\s*>/gi, " ")
    .replace(/<noscript\b[\s\S]*?<\/noscript\s*>/gi, " ");
}

/**
 * Every `content` of the meta tags named `key` (by name or property).
 * @param {string} html
 * @param {string} key
 * @returns {string[]}
 */
export function metaContents(html, key) {
  /** @type {string[]} */
  const out = [];
  for (const tag of visibleMarkup(html).match(/<meta\b[^>]*>/gi) ?? []) {
    const name = attrOf(tag, "name") ?? attrOf(tag, "property");
    if (name?.toLowerCase() === key.toLowerCase()) out.push(attrOf(tag, "content") ?? "");
  }
  return out;
}

/**
 * The first meta tag named `key`; null when there is none.
 * @param {string} html
 * @param {string} key
 */
export function metaContent(html, key) {
  return metaContents(html, key)[0] ?? null;
}

/**
 * The page's title, whitespace collapsed; null when it has none.
 * @param {string} html
 */
export function titleOf(html) {
  const raw = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(visibleMarkup(html))?.[1];
  return raw === undefined ? null : decodeEntities(raw.replace(/\s+/g, " ").trim());
}

/**
 * The canonical link's href as written; null when there is none.
 * @param {string} html
 */
export function canonicalOf(html) {
  for (const tag of visibleMarkup(html).match(/<link\b[^>]*>/gi) ?? []) {
    const rel = attrOf(tag, "rel")?.toLowerCase().split(/\s+/) ?? [];
    if (rel.includes("canonical")) return (attrOf(tag, "href") ?? "").trim();
  }
  return null;
}

/**
 * How many `<h1>` elements the page has.
 * @param {string} html
 */
export function h1Count(html) {
  return (visibleMarkup(html).match(/<h1[\s>]/gi) ?? []).length;
}

/**
 * The first `<h1>`'s text, inner tags stripped and whitespace collapsed;
 * null when the page has none. Step 3.15 compares this across pages,
 * normalized further, to catch duplicate content a shared title or
 * description check alone would miss.
 * @param {string} html
 */
export function h1TextOf(html) {
  const raw = /<h1[^>]*>([\s\S]*?)<\/h1\s*>/i.exec(visibleMarkup(html))?.[1];
  if (raw === undefined) return null;
  const text = decodeEntities(raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
  return text === "" ? null : text;
}

/**
 * Every `<img>`: its src and its alt (null when the attribute is missing,
 * "" when it is empty on purpose).
 * @param {string} html
 * @returns {{ src: string, alt: string | null }[]}
 */
export function imagesOf(html) {
  return (visibleMarkup(html).match(/<img\b[^>]*>/gi) ?? []).map((tag) => ({
    src: attrOf(tag, "src") ?? attrOf(tag, "data-src") ?? "",
    alt: hasAttr(tag, "alt") ? (attrOf(tag, "alt") ?? "") : null,
  }));
}

/**
 * Every JSON-LD block, parsed. A block that does not parse keeps its error.
 * @param {string} html
 * @returns {{ value?: unknown, error?: string }[]}
 */
export function jsonLdBlocks(html) {
  /** @type {{ value?: unknown, error?: string }[]} */
  const out = [];
  const pattern = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  for (let match = pattern.exec(html); match; match = pattern.exec(html)) {
    const type = attrOf(`<script ${match[1] ?? ""}>`, "type");
    if (type?.toLowerCase() !== "application/ld+json") continue;
    try {
      out.push({ value: JSON.parse(match[2] ?? "") });
    } catch (error) {
      out.push({ error: error instanceof Error ? error.message : String(error) });
    }
  }
  return out;
}

/**
 * Every `<a href>` on the page, resolved against its address (http and https
 * only, fragments dropped).
 * @param {string} html
 * @param {string} pageUrl
 * @returns {string[]}
 */
export function linksOf(html, pageUrl) {
  /** @type {Set<string>} */
  const out = new Set();
  for (const tag of visibleMarkup(html).match(/<a\b[^>]*>/gi) ?? []) {
    const href = attrOf(tag, "href")?.trim();
    if (!href || href.startsWith("#") || /^(mailto|tel|javascript|data|sms):/i.test(href)) continue;
    try {
      const url = new URL(href, pageUrl);
      if (url.protocol !== "http:" && url.protocol !== "https:") continue;
      url.hash = "";
      out.add(url.toString());
    } catch {
      // a broken href is the page's own problem; nothing to follow
    }
  }
  return [...out];
}

/**
 * Whether robots directives (a meta tag's content or an X-Robots-Tag value,
 * including the `googlebot: noindex` form) ask to be left out of search.
 * @param {string} directives
 */
export function noindexIn(directives) {
  return /(^|[\s,:])(noindex|none)([\s,]|$)/i.test(directives);
}

/**
 * Two addresses that name the same page: same scheme, host, path (a trailing
 * slash aside) and query.
 * @param {string} a
 * @param {string} b
 */
export function samePage(a, b) {
  try {
    const x = new URL(a);
    const y = new URL(b);
    /** @param {URL} u */
    const path = (u) => (u.pathname.length > 1 ? u.pathname.replace(/\/+$/, "") : u.pathname);
    return x.protocol === y.protocol && x.host.toLowerCase() === y.host.toLowerCase() && path(x) === path(y) && x.search === y.search;
  } catch {
    return false;
  }
}

/**
 * Every object in a JSON-LD value that has an `@type`, nested ones and
 * `@graph` members included.
 * @param {unknown} value
 * @param {Record<string, unknown>[]} [out]
 * @returns {Record<string, unknown>[]}
 */
export function typedNodes(value, out = []) {
  if (Array.isArray(value)) {
    for (const item of value) typedNodes(item, out);
    return out;
  }
  if (!value || typeof value !== "object") return out;
  const record = /** @type {Record<string, unknown>} */ (value);
  if (record["@type"] !== undefined) out.push(record);
  for (const [key, child] of Object.entries(record)) {
    if (key === "@context") continue;
    if (child && typeof child === "object") typedNodes(child, out);
  }
  return out;
}

/**
 * A node's types as a list.
 * @param {Record<string, unknown>} node
 * @returns {string[]}
 */
export function typesOf(node) {
  const type = node["@type"];
  if (typeof type === "string") return [type];
  if (Array.isArray(type)) return type.filter((t) => typeof t === "string");
  return [];
}
