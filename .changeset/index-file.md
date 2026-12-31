---
"@chatcops/core": minor
"@chatcops/ingest": minor
"@chatcops/cli": minor
---

Keep a search index in one JSON file instead of a database. `chatcops ingest --crawl <url> --out chatcops-index.json` writes it with no config file or API key, `chatcops search --file` reads it, and `indexFileRetriever({ read })` searches it in memory on Node, Vercel or Workers. With `refreshMs` it picks up a new file without a restart. In code, `buildIndexFile()` from `@chatcops/ingest` builds one.
