/**
 * ONE PAGE OF THE SITE, as the assistant reads it: the same shape a site's
 * llms.txt list has (create-app's `SitePage`), owned here so the package
 * imports nothing from an app. A page's `body` is its own words; the assistant
 * can't know a fact the site doesn't publish.
 */
export interface SitePage {
  /** The page's own path ("/pricing"). */
  readonly path: string;
  /** Its name, as a link reads ("Pricing"). */
  readonly title: string;
  /** One sentence: what the page answers. */
  readonly summary: string;
  /** Its words (Markdown is fine). The summary when there are none. */
  readonly body?: string;
  /** When its content last changed, if you know. */
  readonly lastModified?: Date | null;
  /** The heading it is listed under ("Guides"). A profile may read some sections by summary only. */
  readonly section?: string;
}
