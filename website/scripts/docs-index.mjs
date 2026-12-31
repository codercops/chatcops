// Builds the docs bot's knowledge index from the docs pages in this repo:
// public/docs-index.json, which the chat endpoint and the evals load with
// src/lib/docs-index.ts, and docs-index-pages.json, which says what it was
// built from.
//
//   npm run docs-index        (needs OPENAI_API_KEY; the npm script reads the repo's .env)
//
// Run it again when the docs change. CI warns when the index is out of date.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openaiEmbedder } from '@chatcops/core';
import { buildIndexFile } from '@chatcops/ingest';
import { DOCS_INDEX_DIMENSIONS, docsPages, SITE } from './docs-pages.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

if (!process.env.OPENAI_API_KEY) {
  console.error('docs-index needs OPENAI_API_KEY (the npm script reads it from the repo .env).');
  process.exit(2);
}
const embedder = openaiEmbedder({ apiKey: process.env.OPENAI_API_KEY, dimensions: DOCS_INDEX_DIMENSIONS });

const { file, stats } = await buildIndexFile({
  sources: [{ type: 'directory', path: join(root, 'src', 'content', 'docs'), baseUrl: SITE }],
  embedder,
});
if (stats.failed || stats.errors.length) {
  console.error(`Indexing failed: ${stats.failed} pages failed, ${stats.errors.join('; ')}`);
  process.exit(1);
}

// Starlight serves every page with a trailing slash, so citations link there.
const withSlash = (url) => (url.endsWith('/') ? url : `${url}/`);
for (const chunk of file.chunks) {
  chunk.source = { ...chunk.source, id: withSlash(chunk.source.id), url: withSlash(chunk.source.url) };
}

writeFileSync(join(root, 'public', 'docs-index.json'), `${JSON.stringify(file)}\n`);
// So CI can tell when the docs changed since.
writeFileSync(join(root, 'docs-index-pages.json'), `${JSON.stringify(docsPages(root), null, 2)}\n`);
console.log(`Indexed ${stats.indexed} pages into ${file.chunks.length} chunks (${embedder.id}).`);
