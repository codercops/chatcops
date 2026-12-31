import { indexFileRetriever, openaiEmbedder, retrieverKnowledge, type KnowledgeSource } from '@chatcops/core';

// The docs bot's knowledge: the index scripts/docs-index.mjs builds from the
// docs pages (public/docs-index.json), searched in memory with hybrid search.
// Shared by the chat endpoint, which reads the file from the Worker's assets,
// and the evals, which read it from disk. Plain imports only, so Node can
// load it outside Astro.

/** The size of the docs index's vectors. scripts/docs-pages.mjs has the same number. */
const DIMENSIONS = 512;

/**
 * Knowledge from the docs index. The index loads on the first question, once
 * per Worker instance, and the question is embedded with the same OpenAI
 * model the index was built with.
 */
export function docsKnowledge(read: () => Promise<string>, openaiApiKey: string): KnowledgeSource {
  const embedder = openaiEmbedder({ apiKey: openaiApiKey, dimensions: DIMENSIONS });
  return retrieverKnowledge(indexFileRetriever({ read, embedder }), { topK: 5 });
}
