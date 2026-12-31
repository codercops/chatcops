---
"@chatcops/core": minor
"@chatcops/server": minor
"@chatcops/cli": patch
---

Move to zod 4.6, which fixes a memory exhaustion bug in zod 3 that `npm audit` reports. Chat requests are checked by the same rules. If you use `chatRequestSchema` from `@chatcops/server` or pass your own error to `describeInvalidRequest`, your project needs zod 4 too. Error messages from `chatcops test` for a bad fixture are worded differently.
