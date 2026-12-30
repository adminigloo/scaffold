---
"@adminigloo/create-app": patch
---

**`eject site-assistant` writes the copy's license.** `src/vendor/adminigloo/site-assistant/LICENSE.md` is the Igloo source copy license, marked DRAFT (a lawyer should review it before the first paid copy): plain English, one page, with the licensee, licensor, version and date filled in. The licensee may use and change the copy for its own business only; no resale, sharing or sublicensing; the licensor keeps ownership of the Igloo; updates after the eject are billed by the hour; no warranty; liability capped at the fees paid; it ends on a breach. `VENDORED.md`'s License section points at it, where it said the license wasn't chosen yet.

The kit names no licensor. The project sets the parties in `package.json` (`"adminigloo": { "licensor": "...", "licensee": "..." }`, kept through the eject) or with the new `--licensor` and `--licensee` flags, which win. Without them the licensee is the project's name in words and the licensor is "the licensor named in your agreement", and the next steps say where each name came from. A name that isn't one line of words (empty, more than 120 characters, a line break) is refused and nothing is changed. `--dir`, `--licensee` or `--licensor` with no value after it is now refused instead of ignored. The next steps' count of copied files counts only the source.
