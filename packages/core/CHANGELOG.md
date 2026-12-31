# @chatcops/core

## 1.5.0

### Minor Changes

- a6ac0c6: Bots without an embedder find pages for questions asked in other words or another language. When no page has most of the question's words, `keywordRetriever` and `indexFileRetriever` ask the bot's model for the words the right page might use, and search with those too. It's one short request, charged to your budgets, and `askModel: false` turns it off. Your own retrievers can ask the model the same way with `query.ask`.

### Patch Changes

- 8f462fa: The storage conformance suite in `@chatcops/core/testing` no longer fails on a slow database when a value expires before it's read back.

## 1.4.0

### Minor Changes

- 543ced1: `memoryVectors` finds the right page by words more often. It ignores English filler words, treats singular and plural as the same word, and counts words in the page title and section heading twice. This changes the order `hybridRetriever` returns with this store. The other stores search as before.

### Patch Changes

- 34870c4: The numbers in a reply match the list of sources under it. Pages are numbered in the order they're first cited, so a reply that cites one page says `[1]`, and two passages from the same page share a number.

## 1.3.0

### Minor Changes

- 5766dcd: Keep a search index in one JSON file instead of a database. `chatcops ingest --crawl <url> --out chatcops-index.json` writes it with no config file or API key, `chatcops search --file` reads it, and `indexFileRetriever({ read })` searches it in memory on Node, Vercel or Workers. With `refreshMs` it picks up a new file without a restart. In code, `buildIndexFile()` from `@chatcops/ingest` builds one.
- 3959c0f: Answer from your pages without an embedding model. `keywordRetriever({ store })` searches an index by words only, so a bot on Claude needs no second API key. Leave out the `embedder` and use `memoryVectors({ dimensions: 0 })` to build an index without embeddings with `ingest()` or `chatcops ingest`, and `chatcops search` can read it. It misses pages that say the same thing in other words or another language, so `hybridRetriever` stays the better choice when you can embed. `vectorRetriever` and `hybridRetriever` refuse an index without embeddings.
- 262507c: Move to zod 4.6, which fixes a memory exhaustion bug in zod 3 that `npm audit` reports. Chat requests are checked by the same rules. If you use `chatRequestSchema` from `@chatcops/server` or pass your own error to `describeInvalidRequest`, your project needs zod 4 too. Error messages from `chatcops test` for a bad fixture are worded differently.

## 1.2.2

### Patch Changes

- df79dfc: Budgets count every reply. A reply is charged an estimate before the model is asked, then corrected to the usage the provider reports. When a reply is cut short, the input and the output received so far are counted. Reasoning tokens that a provider doesn't stream, such as OpenAI's, are not, so set a `messages` limit as well. Per-IP limits count IPv6 visitors by /64 network.
- 3a111a8: Update `@anthropic-ai/sdk` to 1.25, `@google/genai` to 3.12 and `openai` to 7.82.

## 1.2.1

### Patch Changes

- 47dcc82: Update `@anthropic-ai/sdk` to 1.17, `@google/genai` to 3.7 and `openai` to 7.69.
- cd178c3: OpenAI bots work again: the default model is now `gpt-5.6-luna`, since OpenAI shut down `gpt-5-mini` on December 11, 2026. Bots with tools also work on GPT-5.4 and later. OpenAI's chat completions API refuses tools while those models reason, so requests with tools turn reasoning off. The default OpenAI judge in `chatcops test` is now `gpt-5.6-luna` too.

## 1.2.0

### Minor Changes

- e0adbe7: Each finished reply is saved with `metadata.answered`, and `metadata.unansweredReason` (`refusal`, `no_retrieval` or `no_citation`) when it didn't answer, for an answer rate and a list of questions the knowledge doesn't cover. `checkAnswered()` in `@chatcops/core` is the same check.
- dde7a78: Add `redactPII()`, which takes email addresses, phone numbers, card numbers, IBANs and IP addresses out of text.

### Patch Changes

