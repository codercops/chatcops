---
"@chatcops/ingest": patch
---

Fix three problems when indexing a site from its HTML. A crawl no longer follows `nofollow` links or paths under `/cdn-cgi/`: on sites with Cloudflare's AI Labyrinth turned on, that filled the index with made-up pages. Headings from docs sites no longer include the text of their anchor link, such as "Section titled Pricing". Code samples keep their line breaks on Starlight and Docusaurus sites. If you indexed a site with an earlier version, run `chatcops ingest` once with `--force --prune`: that reads every page again and removes the made-up ones.
