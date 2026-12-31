# @chatcops/cli

## 0.5.1

### Patch Changes

- e83cfc9: The README says to run `npx @chatcops/cli`, which works without installing anything first. `npx chatcops` only works in a project that has `@chatcops/cli` installed.
- Updated dependencies [34870c4]
- Updated dependencies [543ced1]
  - @chatcops/core@1.4.0
  - @chatcops/server@1.3.1

## 0.5.0

### Minor Changes

- 5766dcd: Keep a search index in one JSON file instead of a database. `chatcops ingest --crawl <url> --out chatcops-index.json` writes it with no config file or API key, `chatcops search --file` reads it, and `indexFileRetriever({ read })` searches it in memory on Node, Vercel or Workers. With `refreshMs` it picks up a new file without a restart. In code, `buildIndexFile()` from `@chatcops/ingest` builds one.
- 3959c0f: Answer from your pages without an embedding model. `keywordRetriever({ store })` searches an index by words only, so a bot on Claude needs no second API key. Leave out the `embedder` and use `memoryVectors({ dimensions: 0 })` to build an index without embeddings with `ingest()` or `chatcops ingest`, and `chatcops search` can read it. It misses pages that say the same thing in other words or another language, so `hybridRetriever` stays the better choice when you can embed. `vectorRetriever` and `hybridRetriever` refuse an index without embeddings.

### Patch Changes

- 262507c: Move to zod 4.6, which fixes a memory exhaustion bug in zod 3 that `npm audit` reports. Chat requests are checked by the same rules. If you use `chatRequestSchema` from `@chatcops/server` or pass your own error to `describeInvalidRequest`, your project needs zod 4 too. Error messages from `chatcops test` for a bad fixture are worded differently.
- Updated dependencies [5766dcd]
- Updated dependencies [48402e5]
- Updated dependencies [c4fa623]
- Updated dependencies [3959c0f]
- Updated dependencies [61d0e22]
- Updated dependencies [262507c]
  - @chatcops/core@1.3.0
  - @chatcops/ingest@0.4.0
  - @chatcops/server@1.3.0

## 0.4.1

### Patch Changes

- cd178c3: OpenAI bots work again: the default model is now `gpt-5.6-luna`, since OpenAI shut down `gpt-5-mini` on December 11, 2026. Bots with tools also work on GPT-5.4 and later. OpenAI's chat completions API refuses tools while those models reason, so requests with tools turn reasoning off. The default OpenAI judge in `chatcops test` is now `gpt-5.6-luna` too.
- Updated dependencies [47dcc82]
- Updated dependencies [3298086]
- Updated dependencies [cd178c3]
  - @chatcops/core@1.2.1
  - @chatcops/ingest@0.3.1
  - @chatcops/server@1.2.1

## 0.4.0

### Minor Changes

- b2ae289: `chatcops ingest --contextualize` has the model in `ingest.contextualize.provider` write a short context for each chunk before it is embedded, and stops with a message when the config has none. Without the flag a run never asks a model. The summary and `--json` report the chunks that got a context and the model tokens used.
- 715f6a5: Add a GitHub Actions reporter with failure annotations and a Markdown job summary.
- 7259529: Add a JUnit XML reporter and output-file support to chatcops test.
- 8a9adef: Support crawl ingestion sources starting from a URL and following same-origin links breadth-first with maxDepth, maxPages, deduplication, robots.txt compliance, and cached HTML reuse during extraction. Add --crawl to the chatcops ingest command and crawl: URLs to --source.
- 1ac65a2: Run evals against a remote ChatCops server with `--url` and repeatable `--header` options.

### Patch Changes

- 395096f: Fix GitHub annotations for tests run from a subfolder.
- Updated dependencies [e0adbe7]
- Updated dependencies [1a0ce80]
- Updated dependencies [efe0064]
- Updated dependencies [fc090e0]
- Updated dependencies [dde7a78]
- Updated dependencies [8a9adef]
- Updated dependencies [b2ae289]
- Updated dependencies [d8d6941]
- Updated dependencies [ac269f4]
- Updated dependencies [9759af3]
- Updated dependencies [2223a16]
- Updated dependencies [32c87af]
- Updated dependencies [105bf39]
- Updated dependencies [6c9a084]
- Updated dependencies [bc8ed4c]
- Updated dependencies [bc8ed4c]
  - @chatcops/core@1.2.0
  - @chatcops/server@1.2.0
  - @chatcops/ingest@0.3.0

## 0.3.0

### Minor Changes

- d25044b: A test in an eval file can use `simulate` instead of `turns`: a second model (the judge) plays the visitor from a `persona` for up to `maxTurns` messages, stopping when it answers `DONE` or, with `stopWhen: lead-captured`, when the bot captures a lead. A test-level `expect` is checked once, on the last turn, with the whole conversation. The visitor's calls are recorded and replayed like the judge's, and count in the cost and `--max-cost`.

### Patch Changes

- Updated dependencies [b8a3f9e]
  - @chatcops/core@1.1.0
  - @chatcops/server@1.1.0

## 0.2.0

### Minor Changes

- 6190309: `chatcops test` has `icontains`, `regex` and `equals` text assertions.

### Patch Changes

- c0bb930: `chatcops search` now uses `ingest.index` from the config when `--index` isn't passed, the same index `chatcops ingest` builds.
- Updated dependencies [3c0f13c]
- Updated dependencies [0348e0e]
- Updated dependencies [3fada9b]
- Updated dependencies [3f6fd66]
- Updated dependencies [6e88477]
- Updated dependencies [e28116a]
  - @chatcops/core@1.0.0
  - @chatcops/server@1.0.0
  - @chatcops/ingest@0.2.0

