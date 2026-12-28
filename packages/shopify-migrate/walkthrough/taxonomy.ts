import type { TaxonomyNode } from "../src/target.js";

/**
 * A STAND-IN TAXONOMY for the walkthrough: the categories an outdoor shop
 * needs, plus a few neighbours, so a lookup has real choices to make.
 *
 * The names and breadcrumbs follow the shape of Shopify's published Standard
 * Product Taxonomy, but the ids are placeholders (`demo:…`), not Shopify's.
 * Before any real import the subset is copied from the published taxonomy
 * (with its licence checked), and these ids are replaced.
 */

const node = (id: string, trail: string): TaxonomyNode => ({ id: `demo:${id}`, breadcrumb: trail, name: trail.split(" > ").pop()! });

const OUTDOOR = "Sporting Goods > Outdoor Recreation";
const CAMP = `${OUTDOOR} > Camping & Hiking`;
const CLIMB = `${OUTDOOR} > Climbing`;
const WEAR = "Apparel & Accessories > Clothing";

export const DEMO_TAXONOMY: readonly TaxonomyNode[] = [
  node("tents", `${CAMP} > Tents`),
  node("tent-accessories", `${CAMP} > Tent Accessories`),
  node("sleeping-bags", `${CAMP} > Sleeping Bags`),
  node("sleeping-pads", `${CAMP} > Sleeping Pads`),
  node("camp-furniture", `${CAMP} > Camp Furniture`),
  node("camping-stoves", `${CAMP} > Camp Kitchen > Camping Stoves`),
  node("cookware", `${CAMP} > Camp Kitchen > Cookware`),
  node("camp-dinnerware", `${CAMP} > Camp Kitchen > Dinnerware`),
  node("headlamps", `${CAMP} > Camping Lights & Lanterns > Headlamps`),
  node("lanterns", `${CAMP} > Camping Lights & Lanterns > Lanterns`),
  node("water-filters", `${CAMP} > Hydration > Water Filters`),
  node("hydration-packs", `${CAMP} > Hydration > Hydration Packs`),
  node("water-bottles", `${CAMP} > Hydration > Water Bottles`),
  node("backpacks", `${CAMP} > Backpacks`),
  node("daypacks", `${CAMP} > Daypacks`),
  node("trekking-poles", `${CAMP} > Trekking Poles`),
  node("climbing-harnesses", `${CLIMB} > Climbing Harnesses`),
  node("climbing-ropes", `${CLIMB} > Climbing Ropes`),
  node("carabiners", `${CLIMB} > Carabiners`),
  node("climbing-helmets", `${CLIMB} > Climbing Helmets`),
  node("rain-jackets", `${WEAR} > Outerwear > Rain Jackets`),
  node("fleece", `${WEAR} > Outerwear > Fleece`),
  node("vests", `${WEAR} > Outerwear > Vests`),
  node("base-layers", `${WEAR} > Activewear > Base Layers`),
  node("hiking-pants", `${WEAR} > Pants > Hiking Pants`),
  node("socks", `${WEAR} > Underwear & Socks > Socks`),
  node("hats", "Apparel & Accessories > Clothing Accessories > Hats"),
];
