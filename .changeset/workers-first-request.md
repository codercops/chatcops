---
"@chatcops/server": patch
"@chatcops/store-cloudflare": patch
---

Fix a bot on Cloudflare Workers that could stop answering until its instance was replaced. When the first request to a new instance ended early, such as the CORS preflight a browser sends for a widget on another domain, everyone after it waited for setup work that had stopped with that request. Every request now does the setup itself until it has worked once. A setup that fails, of the AI provider or the D1 tables, is tried again on the next request instead of failing for good.
