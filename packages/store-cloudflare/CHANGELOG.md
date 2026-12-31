# @chatcops/store-cloudflare

## 0.3.1

### Patch Changes

- 61d0e22: Fix a bot on Cloudflare Workers that could stop answering until its instance was replaced. When the first request to a new instance ended early, such as the CORS preflight a browser sends for a widget on another domain, everyone after it waited for setup work that had stopped with that request. Every request now does the setup itself until it has worked once. A setup that fails, of the AI provider or the D1 tables, is tried again on the next request instead of failing for good.
- Updated dependencies [5766dcd]
- Updated dependencies [3959c0f]
- Updated dependencies [262507c]
  - @chatcops/core@1.3.0

## 0.3.0

### Patch Changes

- Updated dependencies [3c0f13c]
- Updated dependencies [3f6fd66]
  - @chatcops/core@1.0.0

## 0.3.0-rc.0

### Patch Changes

- Updated dependencies [3f6fd66]
  - @chatcops/core@1.0.0-rc.0

## 0.2.0

### Minor Changes

- d651eea: Add optional Cloudflare Vectorize and D1 vector storage with semantic and keyword search.

### Patch Changes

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

## 0.1.0

### Minor Changes

- 63680cf: `extraColumns` and `rowHook` stamp columns you've added (a tenant or site id) on every new conversation and message row, as in the Postgres and SQLite stores. The `kv` option is gone: ChatCops only uses key-value storage for turn locks, which need the atomic `setIfAbsent` that Workers KV doesn't have, so turn locks always live in D1 and hold across isolates.
- 131099b: Add Cloudflare storage for D1, KV, and Durable Objects counters.

### Patch Changes

- Updated dependencies [79fea7e]
- Updated dependencies [955809f]
- Updated dependencies [b138ded]
- Updated dependencies [e1e5e79]
- Updated dependencies [c2963af]
- Updated dependencies [0d666f2]
- Updated dependencies [c34a8d4]
- Updated dependencies [d320b44]
- Updated dependencies [1ca06e1]
- Updated dependencies [47ed5f1]
- Updated dependencies [aa3bb33]
- Updated dependencies [e8795ca]
- Updated dependencies [fd80586]
- Updated dependencies [049c52c]
- Updated dependencies [0578d5c]
- Updated dependencies [8e3e79e]
- Updated dependencies [1c76cf8]
- Updated dependencies [639a50c]
- Updated dependencies [6d80bc9]
- Updated dependencies [238eaef]
- Updated dependencies [332e588]
- Updated dependencies [be2ad74]
- Updated dependencies [ad1d9db]
- Updated dependencies [96372c8]
- Updated dependencies [f930e9c]
- Updated dependencies [3dd7dc8]
- Updated dependencies [545963f]
  - @chatcops/core@0.5.0
