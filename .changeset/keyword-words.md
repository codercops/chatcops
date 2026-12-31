---
"@chatcops/core": minor
---

`memoryVectors` finds the right page by words more often. It ignores English filler words, treats singular and plural as the same word, and counts words in the page title and section heading twice. This changes the order `hybridRetriever` returns with this store. The other stores search as before.
