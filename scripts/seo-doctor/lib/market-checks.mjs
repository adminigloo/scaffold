// @ts-check
//
// READY TO MARKET (playbook phase 10): what has to be true in the code and on
// the live site before money or time goes into ads, outreach or a marketing
// report. Every check here is something a marketing review had to find by
// hand (two consumer apps, 2026-12-20): a homepage that took 6.6
// seconds to show its main content, no ad tags, a tracker that waited for a
// banner click, a third of paid orders with no source, no proof on the page
// and no way to leave an email.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { jsonLdBlocks, samePage, typedNodes, typesOf, visibleMarkup } from "./html.mjs";
import { describeError, USER_AGENT } from "./http.mjs";
import { codeMatching, codeOf, isPrivateRoute, isTestFile, loadProject } from "./project-checks.mjs";

/**
 * @typedef {import("./steps.mjs").Result} Result
 * @typedef {import("./site-checks.mjs").Page} Page
 * @typedef {import("./http.mjs").FetchLike} FetchLike
 *
 * Which ad tags the code has: the kit's <AdTags>, an app's own, none, or not
 * known (the project folder wasn't given).
 * @typedef {"kit" | "custom" | null} AdTagKind
 */

/** The variables the kit's <AdTags> reads by default (@adminigloo/analytics/ads). */
export const AD_TAG_ENV = ["NEXT_PUBLIC_META_PIXEL_ID", "NEXT_PUBLIC_GOOGLE_TAG_ID", "NEXT_PUBLIC_TIKTOK_PIXEL_ID", "NEXT_PUBLIC_PINTEREST_TAG_ID"];

/** Google's lines for Largest Contentful Paint: good at or under 2.5 s, poor over 4.0 s. */
export const LCP_GOOD_MS = 2500;
export const LCP_POOR_MS = 4000;
/** Pages sent to PageSpeed Insights in one run: the home page and up to two more. */
export const MAX_SPEED_PAGES = 3;
const PSI_ENDPOINT = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed";

