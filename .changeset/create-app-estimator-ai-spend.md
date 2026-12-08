---
"@adminigloo/create-app": patch
---

An `--estimator --ai` project typechecks again. The photo reading's spend in the generated `src/server/estimator-services.ts` now records `cachedWriteTokens` and `feesMicros`, which `ModelSpend` in `src/server/ai.ts` requires; the nightly generator matrix's estimator-field-service build failed on their absence.