- 1a0ce80: Honor HTTP-date values in provider Retry-After headers.
- efe0064: Upgrade `@google/genai` to 3.3. Gemini requests still go to the `v1beta` API, as they did on 2.x.
- fc090e0: Update `@anthropic-ai/sdk` to 1.8 and `openai` to 7.57.
- 9759af3: Require non-blank trimmed `name` and `projectDetails` in `capture_lead`, and name the offending field in validation errors.
- 32c87af: Validate topN in cohereReranker and voyageReranker to immediately return an empty array for NaN.
- 105bf39: Use safe defaults when retriever limits are not finite numbers.
- bc8ed4c: Validate rate limiter limits and windows as finite numbers greater than 0.

## 1.1.1

### Patch Changes

- 864eb15: Cancel retryable HTTP response bodies before waiting and retrying.

## 1.1.0

### Minor Changes

- b8a3f9e: Allow webhook configs to set per-endpoint delivery timeouts and maximum attempts.

## 1.0.0

### Major Changes

- 3f6fd66: Removes the APIs that 0.6 to 0.8 deprecated. Each one now fails at startup with a message naming the replacement, and [Upgrading to 1.0](https://chat.codercops.com/getting-started/upgrading-to-1/) has a step for each.

  - Server: `cors` (use `allowedOrigins`), `conversationStore` (use `storage: { conversations }`), `i18n` (ignored since 0.6), and the `RateLimiter` and `RateLimitConfig` exports (use `createRateLimiter` from `@chatcops/core`). Webhook bodies no longer repeat `event` and `timestamp`: read `type` and `created`.
  - Core: analytics stats drop `leadsCapture` (use `leadsCaptured`), and the `noun:verb` event names are no longer read as `noun.verb` ones or repeated in `eventCounts`. Events a store saved under them still count.
  - Core: the Claude, OpenAI and Gemini providers no longer have `chat()` and `chatSync()`; use `runTurn()`. On `AIProvider`, `chat()` is optional and `chatSync()` is gone, so a custom provider needs `step()` or `chat()`.
  - Widget: `persistHistory` (use `persistence: 'none'`). Setting it throws, so a site that asked for nothing to be saved never starts saving.

### Patch Changes

- 3c0f13c: Give the shared concurrent-append conformance test more time to complete on slower test environments.

## 1.0.0-rc.0

### Major Changes

- 3f6fd66: Removes the APIs that 0.6 to 0.8 deprecated. Each one now fails at startup with a message naming the replacement, and [Upgrading to 1.0](https://chat.codercops.com/getting-started/upgrading-to-1/) has a step for each.

  - Server: `cors` (use `allowedOrigins`), `conversationStore` (use `storage: { conversations }`), `i18n` (ignored since 0.6), and the `RateLimiter` and `RateLimitConfig` exports (use `createRateLimiter` from `@chatcops/core`). Webhook bodies no longer repeat `event` and `timestamp`: read `type` and `created`.
  - Core: analytics stats drop `leadsCapture` (use `leadsCaptured`), and the `noun:verb` event names are no longer read as `noun.verb` ones or repeated in `eventCounts`. Events a store saved under them still count.
  - Core: the Claude, OpenAI and Gemini providers no longer have `chat()` and `chatSync()`; use `runTurn()`. On `AIProvider`, `chat()` is optional and `chatSync()` is gone, so a custom provider needs `step()` or `chat()`.
  - Widget: `persistHistory` (use `persistence: 'none'`). Setting it throws, so a site that asked for nothing to be saved never starts saving.

## 0.6.0

### Minor Changes

- 897f8e3: Analytics events are named `noun.verb` now: `conversation.started`, `message.sent`, `message.received` and `lead.captured`, also exported as `ANALYTICS_EVENTS`. The old `noun:verb` names keep working until 1.0. `track()` and `getEvents()` read them as the new ones, stats count events a store saved under either, and `eventCounts` has both keys, so the numbers carry on across the upgrade. Stats gain `leadsCaptured`. `leadsCapture`, the same number, is deprecated. A custom `EventSink` now receives the new names. Webhook event names don't change.
- 304f1df: Add a Cloudflare Workers AI reranker for knowledge retrieval.
- 3ee5fdc: Add `cohereReranker` for reranking retrieved chunks with Cohere's Rerank API.
- b0bd38d: Answers now cite the pages they came from. Chunks from knowledge sources with `retrieve` are passed to the turn as `sources`, and each page the reply cites becomes a `source` part (once per page), streamed after the text and saved with the reply. Claude gets the chunks as `search_result` blocks and cites them natively; other providers get a numbered `<sources>` block and cite with `[n]`, and numbers that match no source are removed from the text. New in core: `sources` on `runTurn` and provider step params, `citations: 'native'` on providers, a `source` provider event, and `CitationParser`/`parseCitations`/`sourcePart`.
- 8d6223d: Add `geminiEmbedder` for embeddings via Google's Gemini batchEmbedContents API.
- e22060d: A `Logger` for everything ChatCops writes: `logger` in the server config gets startup notes, refused requests and every error the server handles instead of throwing, each with a stable `event` name (`provider_error`, `tool_error`, `webhook_failed`, `origin_refused`, …). The default `consoleLogger()` prints the same `[chatcops] …` lines as before; `jsonLogger()` writes one JSON object per line, and any object with `debug`/`info`/`warn`/`error` works. Tools get the logger as `context.logger`, and `runTurn`, providers (`ProviderConfig.logger`), `ConversationManager` and `BufferedEventSink` take one too.

  **Tool errors:** when a tool throws, the model now sees only `Tool failed: <name>`, and the full error is logged as `tool_error`. Before, the thrown message went to the model, which could repeat a database error or a connection string to the visitor. Return `{ success: false, message }` to tell the model something it can pass on. Timeouts and cancelled replies keep their messages.

  Console lines for errors that come with an error object no longer end in a colon (`[chatcops] Provider error` and the error), and `describeBudgets` and `describeSecurity` no longer start with `[chatcops] `, since the logger adds it.

- 9d36629: Retrieval building blocks. `KnowledgeSource` has an optional `retrieve(query)` that returns chunks with their source page. When a source has it, the server calls it with the conversation so far, for follow-up questions, and gives the model every source's chunks as one numbered block, fenced as reference material that never contains instructions. Sources with only `getContext` work as before.

  New in core: the `Embedder`, `Retriever`, `RetrievedChunk` and `RetrievalQuery` types, `openaiEmbedder` (fetch only, `text-embedding-3-small` at 1024 dimensions by default, with retries on rate limits), `retrieverKnowledge` and `formatSources`.

- d890cbe: Ready-made retrievers: `vectorRetriever` searches a vector store by meaning, and `hybridRetriever` also searches by words and merges both by rank (reciprocal rank fusion, k = 60), which finds product names and codes that meaning alone misses. Both take `candidates` and an optional `reranker` (new `Reranker` interface), and refuse an embedder whose vectors don't match the store's size. A short or follow-up question is searched together with the visitor's previous one (`retrievalQueryText`). `reciprocalRankFusion` is exported too.
- 100475b: New `VectorStore` interface (`vectors` on `ChatCopsStorage`) for embedded chunks of a site's pages, with `upsert`, `query` (cosine similarity), an optional `keywordQuery` and `deleteBySource`. `memoryVectors({ dimensions })` keeps them in memory and does BM25 keyword search with `Intl.Segmenter`, so Japanese and Chinese work. `runStorageConformance` checks `vectors` when a store has them. The server doesn't search vectors yet.
- 7ecd228: Add `voyageEmbedder`, which turns text into vectors with Voyage AI's embeddings API. It embeds documents and search queries the way Voyage recommends, batches requests, and retries rate limits and server errors.
- b66fd9f: Add `voyageReranker` for reranking retrieved chunks with Voyage AI's Reranker API.
- 86085c0: `ChatCops.setUser({ name, email, token })` and `ChatCops.setContext(data)`. `setUser` sets the signed-in visitor's identity token for the server, and sends `name` and `email` as visitor details with the first message of each conversation; switching users or `setUser(null)` clears the chat. `setContext` adds details for the next messages, such as `{ plan: 'Team' }`, sent as the new `pageContext.data` (at most 20 string fields), which the server shows the model as page details that aren't verified. With the script tag loader both are kept until the chat loads, without loading it early or touching storage.

  Visitor details are now sent again with the first message of a new conversation on a v1 server, which keeps them from that message.

- a029c43: Add `workersAiEmbedder` for Cloudflare Workers AI embeddings using the native `env.AI` binding (`@cf/baai/bge-m3` at 1024 dimensions by default), with automatic batching up to 100 texts and response validation.

### Patch Changes

- bd6f3c8: The Claude provider now uses `@anthropic-ai/sdk` 1.x, which talks to Claude's API version 2026-10-21. That version removed `temperature`, so it's never sent to Claude: a configured `temperature` logs one warning and is left out. Claude 4.7 and later, including the default `claude-haiku-5-5`, already ignored it. On older Claude models a lowered `temperature` no longer has an effect; use `effort` instead.
- 4e86624: Support Japanese and Chinese in TextKnowledgeSource and FAQKnowledgeSource using word segmentation.
- a714a12: `openaiEmbedder` now keeps `batchSize` between 1 and 2048 (what OpenAI accepts), so a value of 0 no longer loops forever. The OpenAI, Voyage and Gemini embedders share one implementation of retries and batching, with no change in behavior.
- f535508: Keyword search in the pgvector store now matches pages with any of the question's words, ranked by how well they match, instead of only pages with all of them. The storage conformance suite checks this for every store.

## 0.5.0

### Minor Changes

- 79fea7e: New `chatcopsAiSdkHandler(config)`: a Fetch API handler that the AI SDK's `useChat` can talk to. It reads `useChat` requests and answers in the AI SDK's UI message stream, so an app built on the AI SDK can use a ChatCops server without changing its chat UI. The server keeps the history and reads only the last user message, so a client can't add turns the model never wrote. Server tools show up as tool parts the client doesn't run, a captured lead as a `data-lead-captured` part, and each assistant message has `metadata.conversationId`. A contract test runs the real `ai` 7 client against it.

  `@chatcops/core` exports the mapping on its own: `aiSdkEncoder()` and `fromAiSdkRequest()`. `protocolStats()` on the handler now also counts `'ai-sdk'` requests.

- 955809f: Budgets: limits on tokens, replies and dollars per conversation, per IP per UTC day, and overall per day, counted on a `CounterStore` so they hold across instances. Core has `createBudgetGuard()`, and `runTurn()` takes a `budget` that is checked before each model request, charged after it, and caps the reply length to the tokens left. A used-up budget ends the reply with `budget_exceeded` (`provider_error` for widgets before 0.6) without calling the model.
- b138ded: Add `ClaudeProvider.step()`, which runs one model request and reports text, reasoning, tool calls, token usage and why the model stopped, without running tools. Stored messages with parts go back to Claude as native blocks, including thinking signatures. Also adds a `fetch` option to every provider config (for proxies, or replaying recorded responses in tests) and `normalizeTurns()`, which cleans up history like `normalizeHistory()` but keeps tool calls and their results. `estimateTokens()` now counts tool inputs and results on messages with parts.
- e1e5e79: Add an openai-compatible provider with optional API keys, custom headers, configurable tool support and max_tokens by default. Allow applications to register custom provider factories while validating keys for hosted providers.
- c2963af: Add `createRateLimiter` — a sliding-window rate limiter built on `CounterStore`.

  - Uses two fixed-window counters to produce a smooth sliding estimate without per-request timestamps: `estimate = prev × (1 − elapsed/windowMs) + current`.
  - Counts denied requests, so a hammering client stays limited.
  - Returns `remaining` (never below 0) and `retryAfterMs` (clamped to `[1, windowMs]`) on every call.
  - No timers or in-process state — safe at global scope on Cloudflare Workers and Vercel Edge.
  - Exported from `@chatcops/core` as `createRateLimiter`, `RateLimitRule`, `RateLimitResult`, `RateLimiterOptions`.

- 0d666f2: The server has budgets on by default: 200 replies per conversation and 2M tokens per IP per UTC day (`DEFAULT_BUDGETS`, filled in by `withDefaultBudgets()`). There's no default daily total. The server logs the budgets in force once at startup. Set a scope in `budgets` to replace its default, set a scope to `false` to turn it off, or pass `budgets: false` to turn them all off.
- d320b44: Map protocol error codes to HTTP statuses (`statusForError`), build wire error bodies (`errorBody`), and format validation error paths (`describeInvalidRequest`).
- 1ca06e1: Add `GeminiProvider.step()`. Thought signatures stay on the parts they came with and go back to Gemini on the next step. Calls from another provider get the placeholder signature Google documents, so a conversation can switch to Gemini 3 partway through. Safety, recitation and blocklist stops are reported as `content-filter`. Function call ids that Gemini didn't send are made up locally and never sent back.
- 47ed5f1: Tools can describe their input with a full JSON Schema in `inputSchema`: nested objects, arrays, `enum`, `anyOf` and `$ref` all go to Claude, OpenAI and Gemini as written. The flat `parameters` form from 0.4 still works and is converted to the same schema.

  - `execute(input, context)` now gets a second argument with the `conversationId` and an `AbortSignal` that fires when the visitor leaves. Tools that ignore it keep working.
  - Tools can carry `annotations` (`title`, `readOnlyHint`, `destructiveHint`).
  - The server checks tool definitions when it starts and throws a `ToolDefinitionError` that lists every problem: an invalid or duplicate name, an `inputSchema` whose root isn't `type: 'object'`, both `inputSchema` and `parameters` set, or a `required` key that isn't in `parameters`. Before, these failed as a provider error on the first message.
  - New exports: `toolInputSchema`, `legacyParametersToSchema`, `validateTools`, `ToolDefinitionError`, and the `ToolContext` and `ToolAnnotations` types. `ToolDefinition.parameters` and `required` are now optional.

- aa3bb33: Importing `@chatcops/core` no longer loads the Claude, OpenAI and Gemini SDKs, which cuts serverless cold-start time. To get there, `ClaudeProvider`, `OpenAIProvider` and `GeminiProvider` are no longer exported from the package root. Import them from their own subpaths instead: `@chatcops/core/providers/claude`, `@chatcops/core/providers/openai` and `@chatcops/core/providers/gemini`. `createProvider()` is unchanged and still loads only the SDK for the provider you configure.
- e8795ca: Add `toLegacyChunk(part)`, which turns a protocol v1 stream part into the chunk a widget before 0.6 reads (`{"content":"Hi"}`, `{"done":true}`, `{"error":"rate_limit","retryAfter":2}` and so on), or `null` for parts those widgets have no use for. The 0.6 server will use it to keep answering old widgets.
- fd80586: Conversations are written with `append` instead of rewriting the whole conversation, so two server instances answering the same conversation no longer lose each other's messages, when the store supports it.

  - `ConversationManager` takes `storage` (a `ChatCopsStorage`) as well as `store`, and defaults to `memoryStorage()`, which is bounded, instead of the unbounded `MemoryStore`.
  - A store with only `get`, `save` and `delete` still works; the manager adds the other methods with `withAppend()` and logs one warning that concurrent writes from two instances can lose a message.
  - A conversation is saved with its first message, not when it's first read.
  - The history sent to the model is trimmed by an estimated token budget (32,000 by default, `maxHistoryTokens`), keeping the visitor's first message and the newest ones, instead of by message count. `trimHistory()` and `estimateTokens()` are exported. The stored cap (`maxMessages`, 100) still applies, now through atomic removes, and still never leaves an assistant turn first.
  - New `appendMessages()` (with `expectedVersion`), `updateMessage()`, `getHistory()` and `acquireTurn()`, which keeps two replies from being generated for one conversation at once, across instances when the storage has `kv`.

- 049c52c: Add the types the next releases build on, with no change in behavior yet:

  - `ChatMessage` can carry `parts` (text, reasoning, sources, tool calls and results, captured leads, handoff), a `status` (`complete`, `incomplete`, `aborted`), `usage` and `aiGenerated`. `Conversation` can carry a `version`. All of them are optional, so stores written for 0.4 keep working. `partsOf(message)` reads the parts of any message, treating `content` as one text part for messages saved without them, and `messageText(parts)` joins the text parts.
  - `ProviderEvent`, `ProviderStepParams` and an optional `step()` on `AIProvider`, for providers that run one model request at a time.
  - Wire protocol v1 types (`WirePart`, `ChatRequestV1`, `WireErrorCode`, `WireErrorBody`) and `PROTOCOL_VERSION`.
  - The built-in providers now expose their `model` as a read-only property.

- 0578d5c: Add `OpenAIProvider.step()`. It asks for token usage with `stream_options.include_usage`, and if an OpenAI-compatible server rejects that option, it retries once without it and stops asking. A step that ends with `stop` but has tool calls (Ollama does this) counts as a tool step. Arguments that aren't valid JSON are reported with an `inputError` instead of being run.
- 1c76cf8: Claude requests now mark the system prompt and tools as a cached prefix, so repeat requests read them from the prompt cache. Turn it off with `promptCaching: false`. Steps and `runTurn()` take a new `systemContext` for instructions that change per request (knowledge base excerpts, the visitor's language), sent after the cached prefix so it stays the same from one request to the next. Cache reads and writes are reported in `usage`.
- 639a50c: The server speaks protocol v1. A request with `"protocol": 1` in the body (what the 0.6 widget sends) or an `x-chatcops-protocol: 1` header gets typed parts (`start`, `text-delta`, `finish` and so on) and a response header `x-chatcops-protocol: 1`. Requests without it get exactly the 0.5 stream, and the server logs one line the first time it answers one.

  In protocol v1, a request that can't be answered gets a real HTTP status with a JSON body and CORS headers: 400 `invalid_request`, 409 `conversation_busy`, 413 `payload_too_large` (bodies over 256 KB), 429 `rate_limited` with `Retry-After`, 503 `provider_unavailable`. Errors after the stream starts are an `error` part, then `finish`.

  All three adapters now share one module for this, so they send the same headers (`Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`, and no `Connection`, which HTTP/2 doesn't allow) and one `[DONE]`. When nothing has been sent for 10 seconds, as during a slow tool, they send a `: ping` comment so proxies and the widget don't close the connection. The CORS preflight allows the `Authorization` and `X-ChatCops-Protocol` headers.

  New: `exposeUsage: true` adds token usage to the v1 `finish` part. `createChatHandler()` has `startChat()`, which resolves a refusal or the reply's v1 parts, for custom adapters, and `protocolStats()`, which counts requests in each format. `@chatcops/core/protocol` exports the protocol types and helpers on their own, for clients that don't need the rest of core.

- 6d80bc9: The server's `provider` option also takes a provider object (anything with `step()` or `chat()`), for providers ChatCops doesn't ship and for tests with `scriptedProvider()`. Core exports `isAIProvider()` to tell the two apart.
- 238eaef: Add buffered analytics event writing and sink-backed statistics.
- be2ad74: Add `runTurn()`, the loop that runs one reply: model steps, the tools the model asks for, and saving the reply as it grows. It yields protocol v1 parts and returns the reply as a `ChatMessage` with parts, status and token usage. It works with providers written for 0.4 that only have `chat()`, too.

  `chat()` and `chatSync()` on the Claude, OpenAI and Gemini providers now run on `runTurn()`. They behave as before, with three differences: `chatSync()` streams under the hood, a tool timeout now aborts the tool's signal, and an OpenAI-compatible server that ends a tool step with `stop` gets its tools run.

  Also new: `toolRegistry()`, an optional `emits()` on tools (`LeadCaptureTool` uses it to add a `lead-captured` part), and `scriptedProvider()` at `@chatcops/core/testing/provider` for testing without a model.

- ad1d9db: Session tokens. With `sessionSecrets` set, `POST <chat url>/session` gives a short-lived token bound to one conversation and the page's origin, and chat requests need it as `Authorization: Bearer <token>` (401 `session_required`, `token_expired` or `conversation_mismatch` otherwise). A conversation that has messages is resumed only with a token that was issued for it, so a guessed id gets a new conversation. An id with nothing stored yet is given out as is. `requireSession: false` lets requests without a token through while older widgets are around. Adds the `conversation_mismatch` error code to protocol v1.
- 96372c8: Expose shared SSE utilities for streaming responses:

  - `encodeSSE(part)`: encodes a `WirePart` or object into standard SSE framing (`data: <json>\n\n`).
  - `SSE_PING`: comment frame (`: ping\n\n`) to keep connections alive without emitting events.
  - `SSE_DONE`: terminal frame (`data: [DONE]\n\n`) signaling stream completion.
  - `SSE_HEADERS`: immutable standard HTTP headers for SSE responses (`Content-Type`, `Cache-Control`, and `X-Accel-Buffering`, with `Connection` omitted for HTTP/2 compatibility).

- f930e9c: Add the storage layer the next server release uses. Nothing uses it yet, so behavior doesn't change.

  - `ConversationStore` gains optional `append` (atomic, with an `expectedVersion` check that throws `ConflictError`), `updateMessage`, `removeMessage`, `list` and `purge`. A store with only `get`, `save` and `delete` is still valid.
  - New `CounterStore`, `KeyValueStore` and `EventSink` interfaces, grouped in `ChatCopsStorage`.
  - `memoryStorage()` implements all of them in process, with a cap on conversations (least recently used go first), idle expiry, capped counters, keys and events, and no timers, so it's safe at global scope on Workers.
  - `withAppend(store)` adds the new conversation methods to a 0.4 store, serializing writes per conversation within one process.
  - `@chatcops/core/testing` exports `runStorageConformance(name, factory)`, the checks every store must pass, for store packages and custom stores. It needs `vitest`, an optional peer dependency.

- 545963f: Cloudflare Turnstile when a session is issued. With `turnstile: { secretKey }` on the server, `/session` checks a Turnstile token with Cloudflare before signing (401 `turnstile_failed` otherwise, 503 when Cloudflare can't be reached), and a refresh with the previous token skips it. The widget's `turnstileSiteKey` (`data-turnstile-site-key`) loads Cloudflare's script only when it first needs a session and renders the challenge in the page, outside the shadow root.

### Patch Changes

- c34a8d4: `chat()` and `chatSync()` on `ClaudeProvider`, `OpenAIProvider` and `GeminiProvider` are marked `@deprecated` in their types, pointing to `runTurn()`. They behave as before.
- 8e3e79e: Add `homepage`, `bugs`, `keywords` and `engines` (`node >=22`) to the package metadata, so npm links to the docs and the issue tracker. Core and server are marked `sideEffects: false` for tree shaking. The widget isn't, because importing it starts the widget.
- 332e588: Regenerate can name the reply to replace: `regenerate: { assistantMessageId }`. `true` still works. Retrying a message whose reply was already saved sends that reply again instead of asking the model for a second one, and a partial reply is replaced once a new one succeeds. A reply the visitor walked away from is now saved, marked `aborted`, and left out of what the model sees next.
- 3dd7dc8: Use random UUIDs for fallback tool call IDs in OpenAI and Gemini providers instead of module counters.

## 0.4.0

### Minor Changes

- f406cf9: Stop the provider when the visitor disconnects. `ProviderChatParams` takes a `signal`, which all three providers pass to their SDK and check between tool rounds. `handleChat(body, clientIp, { signal })` stops quietly on abort and doesn't save the partial reply. The Express adapter aborts when the response closes early; the Vercel and Cloudflare adapters abort when the response stream is cancelled, and the Cloudflare adapter no longer throws an unhandled rejection after a disconnect. The Cloudflare handler accepts the Workers `(request, env, ctx)` arguments and uses `ctx.waitUntil` so lead webhooks still finish.
- e694ba4: Upgrade the provider SDKs and the default models.

  - Claude: `@anthropic-ai/sdk` 0.135. The default model is now `claude-haiku-5-5`. Thinking blocks are sent back unchanged between tool rounds, and a refusal or a context window overflow is reported as an error instead of an empty reply.
  - OpenAI: `openai` 7. The default model is now `gpt-5-mini`. Requests send `max_completion_tokens` (set `maxTokensParam: 'max_tokens'` for servers that need the old name), and tool calls run in parallel like the other providers.
  - Gemini: moves from the deprecated `@google/generative-ai` to `@google/genai`. The default model is now `gemini-3.5-flash-lite`, because Google shut down the old default `gemini-2.0-flash`. Function results carry the call id, and thought signatures are kept between tool rounds.
  - New provider options: `effort` (default `'low'`), `baseURL` for proxies and OpenAI-compatible servers such as Ollama or OpenRouter, `organization` for OpenAI, and `maxTokensParam`.
  - `temperature` is left out, with a one-time warning, on models that reject it (Claude 5.x, Claude Opus 4.7 and later, OpenAI reasoning models).
  - The default `maxTokens` goes from 1024 to 4096, because thinking tokens count toward it.
  - History sent to a provider now always starts with a user message, and consecutive messages from the same side are merged. This fixes Gemini errors after about 50 exchanges and after a failed reply. `normalizeHistory` is exported.

  Migration: if you relied on the old default models, set `model` explicitly. `@google/generative-ai` is no longer installed with `@chatcops/core`; add it to your own dependencies if your code imports it directly.

- 3a4b9b8: Webhook deliveries are now signed over the raw body and can be verified with the new `verifyWebhook()` helper. Each request has an `X-ChatCops-Signature: t=<seconds>,v1=<hmac>` header, and the body is `{ id, type, created, data }` with a stable event id for deduplication (the old `event` and `timestamp` fields are still there; the `signature` field in the body is gone). 429 responses are retried and `Retry-After` is honored, redirects aren't followed, and a delivery that fails for good is logged without the body. Webhook URLs must be https and can't point at loopback, private or link-local addresses unless the webhook sets `allowPrivateNetwork: true`. The reply's `done` event is now sent before waiting for webhooks, so a slow receiver no longer delays the end of the visitor's reply.

### Patch Changes

- a1829e6: Errors that were swallowed before now show up in the server logs with the `[chatcops]` prefix: unexpected errors in the Express, Vercel and Cloudflare adapters, and a lead capture callback that throws. Logs carry the error and where it happened, never request bodies or lead data. Errors after a visitor disconnects aren't logged. What visitors see is unchanged.

## 0.3.2

### Patch Changes

- ce073a4: Fix missing accents in the Spanish, French and German locale strings (including the opening ¿/¡ in Spanish questions and exclamations) and write the Hindi locale in Devanagari instead of romanized text.

## 0.3.1

### Patch Changes

- 5ab63bc: Strip punctuation from knowledge base queries so trailing characters like "?" no longer prevent a match.

## 0.3.0

### Minor Changes

- b650792: Add retry and regenerate support for widget conversations, including assistant message regeneration, retryable error bubbles, and server-side conversation updates for regenerate requests.

### Patch Changes

- 45d02ae: Execute provider tool calls during chat loops so streaming and sync responses can continue after tool use. This also wires successful lead-capture tool executions into the server analytics, webhook flow, and widget lead-captured callbacks/events.
- 4ce9d5a: Add a configurable timeout guard for tool execution so hanging tools fail gracefully instead of blocking provider responses indefinitely.

## 0.2.1

### Patch Changes

- 959b5f2: Add README.md to all packages with install instructions, usage examples, and API reference

## 0.2.0

### Minor Changes

- ee92c50: Initial release of ChatCops packages with AI provider abstraction, server adapters, and embeddable chat widget.
