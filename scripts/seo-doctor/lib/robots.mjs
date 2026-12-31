// @ts-check
//
// robots.txt AS A CRAWLER READS IT (RFC 9309), enough to answer "may Google
// read the home page?": groups merged per agent, `*` as the fallback, the
// longest matching rule wins, Allow wins a tie, `*` and `$` honoured.

/**
 * @typedef {{ allow: boolean, path: string }} RobotsRule
 * @typedef {{ agents: string[], rules: RobotsRule[] }} RobotsGroup
 * @typedef {{ groups: RobotsGroup[], sitemaps: string[] }} ParsedRobots
 */

/**
 * @param {string} text
 * @returns {ParsedRobots}
 */
export function parseRobots(text) {
  /** @type {RobotsGroup[]} */
  const groups = [];
  /** @type {string[]} */
  const sitemaps = [];
  /** @type {RobotsGroup | null} */
  let current = null;
  let lastWasAgent = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (key === "sitemap") {
      if (value) sitemaps.push(value);
      continue;
    }
    if ((key === "allow" || key === "disallow") && current) {
      // An empty Disallow means "nothing is disallowed": no rule at all.
      if (value) current.rules.push({ allow: key === "allow", path: value });
    }
  }
  return { groups, sitemaps };
}

/**
 * @param {string} pattern
 * @returns {RegExp}
 */
function patternToRegExp(pattern) {
  const anchored = pattern.endsWith("$");
  const body = (anchored ? pattern.slice(0, -1) : pattern)
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${body}${anchored ? "$" : ""}`);
}

/**
 * Whether `agent` may fetch `path` under this robots.txt.
 * @param {ParsedRobots} robots
 * @param {string} agent a product token, e.g. "Googlebot"
 * @param {string} path
 */
export function isAllowed(robots, agent, path) {
  const token = agent.toLowerCase();
  let groups = robots.groups.filter((group) => group.agents.includes(token));
  if (groups.length === 0) groups = robots.groups.filter((group) => group.agents.includes("*"));
  if (groups.length === 0) return true;

  /** @type {RobotsRule | null} */
  let best = null;
  for (const rule of groups.flatMap((group) => group.rules)) {
    if (!patternToRegExp(rule.path).test(path)) continue;
    if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow && !best.allow)) {
      best = rule;
    }
  }
  return best ? best.allow : true;
}

/**
 * Whether the file names a crawler in its own `User-agent` line.
 * @param {ParsedRobots} robots
 * @param {string} agent
 */
export function namesAgent(robots, agent) {
  const token = agent.toLowerCase();
  return robots.groups.some((group) => group.agents.includes(token));
}
