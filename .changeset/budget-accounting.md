---
"@chatcops/core": patch
"@chatcops/server": patch
---

Budgets count every reply. A reply is charged an estimate before the model is asked, then corrected to what it used however it ends, including when the visitor leaves halfway, the request fails or the provider reports no usage. Per-IP limits count IPv6 visitors by /64 network.
