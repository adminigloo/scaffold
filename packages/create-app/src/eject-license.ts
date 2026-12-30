/**
 * THE LICENSE AN EJECTED COPY SHIPS WITH (create-app 0.50.1): `LICENSE.md`,
 * beside the copied source in src/vendor/adminigloo/<package>/.
 *
 * The terms are the owner's "internal source copy": the licensee paid for a
 * source copy for its own business only; it may change the copy for its own
 * use; no resale, no sharing, no sublicensing; the licensor keeps ownership
 * of the Igloo; updates after the eject are billed by the hour; no warranty;
 * liability capped at the fees paid; the license ends on a breach. It is a
 * DRAFT, and says so at the top: a lawyer reviews it before the first paid
 * copy.
 *
 * NAME-NEUTRAL: the kit names no licensor. The project sets one
 * (package.json's `adminigloo.licensor`, or `eject --licensor`); without it the
 * license says "the licensor named in your agreement". The licensee is the
 * business the copy is for: `adminigloo.licensee` or `--licensee`, else the
 * project's name in words. Eject fills in both, the version and the date
 * (`licenseParties` in eject.ts reads them).
 */

/** What the license says when the project names no licensor. */
export const DEFAULT_LICENSOR = "the licensor named in your agreement";

/** The license's file name, inside the copy's folder. */
export const LICENSE_FILENAME = "LICENSE.md";

/** The license, as eject writes it into the copy's folder. Plain English, one page. */
export function renderSourceCopyLicense(input: {
  readonly packageName: string;
  readonly version: string;
  readonly date: string;
  /** The copy's folder, from the project's root, with forward slashes. */
  readonly into: string;
  readonly licensee: string;
  readonly licensor: string;
}): string {
  const { packageName, version, date, into, licensee, licensor } = input;
  return `# Igloo source copy license

**DRAFT: a lawyer should review this license before the first paid copy is made under it.**

- **Licensee:** ${licensee} ("you")
- **Licensor:** ${licensor}
- **The copy:** ${packageName} ${version}, the source in this folder (\`${into}/\`), and any changes you make to it
- **Date:** ${date}

You paid for a copy of this source code to use in your own business. This page says what you may and may not do with it.

## You may

- Use the copy to run your own business's websites and apps.
- Change it as you like, for your own use. A changed copy is still covered by this license.
- Let your employees, and contractors working for your business, use and change it for you, under these same terms.
- Keep the backups and copies you need to build, test and run it.

## You may not

- Sell, rent or lease the copy, or a changed version of it.
- Share it with, give it to, or publish it for anyone outside your business, including in a public code repository.
- License or sublicense it to anyone else.
- Use it for another business, or offer it to other businesses as a product or service.
- Remove this license from the copy.

## Who owns it

The licensor keeps ownership of the Igloo, the toolkit this copy came from, including this source and every version of it. This license lets you use the copy as set out here. It doesn't sell or transfer the code to you.

## Updates

The copy doesn't update itself, and later versions aren't included. The licensor can bring fixes and changes across for you, billed by the hour.

## No warranty

The copy is provided as is. The licensor doesn't promise that it is free of errors, that it fits any particular purpose, or that it will keep working with other software or services. Once you change it, the licensor isn't responsible for what your changes do.

## Limit of liability

The licensor's total liability for anything to do with the copy or this license is capped at the fees you paid for the copy. The licensor isn't liable for indirect or consequential losses, such as lost profits or lost data.

## When this license ends

This license ends automatically if you break any of its terms. When it ends, you must stop using the copy and delete every copy of it, changed or not. "Who owns it", "No warranty" and "Limit of liability" still apply after it ends.
`;
}
