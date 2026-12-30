---
"@chatcops/ingest": patch
---

Fix `chatcops ingest` running out of memory on a page with an empty heading, such as `# <Logo />` in a Markdown file with Windows line endings. Pages with very long runs of tabs are also read much faster.
