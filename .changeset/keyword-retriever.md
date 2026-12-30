---
"@chatcops/core": minor
"@chatcops/ingest": minor
"@chatcops/cli": minor
---

Answer from your pages without an embedding model. `keywordRetriever({ store })` searches an index by words only, so a bot on Claude needs no second API key. Leave out the `embedder` and use `memoryVectors({ dimensions: 0 })` to build an index without embeddings with `ingest()` or `chatcops ingest`, and `chatcops search` can read it. It misses pages that say the same thing in other words or another language, so `hybridRetriever` stays the better choice when you can embed. `vectorRetriever` and `hybridRetriever` refuse an index without embeddings.