/** An ad platform's own tag, in code or in served HTML. */
export const VENDOR_TAG =
  /connect\.facebook\.net\/[^"'\s]*fbevents|\bfbq\s*\(|googletagmanager\.com\/(gtag\/js|gtm\.js)|\bgtag\s*\(\s*['"]config|analytics\.tiktok\.com|\bttq\.(load|page|track)\b|s\.pinimg\.com\/ct\/core|\bpintrk\s*\(/;

/** A conversion sent to an ad platform through the kit's helper. */
const KIT_AD_CONVERSION = /\btrackAdConversion\s*\(|<AdConversion\b/;
/** A conversion sent with a platform's own call. */
const VENDOR_AD_CONVERSION = new RegExp(
  [
    String.raw`\bfbq\s*\(\s*['"]track(Single)?['"]\s*,\s*(['"][^'"]+['"]\s*,\s*)?['"](Purchase|Lead|CompleteRegistration|Subscribe|StartTrial)['"]`,
    String.raw`\bgtag\s*\(\s*['"]event['"]\s*,\s*['"](purchase|generate_lead|sign_up|conversion)['"]`,
    String.raw`\bttq\.track\s*\(\s*['"](CompletePayment|Purchase|PlaceAnOrder|SubmitForm|Lead|CompleteRegistration|Subscribe)['"]`,
    String.raw`\bpintrk\s*\(\s*['"]track['"]\s*,\s*['"](checkout|lead|signup)['"]`,
  ].join("|"),
);

/** A way back to the choice: "Your privacy choices", "Do not sell or share", cookie settings. */
export const CHOICES_TEXT = /your privacy choices|privacy choices|do not sell|cookie (settings|preferences|choices)|ad (settings|choices)|manage (cookies|consent)/i;

/**
 * The kit's own real control: `<PrivacyChoicesLink>` renders a `<button>`
 * carrying this class, so a live page using it is known, not just guessed
 * from text. A project's own hand-rolled control never carries it.
 */
const AD_CHOICES_BUTTON = /<button\b[^>]*\bclass(?:Name)?\s*=\s*["'][^"']*\bkads-link\b[^"']*["']/i;

/** The words that describe advertising tags. Whole words, so a page's `metadata` export is not "Meta". */
const ADS_WORDS = String.raw`advertis|\bad tags?\b|\bpixels?\b|conversions api|google ads|\bmeta\b|tiktok|pinterest`;
/** A privacy-page sentence about advertising tags. */
const ADS_SENTENCE = new RegExp(ADS_WORDS, "i");
/** A denial cue ("no", "never", "without") within 40 characters of an ads word, either order: "we do not use advertising cookies". */
const DENIAL_NEAR_ADS = new RegExp(
  String.raw`\b(no|not|never|don'?t|doesn'?t|without)\b[^.!?]{0,40}(?:${ADS_WORDS})|(?:${ADS_WORDS})[^.!?]{0,40}\b(no|not|never|don'?t|doesn'?t|without)\b`,
  "i",
);

/**
 * Whether a privacy page's text really explains the ad tags, only denies
 * running them, or never mentions them at all. Sentence by sentence, so one
 * real sentence ("Meta and Google learn which ads led to a sale") counts even
 * next to an unrelated denial elsewhere on the page.
 * @param {string} text
 * @returns {"real" | "denial" | "none"}
 */
export function adsMentionKind(text) {
  const sentences = text.split(/(?<=[.!?])\s+/);
  let sawAdsWord = false;
  for (const sentence of sentences) {
    if (!ADS_SENTENCE.test(sentence)) continue;
    sawAdsWord = true;
    if (!DENIAL_NEAR_ADS.test(sentence)) return "real";
  }
  return sawAdsWord ? "denial" : "none";
}

/** The kit's beacon rendered behind a consent answer: `consent.analytics && <AnalyticsBeacon />`, `if (!hasConsent) return null`. */
const BEACON_GATE = /\b[\w.?]*consent[\w.?]*\s*(&&|\?\s*[<(])|if\s*\(\s*!?\s*[\w.?]*consent|\bhas\w*consent\b|\banalyticsAllowed\b|\buse\w*consent\s*\(|consent\w*\s*[!=]==?/i;

/** "This waits for someone to click Accept": a consent check that stops the count. */
export const CONSENT_WAIT = /if\s*\(\s*!\s*[\w.?]*consent\b|consent\??\.analytics\s*(===|==)\s*false|!\s*hasConsent\b|!\s*[\w.]*analyticsAllowed\b|consent\s*!==\s*['"]granted['"]/i;

/** Where an app that rolls its own keeps the source of a sale or sign-up. */
const SOURCE_COLUMN = /first_?touch|last_?touch|utm_?source|landing_?source|attribution/i;

/** An email address field: a zod shape, a form field, or an input. */
const EMAIL_FIELD = /\bemail\s*:\s*z\.string\(\)[^;]*?\.email\(|<input\b[^>]*\btype\s*=\s*["']?email\b|<input\b[^>]*\b(name|id)\s*=\s*["']?email\b/i;
/** The file submits a form: a server action, a mutation, or reads FormData. */
const FORM_SUBMIT = /["']use server["']|\.mutation\s*\(|\bnew\s+FormData\s*\(/;
/** A honeypot: a blank extra field bots fill in and people never see, checked before anything else happens. Three earlier sites each named it this. */
const HONEYPOT = /\bhoneypot\b/i;

/** Product identifiers Google's free listings match on. */
const PRODUCT_IDS = ["gtin", "gtin8", "gtin12", "gtin13", "gtin14", "mpn", "sku"];
/** Types that mark a Product node (or a nearby one on the same page) as software, not a shippable good. */
const SOFTWARE_TYPES = new Set(["SoftwareApplication", "WebApplication", "MobileApplication"]);

/**
 * Whether a Product (or its offer) looks like a software plan rather than a
 * shippable good: a SoftwareApplication type nearby, an `applicationCategory`,
 * or a subscription-shaped offer (a recurring `priceSpecification`).
 * @param {Record<string, unknown>} node
 * @param {Record<string, unknown> | undefined} offer
 * @param {Record<string, unknown>[]} pageNodes  every typed node on the same page
 */
function looksLikeSoftware(node, offer, pageNodes) {
  if (typeof node["applicationCategory"] === "string" && node["applicationCategory"].trim() !== "") return true;
  if (pageNodes.some((other) => typesOf(other).some((type) => SOFTWARE_TYPES.has(type)))) return true;
  if (!offer) return false;
  if (offer["billingDuration"] !== undefined || offer["billingIncrement"] !== undefined) return true;
  const specs = Array.isArray(offer["priceSpecification"]) ? offer["priceSpecification"] : offer["priceSpecification"] ? [offer["priceSpecification"]] : [];
  return specs.some((spec) => spec && typeof spec === "object" && ("billingDuration" in spec || "billingIncrement" in spec));
}

/**
 * A page's address as shown in a result: its path, or the whole address
 * when it is on another host.
 * @param {string} url
 * @param {string} base
 */
function shown(url, base) {
  try {
    const parsed = new URL(url);
    return parsed.origin === new URL(base).origin ? `${parsed.pathname}${parsed.search}` : url;
  } catch {
    return url;
  }
}

/**
 * The words a visitor reads on a page.
 * @param {string} html
 */
function visibleText(html) {
  return visibleMarkup(html).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

/**
 * Every typed JSON-LD node on a page.
 * @param {string} html
 */
function nodesOf(html) {
  return jsonLdBlocks(html).flatMap((block) => (block.value === undefined ? [] : typedNodes(block.value)));
}

/**
 * Up to `count` file names, then "and N more".
 * @param {string[]} files
 * @param {number} [count]
 */
function listed(files, count = 3) {
  return files.length > count ? `${files.slice(0, count).join(", ")} and ${files.length - count} more` : files.join(", ");
}

// ---------------------------------------------------------------------------
// The project folder
// ---------------------------------------------------------------------------

/**
 * Phase 10's checks of the project folder. Returns which ad tags it found,
 * so the live checks know whether a way back to the choice is needed.
 * @param {string} root
 * @param {{ liveSiteChecked?: boolean }} [options]
 * @returns {{ results: Result[], adTags: AdTagKind }}
 */
export function runMarketProjectChecks(root, options = {}) {
  if (!existsSync(join(root, "package.json"))) return { results: [], adTags: null };
  const project = loadProject(root);
  /** @type {Result[]} */
  const results = [];
  /** @param {Result} result */
  const add = (result) => results.push(result);
  const kitAnalytics = "@adminigloo/analytics" in project.deps;

  // ---- 10.2 Every visitor is counted -----------------------------------------
  const counted = "Every visitor is counted, banner or not";
  if (kitAnalytics) {
    const mounts = codeMatching(project, /<AnalyticsBeacon\b/);
    const gated = mounts.filter((rel) => BEACON_GATE.test(codeOf(project, rel)));
    add(
      mounts.length === 0
        ? { step: "10.2", title: counted, status: "FAIL", detail: "No file renders <AnalyticsBeacon>.", next: "Mount the beacon on public pages (2.5). It needs no banner click (10.2)." }
        : gated.length > 0
          ? {
              step: "10.2",
              title: counted,
              status: "FAIL",
              detail: `${listed(gated)} render${gated.length === 1 ? "s" : ""} the beacon beside a consent check, so a visitor who never clicks the banner is not counted.`,
              next: "Render <AnalyticsBeacon> with no consent condition: it sets no cookie and drops Global Privacy Control and Do Not Track visits by itself (10.2).",
            }
          : { step: "10.2", title: counted, status: "PASS", detail: `The cookieless beacon (${listed(mounts)}) counts visits without waiting for a click.` },
    );
  } else {
    const trackers = project.files.filter((rel) => /(analytics|beacon|tracking|tracker)/i.test(rel) && /\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(rel) && !isTestFile(rel));
    const waiting = trackers.filter((rel) => CONSENT_WAIT.test(codeOf(project, rel)));
    // One store's fix (2026-12-22): consent decides HOW a visit is counted, and
    // a refusal is still an anonymous page view. That is not a wait; a person
    // confirms what happens to a visitor who never answers.
    const anonymous = trackers.filter((rel) => /\banonymous(ly)?\b/i.test(codeOf(project, rel)));
    add(
      waiting.length > 0 && anonymous.length > 0
        ? {
            step: "10.2",
            title: counted,
            status: "MANUAL",
            detail: `Consent decides how a visit is counted (${listed(waiting)}), and there is an anonymous count (${listed(anonymous)}). Confirm that a visitor who never answers the banner is still counted: open a private window, click nothing, and look for the visit, and check which regions it drops until they answer.`,
          }
        : waiting.length > 0
        ? {
            step: "10.2",
            title: counted,
            status: "FAIL",
            detail: `The project's own tracker stops when there is no analytics consent (${listed(waiting)}). Visitors who never click the banner are not counted, and their sales have no source (one store, December 2026: 7 of 21 paid orders).`,
            next: "Count every visit as an anonymous page view, with no cookie and no ID, and keep consent for anything that identifies a person; or move to @adminigloo/analytics, which needs no banner (10.2).",
          }
        : trackers.length > 0
          ? {
              step: "10.2",
              title: counted,
              status: "MANUAL",
              detail: `No consent wait found in the project's own tracker (${listed(trackers)}). Confirm that a visit which ignores the cookie banner is counted.`,
            }
          : { step: "10.2", title: counted, status: "FAIL", detail: "No analytics in the project.", next: "Install the bundle (2.1): @adminigloo/analytics counts every visit without cookies (10.2)." },
    );
  }

  // ---- 10.3 Every sale, sign-up and lead is a conversion -----------------------
  const converted = "Every sale, sign-up and lead is recorded as a conversion";
  if (kitAnalytics) {
    const calls = codeMatching(project, /\brecordConversion(In)?\s*\(/);
    add(
      calls.length > 0
        ? {
            step: "10.3",
            title: converted,
            status: "PASS",
            detail: `Recorded in ${listed(calls, 4)}. The readiness panel (10.13) compares them with the app's own counts of sales and sign-ups.`,
          }
        : {
            step: "10.3",
            title: converted,
            status: "FAIL",
            detail: "No server code calls recordConversion, so no sale, sign-up or lead can be traced to where it came from.",
            next: "Call analytics.recordConversion where each lead, sign-up and sale is saved, with the request's IP, user agent and headers, and a `once` key for one-time things (10.3).",
          },
    );
  } else {
    const kept = codeMatching(project, SOURCE_COLUMN).filter((rel) => /(schema|db|model|server|drizzle|prisma)/i.test(rel));
    add({
      step: "10.3",
      title: converted,
      status: "MANUAL",
      detail:
        kept.length > 0
          ? `Sales or sign-ups keep a source (${listed(kept)}). Count how many have one: one store's 21 paid orders had 7 without.`
          : "No source column found on sales or sign-ups. Confirm each one keeps the source of the visit it came from.",
    });
  }

  // ---- 10.4 Ad tags ----------------------------------------------------------------
  const wired = "Ad tags are wired, and wait for their IDs";
  const kitTags = codeMatching(project, /<AdTags\b/);
  const vendorTags = codeMatching(project, VENDOR_TAG);
  /** @type {AdTagKind} */
  let adTags = null;
  if (kitTags.length > 0) {
    adTags = "kit";
    const publicOnes = kitTags.filter((rel) => !(project.appDir && rel.startsWith(`${project.appDir}/`) && isPrivateRoute(project, rel)));
    add(
      publicOnes.length > 0
        ? {
            step: "10.4",
            title: wired,
            status: "PASS",
            detail: `<AdTags> in ${listed(publicOnes)}. It loads nothing until an ID is set (${AD_TAG_ENV.join(", ")}).`,
          }
        : {
            step: "10.4",
            title: wired,
            status: "FAIL",
            detail: `<AdTags> is only on private pages (${listed(kitTags)}).`,
            next: "Render <AdTags> in the public layout, never on admin or account pages (10.4).",
          },
    );
  } else if (vendorTags.length > 0) {
    adTags = "custom";
    add({ step: "10.4", title: wired, status: "PASS", detail: `The project's own ad tags (${listed(vendorTags)}). 10.6 checks that people can turn them off.` });
  } else {
    add({
      step: "10.4",
      title: wired,
      status: "FAIL",
      detail: "No Meta, Google, TikTok or Pinterest tag in the code, so an ad platform can't tell which ads led to a sale (two consumer apps, December 2026).",
      next: "Render <AdTags> from @adminigloo/analytics/ads in the public layout. It loads nothing until the owner sets an ID, and honors Reject and Global Privacy Control (10.4).",
    });
  }

  // ---- 10.5 The sale reaches the ad platforms, once ----------------------------------
  const sent = "A sale or sign-up reaches the ad platforms, once";
  if (adTags === null) {
    add({ step: "10.5", title: sent, status: "SKIP", detail: "No ad tags yet (10.4)." });
  } else {
    const senders = [...new Set([...codeMatching(project, KIT_AD_CONVERSION), ...codeMatching(project, VENDOR_AD_CONVERSION)])];
    const withoutId = senders.filter((rel) => !/\beventI[dD]\b|\bevent_id\b/.test(codeOf(project, rel)));
    add(
      senders.length === 0
        ? {
            step: "10.5",
            title: sent,
            status: "FAIL",
            detail: "Page views reach the ad platforms, but no purchase, lead or sign-up does, so they can't tell which ads led to a sale.",
            next: 'On the confirmation page, send it with trackAdConversion("purchase", { value, currency, eventId: <the order number> }) or <AdConversion>; skip free and test orders (10.5).',
          }
        : withoutId.length > 0
          ? {
              step: "10.5",
              title: sent,
              status: "FAIL",
              detail: `${listed(withoutId)} send${withoutId.length === 1 ? "s" : ""} a conversion without an event ID, so a refresh counts the same sale twice.`,
              next: "Pass eventId: the order number (or the sign-up's id) with every conversion (10.5).",
            }
          : { step: "10.5", title: sent, status: "PASS", detail: `Sent from ${listed(senders)}, each with an event ID.` },
    );
  }

  // ---- 10.6 A way back to the choice, and the privacy page ----------------------------
  const choiceTitle = "People can change their ad choice from every page";
  const privacyTitle = "The privacy page says what the ad tags do";
  if (adTags === null) {
    add({ step: "10.6", title: choiceTitle, status: "SKIP", detail: "No ad tags yet (10.4)." });
  } else if (!options.liveSiteChecked) {
    const choices = [...new Set([...codeMatching(project, /<PrivacyChoicesLink\b/), ...codeMatching(project, CHOICES_TEXT)])];
    add(
      choices.length > 0
        ? { step: "10.6", title: choiceTitle, status: "PASS", detail: `In ${listed(choices)}.` }
        : {
            step: "10.6",
            title: choiceTitle,
            status: "FAIL",
            detail: "No \"Your privacy choices\" link or cookie-settings control in the code.",
            next: "Render <PrivacyChoicesLink> from @adminigloo/analytics/ads in the footer, so Reject stays one click away (10.6).",
          },
    );
    const privacyFiles = project.files.filter(
      (rel) => !isTestFile(rel) && /\.(tsx|ts|jsx|js|mdx|md)$/i.test(rel) && /(^|\/)(privacy|privacy-policy|cookies|cookie-policy|legal)(\/|\.)/i.test(rel),
    );
    const mentions = privacyFiles.filter((rel) => adsMentionKind(project.read(rel) ?? "") === "real");
    const denyOnly = privacyFiles.filter((rel) => adsMentionKind(project.read(rel) ?? "") === "denial");
    add(
      privacyFiles.length === 0
        ? { step: "10.6", title: privacyTitle, status: "MANUAL", detail: "No privacy page file found; run with --url to read the live page." }
        : mentions.length > 0
          ? { step: "10.6", title: privacyTitle, status: "PASS", detail: `${listed(mentions)} mention${mentions.length === 1 ? "s" : ""} the ad tags.` }
          : denyOnly.length > 0
            ? {
                step: "10.6",
                title: privacyTitle,
                status: "FAIL",
                detail: `${listed(denyOnly)} ${denyOnly.length === 1 ? "denies" : "deny"} running ad tags, but the project's own code already loads one (10.4).`,
                next: "Say what the ad tags actually do instead of denying them: the paragraph from @adminigloo/analytics' ads README names which platforms, what they receive, and how to turn them off (10.6).",
              }
            : {
                step: "10.6",
                title: privacyTitle,
                status: "FAIL",
                detail: `${listed(privacyFiles)} never mention${privacyFiles.length === 1 ? "s" : ""} advertising tags.`,
                next: "Add the paragraph from @adminigloo/analytics' ads README: which platforms, what they receive, and how to turn them off (10.6).",
              },
    );
  }

  // ---- 10.9 (project) An email sign-up has a honeypot ---------------------------------
  // Three earlier sites each hand-rolled this; nothing in the
  // kit shares it yet (so this is a read of the pattern, not of a kit call).
  const honeypotTitle = "Email sign-up code has a honeypot";
  const emailForms = project.files.filter(
    (rel) => /\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(rel) && !isTestFile(rel) && EMAIL_FIELD.test(codeOf(project, rel)) && FORM_SUBMIT.test(codeOf(project, rel)),
  );
  // Unlike codeMatching, this reads the file's own text, comments included:
  // Two of them name the trap only in a comment above a
  // field called `website`, not in an identifier a comment-stripped read
  // would still see.
  const withHoneypot = emailForms.filter((rel) => HONEYPOT.test(project.read(rel) ?? ""));
  const withoutHoneypot = emailForms.filter((rel) => !withHoneypot.includes(rel));
  add(
    emailForms.length === 0
      ? { step: "10.9", title: honeypotTitle, status: "SKIP", detail: "No email sign-up code found in the project; the live check (10.9) looks for the field on the page." }
      : withoutHoneypot.length === 0
        ? { step: "10.9", title: honeypotTitle, status: "PASS", detail: `${listed(withHoneypot)} carries a honeypot-shaped field.` }
        : {
            step: "10.9",
            title: honeypotTitle,
            status: "MANUAL",
            detail: `${listed(withoutHoneypot)} collects an email with no honeypot-shaped field found (three earlier sites each added a blank extra field bots fill in, checked server side before anything else happens). Confirm this form has one, or add it.`,
          },
  );

  // ---- 10.13 The readiness panel -------------------------------------------------
  const panel = "The admin report shows the readiness checklist";
  if (kitAnalytics) {
    const shownIn = codeMatching(project, /<MarketReadiness\b|\bgetMarketReadiness\s*\(/);
    add(
      shownIn.length > 0
        ? { step: "10.13", title: panel, status: "PASS", detail: `In ${listed(shownIn)}.` }
        : {
            step: "10.13",
            title: panel,
            status: "FAIL",
            detail: "The SEO & AEO page has no readiness checklist, so speed, missing sources and an unconnected Search Console only show up when someone reads every chart.",
            next: "Render <MarketReadiness> from @adminigloo/analytics/dashboard at the top of the SEO & AEO page, fed by analytics.getMarketReadiness (10.13).",
          },
    );
  } else {
    add({
      step: "10.13",
      title: panel,
      status: "MANUAL",
      detail: "The project uses its own analytics: run this doctor (with --speed) before each ad, outreach push or marketing report, and keep the output.",
    });
  }

  return { results, adTags };
}

// ---------------------------------------------------------------------------
// The live site
// ---------------------------------------------------------------------------

/**
 * Phase 10's checks of the pages the doctor already read: no extra requests.
 * @param {{ pages: Page[], privacy: Page | null, finalUrl: string, adTags: AdTagKind | "unknown" }} input
 * @returns {Result[]}
 */
export function runMarketSiteChecks({ pages, privacy, finalUrl, adTags }) {
  /** @type {Result[]} */
  const results = [];
  /** @param {Result} result */
  const add = (result) => results.push(result);
  /** @param {string} url */
  const at = (url) => shown(url, finalUrl);
  const home = pages.find((page) => samePage(page.url, finalUrl)) ?? null;
  const others = pages.length - (home ? 1 : 0);

  // ---- 10.6 A way back to the choice, and the privacy page ----------------------------
  const served = pages.filter((page) => VENDOR_TAG.test(page.html));
  const tagsKnown = adTags === "kit" || adTags === "custom" || served.length > 0;
  const choiceTitle = "People can change their ad choice from every page";
  const privacyTitle = "The privacy page says what the ad tags do";
  if (!tagsKnown) {
    add({
      step: "10.6",
      title: choiceTitle,
      status: "SKIP",
      detail: adTags === "unknown" ? "No ad tags in the pages read. Run with --project to check the code (10.4)." : "No ad tags yet (10.4).",
    });
  } else {
    add(
      !home
        ? { step: "10.6", title: choiceTitle, status: "MANUAL", detail: "The home page was not read; check its footer by hand." }
        : AD_CHOICES_BUTTON.test(home.html)
          ? { step: "10.6", title: choiceTitle, status: "PASS", detail: "The home page renders the kit's own privacy-choices control (PrivacyChoicesLink)." }
          : CHOICES_TEXT.test(visibleText(home.html))
            ? {
                step: "10.6",
                title: choiceTitle,
                status: "PASS",
                detail: "The home page mentions privacy choices or cookie settings (text match only — confirm by hand that this is a real control, not just a mention).",
              }
            : {
                step: "10.6",
                title: choiceTitle,
                status: "FAIL",
                detail: "The home page has ad tags but no \"Your privacy choices\" link or cookie-settings control, so a visitor can't take back a choice.",
                next: "Render <PrivacyChoicesLink> from @adminigloo/analytics/ads in the footer (10.6).",
              },
    );
    add(
      !privacy
        ? { step: "10.6", title: privacyTitle, status: "MANUAL", detail: "No privacy page was read; check it by hand." }
        : adsMentionKind(visibleText(privacy.html)) === "real"
          ? { step: "10.6", title: privacyTitle, status: "PASS", detail: `${at(privacy.url)} mentions the ad tags.` }
          : adsMentionKind(visibleText(privacy.html)) === "denial"
            ? {
                step: "10.6",
                title: privacyTitle,
                status: "FAIL",
                detail: `${at(privacy.url)} denies running ad tags, but the site itself loads one (10.4).`,
                next: "Say what the ad tags actually do instead of denying them: the paragraph from @adminigloo/analytics' ads README names which platforms, what they receive, and how to turn them off (10.6).",
              }
            : {
                step: "10.6",
                title: privacyTitle,
                status: "FAIL",
                detail: `${at(privacy.url)} never mentions advertising tags.`,
                next: "Add the paragraph from @adminigloo/analytics' ads README: which platforms, what they receive, and how to turn them off (10.6).",
              },
    );
  }

  // ---- 10.9 Somewhere to leave an email ---------------------------------------------
  const emailTitle = "A visitor can leave an email address";
  const emailField = /<input\b[^>]*\btype\s*=\s*["']?email\b|<input\b[^>]*\b(name|id|autocomplete)\s*=\s*["']?[^"'>\s]*email/i;
  const withEmail = pages.filter((page) => emailField.test(visibleMarkup(page.html)));
  add(
    withEmail.length > 0
      ? { step: "10.9", title: emailTitle, status: "PASS", detail: `An email field on ${listed(withEmail.map((page) => at(page.url)))}.` }
      : {
          step: "10.9",
          title: emailTitle,
          status: "FAIL",
          detail: `No email field on the home page or the ${others} other page${others === 1 ? "" : "s"} read, so a visitor who isn't ready to buy leaves nothing behind (one store had 5 subscribers after 21 orders).`,
          next: "Add a sign-up with a reason to join (a guide, a checklist, first news of what's next) on the home page and landing pages, and a welcome email (10.9).",
        },
  );

  // ---- 10.10 Proof on the page --------------------------------------------------------
  const proofTitle = "The home page shows proof: reviews or customer quotes";
  if (!home) {
    add({ step: "10.10", title: proofTitle, status: "MANUAL", detail: "The home page was not read; check it by hand." });
  } else {
    const rated = nodesOf(home.html).some((node) => typesOf(node).some((type) => type === "Review" || type === "AggregateRating") || node["aggregateRating"] !== undefined || node["review"] !== undefined);
    const markup = visibleMarkup(home.html);
    const quoted = /<blockquote\b/i.test(markup) || /\b(class|id|data-section)\s*=\s*["'][^"']*\b(testimonials?|reviews?|quotes?)\b/i.test(markup);
    add(
      rated || quoted
        ? { step: "10.10", title: proofTitle, status: "PASS", detail: rated ? "Review or rating markup is on the home page." : "A customer quote or review section is on the home page." }
        : {
            step: "10.10",
            title: proofTitle,
            status: "FAIL",
            detail: "No reviews, ratings or customer quotes on the home page (looked for Review or AggregateRating markup, <blockquote>, and testimonial or review sections). Someone arriving from an ad decides in seconds.",
            next: "Put two or three real customer quotes, with permission, on the home page and the pages ads send people to; rating markup only for real reviews (4.5, 10.10).",
          },
    );
  }

  // ---- 10.11 Product pages ready for Google's free listings ---------------------------
  const productTitle = "Product pages carry price, availability and a product ID";
  /** @type {{ page: Page, node: Record<string, unknown> }[]} */
  const products = [];
  for (const page of pages) for (const node of nodesOf(page.html)) if (typesOf(node).includes("Product")) products.push({ page, node });
  if (products.length === 0) {
    add({
      step: "10.11",
      title: productTitle,
      status: "SKIP",
      detail: "No product pages among the pages read. A store: name one with --page /products/<slug> (10.11).",
    });
  } else {
    /** @type {string[]} */
    const problems = [];
    // A gtin-shaped field already used anywhere means the site sells (or also
    // sells) shippable goods: keep asking for a GTIN even on a plan that
    // looks like software, rather than guessing it is exempt too.
    const gtinInUse = products.some(({ node }) => PRODUCT_IDS.filter((key) => key !== "sku").some((key) => node[key]));
    let anySoftwareMissingId = false;
    let anyPhysicalMissingId = false;
    for (const { page, node } of products) {
      const offers = /** @type {Record<string, unknown>[]} */ ((Array.isArray(node["offers"]) ? node["offers"] : node["offers"] ? [node["offers"]] : []).filter((offer) => offer && typeof offer === "object"));
      const offer = offers.find((candidate) => candidate["price"] !== undefined || candidate["lowPrice"] !== undefined) ?? offers[0];
      /** @type {string[]} */
      const missing = [];
      if (!node["name"]) missing.push("name");
      if (!node["image"]) missing.push("image");
      if (!offer) missing.push("offers");
      else {
        if (offer["price"] === undefined && offer["lowPrice"] === undefined) missing.push("price");
        if (!offer["priceCurrency"]) missing.push("priceCurrency");
        if (!offer["availability"]) missing.push("availability");
      }
      if (!PRODUCT_IDS.some((key) => node[key] || offer?.[key])) {
        const software = !gtinInUse && looksLikeSoftware(node, offer, nodesOf(page.html));
        if (software) anySoftwareMissingId = true;
        else anyPhysicalMissingId = true;
        missing.push(software ? "a product ID (sku is enough: the plan's own id or slug)" : "a product ID (gtin, mpn or sku)");
      }
      if (missing.length > 0) problems.push(`${at(page.url)}: ${typeof node["name"] === "string" ? node["name"] : "a product"} has no ${missing.join(", ")}`);
    }
    const next = anySoftwareMissingId
      ? anyPhysicalMissingId
        ? "Shippable products need image, price, currency, availability and GTIN (the UPC on the box) in JSON-LD, then list them free in Google Merchant Center; a software plan only needs a sku, its own id or slug (10.11)."
        : "Give each plan a sku: its own id or slug, in JSON-LD (10.11)."
      : "Give each Product its image, price, currency, availability and GTIN (the UPC on the box) in JSON-LD, then list the store free in Google Merchant Center (10.11).";
    add(
      problems.length > 0
        ? { step: "10.11", title: productTitle, status: "FAIL", detail: `${problems.join("; ")}.`, next }
        : { step: "10.11", title: productTitle, status: "PASS", detail: `${products.length} product${products.length === 1 ? "" : "s"} read, each with a price, availability and a product ID.` },
    );
  }

  return results;
}

// ---------------------------------------------------------------------------
// Speed: only with --speed. PageSpeed Insights first (real visitors' numbers
// where Google has them), then a lab run in this computer's Chrome for any
// page it can't answer.
// ---------------------------------------------------------------------------

/**
 * A number of milliseconds as seconds, one decimal.
 * @param {number} ms
 */
function seconds(ms) {
  return `${(ms / 1000).toFixed(1)} s`;
}

const SPEED_FIX =
  "Find what holds the largest element back (PageSpeed Insights' diagnostics: render-blocking scripts, an unsized or lazy hero image, a slow server answer), fix it, and send no ads to this page until it is fast (10.1).";

/**
 * A lab number against Google's lines: over 4.0 s ("poor") fails, because a
 * throttled lab phone is slower than most real visitors.
 * @param {string} title
 * @param {number} lab
 * @param {string} where  how the run was made
 * @param {string} note  a sentence after the verdict: the score, why there are no real-visitor numbers
 * @returns {Result}
 */
function labResult(title, lab, where, note) {
  const band = lab <= LCP_GOOD_MS ? "good" : lab <= LCP_POOR_MS ? "needs improvement" : "poor";
  return lab <= LCP_POOR_MS
    ? { step: "10.1", title, status: "PASS", detail: `${where}: largest content in ${seconds(lab)} (${band}). ${note}` }
    : { step: "10.1", title, status: "FAIL", detail: `${where}: largest content in ${seconds(lab)}, and Google calls anything over 4.0 s poor. ${note}`, next: SPEED_FIX };
}

/**
 * How fast the pages are on a phone. Google's free PageSpeed Insights (no
 * key, no account) first: real Chrome users' LCP over 28 days where Google
 * has enough of them (fails over 2.5 s, Google's "good" line), otherwise its
 * lab run. Its keyless quota is shared by everyone and often spent for the
 * day (429), so any page it can't answer gets a lab run in this computer's
 * Chrome under the same conditions (`labRun`). Neither: MANUAL, never FAIL.
 * @param {string[]} urls  the home page first, then named and sampled pages
 * @param {{ fetchImpl?: FetchLike, timeoutMs?: number, base?: string, labRun?: import("./chrome-speed.mjs").LabRun | null }} [options]
 * @returns {Promise<{ results: Result[], requests: number, labRuns: number }>}
 */
export async function checkSpeed(urls, options = {}) {
  const fetchImpl = options.fetchImpl ?? /** @type {FetchLike} */ (globalThis.fetch);
  const timeoutMs = options.timeoutMs ?? 120_000;
  const base = options.base ?? urls[0] ?? "https://example.com/";
  const pages = urls.slice(0, MAX_SPEED_PAGES);
  /** @type {(Result | null)[]} */
  const slots = pages.map(() => null);
  /** @type {{ index: number, url: string, title: string, why: string }[]} */
  const unanswered = [];
  let requests = 0;
  for (const [index, url] of pages.entries()) {
    const title = `${shown(url, base)} loads fast enough on a phone`;
    const endpoint = `${PSI_ENDPOINT}?url=${encodeURIComponent(url)}&strategy=mobile&category=performance`;
    try {
      requests += 1;
      const response = await fetchImpl(endpoint, {
        method: "GET",
        redirect: "manual",
        headers: { "user-agent": USER_AGENT, accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.status !== 200) {
        throw new Error(`it answered ${response.status}${response.status === 429 ? ": its free daily quota, shared by everyone, is spent" : ""}`);
      }
      const data = /** @type {any} */ (await response.json());
      const fieldData = data?.loadingExperience;
      const field = fieldData && !fieldData.origin_fallback ? fieldData.metrics?.LARGEST_CONTENTFUL_PAINT_MS?.percentile : undefined;
      const lab = data?.lighthouseResult?.audits?.["largest-contentful-paint"]?.numericValue;
      const score = data?.lighthouseResult?.categories?.performance?.score;
      const scoreText = typeof score === "number" ? `, performance ${Math.round(score * 100)}/100` : "";
      if (typeof field === "number") {
        slots[index] =
          field <= LCP_GOOD_MS
            ? { step: "10.1", title, status: "PASS", detail: `Real Chrome users: largest content shows in ${seconds(field)} (75th percentile, 28 days).` }
            : {
                step: "10.1",
                title,
                status: "FAIL",
                detail: `Real Chrome users: largest content shows in ${seconds(field)} (75th percentile, 28 days); Google's line for good is 2.5 s${typeof lab === "number" ? `. Lab run: ${seconds(lab)}${scoreText}` : ""}.`,
                next: "Find what holds the largest element back (PageSpeed Insights' diagnostics: render-blocking scripts, an unsized or lazy hero image, a slow server answer), fix it, and send no ads to this page until it is under 2.5 s (10.1).",
              };
      } else if (typeof lab === "number") {
        slots[index] = labResult(
          title,
          lab,
          `PageSpeed Insights' lab run (mid-range phone, slow 4G${scoreText})`,
          "Not enough real-user data yet; the readiness panel (10.13) shows your own visitors' numbers.",
        );
      } else {
        unanswered.push({ index, url, title, why: "PageSpeed Insights gave no LCP for this page" });
      }
    } catch (error) {
      unanswered.push({ index, url, title, why: `PageSpeed Insights could not check it (${describeError(error)})` });
    }
  }
  let labRuns = 0;
  if (unanswered.length > 0) {
    const lab = options.labRun ? await options.labRun(unanswered.map((page) => page.url)) : null;
    if (options.labRun) labRuns = unanswered.length;
    for (const page of unanswered) {
      const measured = lab?.get(page.url);
      if (typeof measured?.lcp === "number") {
        slots[page.index] = labResult(
          page.title,
          measured.lcp,
          "Lab run in this computer's Chrome (Lighthouse's mid-range phone over slow 4G)",
          `${page.why}, so there are no real-visitor numbers here; the readiness panel (10.13) has your own.`,
        );
      } else {
        const local = options.labRun ? `, and the lab run in this computer's Chrome failed (${measured?.error ?? "no reading"})` : ", and no Chrome was found here for a lab run (set CHROME_PATH)";
        slots[page.index] = { step: "10.1", title: page.title, status: "MANUAL", detail: `${page.why}${local}. Open pagespeed.web.dev and check it by hand.` };
      }
    }
  }
  return { results: slots.filter((slot) => slot !== null), requests, labRuns };
}
