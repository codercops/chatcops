# @chatcops/ingest

## 0.4.0

### Minor Changes

- 5766dcd: Keep a search index in one JSON file instead of a database. `chatcops ingest --crawl <url> --out chatcops-index.json` writes it with no config file or API key, `chatcops search --file` reads it, and `indexFileRetriever({ read })` searches it in memory on Node, Vercel or Workers. With `refreshMs` it picks up a new file without a restart. In code, `buildIndexFile()` from `@chatcops/ingest` builds one.
- 3959c0f: Answer from your pages without an embedding model. `keywordRetriever({ store })` searches an index by words only, so a bot on Claude needs no second API key. Leave out the `embedder` and use `memoryVectors({ dimensions: 0 })` to build an index without embeddings with `ingest()` or `chatcops ingest`, and `chatcops search` can read it. It misses pages that say the same thing in other words or another language, so `hybridRetriever` stays the better choice when you can embed. `vectorRetriever` and `hybridRetriever` refuse an index without embeddings.

### Patch Changes

- 48402e5: Fix three problems when indexing a site from its HTML. A crawl no longer follows `nofollow` links or paths under `/cdn-cgi/`: on sites with Cloudflare's AI Labyrinth turned on, that filled the index with made-up pages. Headings from docs sites no longer include the text of their anchor link, such as "Section titled Pricing". Code samples keep their line breaks on Starlight and Docusaurus sites. If you indexed a site with an earlier version, run `chatcops ingest` once with `--force --prune`: that reads every page again and removes the made-up ones.
- c4fa623: Fix `chatcops ingest` running out of memory on a page with an empty heading, such as `# <Logo />` in a Markdown file with Windows line endings. Pages with very long runs of tabs are also read much faster.
- Updated dependencies [5766dcd]
- Updated dependencies [3959c0f]
- Updated dependencies [262507c]
  - @chatcops/core@1.3.0

## 0.3.1

### Patch Changes

- 3298086: Keep angle brackets inside inline code spans when ingesting markdown, so text like `Bearer <YOUR_TOKEN>` and `Promise<User>` is no longer stripped.
- Updated dependencies [47dcc82]
- Updated dependencies [cd178c3]
  - @chatcops/core@1.2.1

## 0.3.0

### Minor Changes

- 8a9adef: Support crawl ingestion sources starting from a URL and following same-origin links breadth-first with maxDepth, maxPages, deduplication, robots.txt compliance, and cached HTML reuse during extraction. Add --crawl to the chatcops ingest command and crawl: URLs to --source.
- b2ae289: `contextualize: { provider }` has a model write a short context for each chunk before it is embedded (contextual retrieval): the context is embedded with the chunk, the stored text stays the chunk, and the context is kept in its metadata. The page goes in the system prompt so a provider that caches prompts reads it once, a dry run asks no model, and turning it on or off, or changing the model, embeds pages again. `IngestStats` gains `contextualized` and `modelTokens`.

### Patch Changes

- d8d6941: A heading that ends in `#` keeps it when the `#` is part of the title: `## Using C#` is "Using C#" in the heading path and the chunk's `section`, no longer "Using C". A closing run of `#` is dropped only when a space comes before it (`## Notes ##`), as in CommonMark.
- ac269f4: Ingest runs on Cloudflare Workers. Pages were converted to Markdown by turndown's browser build there, which needs a `document` a Worker doesn't have, so every page failed with "document is not defined". turndown now gets a page parsed by domino, the parser its Node build already uses, so the Markdown is the same everywhere.
- Updated dependencies [e0adbe7]
- Updated dependencies [1a0ce80]
- Updated dependencies [efe0064]
- Updated dependencies [fc090e0]
- Updated dependencies [dde7a78]
- Updated dependencies [9759af3]
- Updated dependencies [32c87af]
- Updated dependencies [105bf39]
- Updated dependencies [bc8ed4c]
  - @chatcops/core@1.2.0

## 0.2.0

### Patch Changes

- Updated dependencies [3c0f13c]
- Updated dependencies [3f6fd66]
  - @chatcops/core@1.0.0

## 0.2.0-rc.0

### Patch Changes

- Updated dependencies [3f6fd66]
  - @chatcops/core@1.0.0-rc.0

## 0.1.0

### Minor Changes

- a9c1c60: New package: the `chatcops` command. `chatcops ingest` builds or updates a knowledge index from `chatcops.config.ts` or `--source` (sitemaps, page URLs, folders), with `--dry-run`, `--max-pages`, `--concurrency`, `--prune`, `--force`, `--index` and `--json` (one JSON object per line). `chatcops search` shows what retrieval finds for a question. Both refuse an embedder other than the one the index was built with. Exit codes: 0 done, 1 finished with failed pages or discovery errors, 2 could not run.

  `ingest()` takes `maxPages`; a capped run never prunes.

- eb4107c: New package: `ingest()` builds a knowledge index from a site. It discovers pages from sitemaps (indexes and `.xml.gz` too), URL lists and folders of Markdown/MDX/HTML; fetches with conditional requests, a timeout and limited concurrency; extracts readable content as Markdown with Readability, after removing hidden elements, scripts and comments; chunks along headings without splitting code blocks or tables; embeds and writes to any `VectorStore`. A manifest in a `KeyValueStore` makes re-runs embed only what changed, `prune` never runs after a discovery error, and an index refuses an embedder other than the one that built it.
- 2e66f57: Respect robots.txt by default during ingestion, with per-origin policy caching, allow/disallow matching and crawl-delay scheduling. Add respectRobots to opt out for network sources; local files are unaffected.

  Report unavailable robots policies as per-origin errors and skip pruning during outages, instead of treating them as successful runs blocked by explicit rules.

### Patch Changes

- aa0576d: `chatcops test` runs eval files against your bot: YAML conversations (`evals/**/*.chat.yaml`, or `.chat.ts`/`.chat.mjs` modules) with assertions on each reply. It uses the config's new `server` section and runs through the real request path with fresh in-memory storage, tool mocks, page context, locale, `repeat` and `passRate`. Options: `--filter` (name or `tag:x`), `--repeat`, `--concurrency`, `--reporter pretty|json` (repeatable) and `--json`. Exit 0 when all passed, 1 when some failed, 2 when it couldn't run. This first version has the `contains` assertion (and `not-contains`); more are coming.

  `ingest` and `search` now say what's missing from the config when they run, so a config with only `server` works for `chatcops test`.

  `globToRegExp` in `@chatcops/ingest`: `**/` now also matches no folder, so `docs/**/*.md` matches `docs/intro.md`.

- Updated dependencies [897f8e3]
- Updated dependencies [bd6f3c8]
- Updated dependencies [304f1df]
- Updated dependencies [3ee5fdc]
- Updated dependencies [b0bd38d]
- Updated dependencies [4e86624]
- Updated dependencies [a714a12]
- Updated dependencies [8d6223d]
- Updated dependencies [f535508]
- Updated dependencies [e22060d]
- Updated dependencies [9d36629]
- Updated dependencies [d890cbe]
- Updated dependencies [100475b]
- Updated dependencies [7ecd228]
- Updated dependencies [b66fd9f]
- Updated dependencies [86085c0]
- Updated dependencies [a029c43]
  - @chatcops/core@0.6.0