## 0.2.0-rc.0

### Minor Changes

- 6190309: `chatcops test` has `icontains`, `regex` and `equals` text assertions.

### Patch Changes

- Updated dependencies [3fada9b]
- Updated dependencies [3f6fd66]
- Updated dependencies [6e88477]
- Updated dependencies [e28116a]
  - @chatcops/server@1.0.0-rc.0
  - @chatcops/core@1.0.0-rc.0
  - @chatcops/ingest@0.2.0-rc.0

## 0.1.0

### Minor Changes

- aa0576d: `chatcops test` runs eval files against your bot: YAML conversations (`evals/**/*.chat.yaml`, or `.chat.ts`/`.chat.mjs` modules) with assertions on each reply. It uses the config's new `server` section and runs through the real request path with fresh in-memory storage, tool mocks, page context, locale, `repeat` and `passRate`. Options: `--filter` (name or `tag:x`), `--repeat`, `--concurrency`, `--reporter pretty|json` (repeatable) and `--json`. Exit 0 when all passed, 1 when some failed, 2 when it couldn't run. This first version has the `contains` assertion (and `not-contains`); more are coming.

  `ingest` and `search` now say what's missing from the config when they run, so a config with only `server` works for `chatcops test`.

  `globToRegExp` in `@chatcops/ingest`: `**/` now also matches no folder, so `docs/**/*.md` matches `docs/intro.md`.

- a9c1c60: New package: the `chatcops` command. `chatcops ingest` builds or updates a knowledge index from `chatcops.config.ts` or `--source` (sitemaps, page URLs, folders), with `--dry-run`, `--max-pages`, `--concurrency`, `--prune`, `--force`, `--index` and `--json` (one JSON object per line). `chatcops search` shows what retrieval finds for a question. Both refuse an embedder other than the one the index was built with. Exit codes: 0 done, 1 finished with failed pages or discovery errors, 2 could not run.

  `ingest()` takes `maxPages`; a capped run never prunes.

- 55b6e36: `chatcops test --record` saves every HTTP call the tests make (model, embeddings, tools that call APIs) to `__cassettes__/<eval file>.jsonl`, and `--replay` answers them from there without the network. Replay is the default when `CI` is set; `--live` calls the APIs anyway. Calls are matched by a hash of their method, URL and body, so a changed prompt, model or tool list fails with where the request changed and a note to re-record, instead of passing on an old answer. Headers and key-like query parameters are never saved.
- 07de986: `judge` assertions in `chatcops test`: a model grades the reply against a rubric from 0 to 1 and passes at `threshold` (default 0.7). The default judge is the cheap model of a provider other than the bot's; `--judge-model provider:model` or `judge` in the config picks another. Without a key for it the run refuses to start, and every run prints the judge it used. Judge calls are recorded and replayed with the rest.

  `prices` in the config (US dollars per million tokens, by model id) gives each turn and judge call a cost, and the run prints what it spent. `--max-cost <usd>` stops starting turns once a run has spent that much; it needs prices for the models in use. Reporters get a run summary (mode, judge, cost) in `onEnd`.

- 30525e3: `javascript` assertion: point it at a module (relative to the eval file) and its default export is called with `(turn, conversation)`. Returns a boolean or `{ pass, reason?, score? }`, and may be async. A missing file, a module without a default function, or a throw inside it are failures with the file name in the reason. Modules are loaded once per run.
- f362c92: `chatcops test` has `cites` and `lead-captured` assertions, for the pages a reply cites and the leads a turn captures.
- c488287: Add a grouped, more detailed pretty report for `chatcops test`, including the `--verbose` option.
- 18a77bd: `chatcops test` has `calls-tool` and `no-tool-call` assertions, for checking that a turn calls a tool with expected arguments or makes no unexpected tool calls.
- c9ca76a: `chatcops test` has `tokens-under`, `latency-under` and `cost-under` assertions, to catch replies that get longer, slower or more expensive.

### Patch Changes

- af6345a: Eval recordings save response bodies over 4 kB gzipped in base64 (`encoding: 'gzip'`), so a streamed reply, which is one event per token, takes about a tenth of the space. Request bodies stay readable JSON, so a re-recording's diff still shows what changed.
- c5c81b0: `chatcops test` no longer stops the whole run when something throws while a reply is read, such as a knowledge source that can't reach its index (or a replay that has no recording for an embedding call). That test fails with `internal_error` and the message, and the other tests still run.
- Updated dependencies [5e34537]
- Updated dependencies [897f8e3]
- Updated dependencies [bd6f3c8]
- Updated dependencies [304f1df]
- Updated dependencies [3ee5fdc]
- Updated dependencies [aa0576d]
- Updated dependencies [b0bd38d]
- Updated dependencies [4e86624]
- Updated dependencies [a9c1c60]
- Updated dependencies [a714a12]
- Updated dependencies [cb360ad]
- Updated dependencies [8d6223d]
- Updated dependencies [31d67fb]
- Updated dependencies [eb4107c]
- Updated dependencies [f535508]
- Updated dependencies [e22060d]
- Updated dependencies [2e66f57]
- Updated dependencies [9d36629]
- Updated dependencies [d890cbe]
- Updated dependencies [100475b]
- Updated dependencies [7ecd228]
- Updated dependencies [b66fd9f]
- Updated dependencies [86085c0]
- Updated dependencies [a029c43]
  - @chatcops/server@0.7.0
  - @chatcops/core@0.6.0
  - @chatcops/ingest@0.1.0
