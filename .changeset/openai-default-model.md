---
"@chatcops/core": patch
"@chatcops/cli": patch
---

OpenAI bots work again: the default model is now `gpt-5.6-luna`, since OpenAI shut down `gpt-5-mini` on December 11, 2026. Bots with tools also work on GPT-5.4 and later. OpenAI's chat completions API refuses tools while those models reason, so requests with tools turn reasoning off. The default OpenAI judge in `chatcops test` is now `gpt-5.6-luna` too.
