---
"@chatcops/ingest": minor
"@chatcops/cli": patch
---

Source links open the page at the heading the answer is under, when the page is indexed as HTML and the heading has an `id`. Index files get this the next time they're built. An index in a database gets it as pages change, or all at once with `chatcops ingest --force`. In `chatcops test`, `cites` matches a page with or without the heading.
