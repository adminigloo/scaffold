---
"@adminigloo/create-app": minor
---

Pins `@adminigloo/seo` 0.7.0 (Meta/Pinterest domain-verification tokens, the `./catalog-feed` subpath), released beside it. A caret on the old line (`^0.6.1`) would leave a new project before it.

What a generated project does is otherwise unchanged by this changeset: no overlay or emitted file imports `verification.facebookDomain`, `verification.pinterest` or `./catalog-feed` yet. Both are available to a project's own `src/seo.ts` and feed route the moment it upgrades.
