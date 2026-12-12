---
"@chatcops/ingest": patch
---

Keep angle brackets inside inline code spans when ingesting markdown, so text like `Bearer <YOUR_TOKEN>` and `Promise<User>` is no longer stripped.
