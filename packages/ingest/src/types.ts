import type { AIProvider, Embedder, KeyValueStore, MetadataValue, ProviderConfig, VectorStore } from '@chatcops/core';

export type IngestSource =
  /** A sitemap, a sitemap index, or a gzipped one (`.xml.gz`). */
  | { type: 'sitemap'; url: string }
  /** Pages listed by hand. */
  | { type: 'urls'; urls: string[] }
  /** Local `.md`, `.mdx` and `.html` files, published under `baseUrl`. */
  | { type: 'directory'; path: string; baseUrl: string }
  /** Crawl a site starting at `url`, following same-origin links. */
  | { type: 'crawl'; url: string; maxDepth?: number; maxPages?: number }
  /**
   * Pages you already have as HTML, such as in a site generator's build. `selector`
   * picks a page's content, as `selectors` does by URL.
   */
  | { type: 'pages'; pages: Array<{ url: string; html: string; selector?: string }> };

export interface IngestConfig {
  /** Names the index, so a new one can be built next to the old. Default `default`. */
  index?: string;
  sources: IngestSource[];
  /** Only URLs matching one of these globs (`*` within a path segment, `**` across them). */
  include?: string[];
  /** URLs matching any of these are skipped. */
  exclude?: string[];
  /** A CSS selector for the content, by URL glob, for pages where automatic extraction misses it. */
  selectors?: Record<string, string>;
  /** Default `ChatCopsBot/<version> (+https://chat.codercops.com/bot)`. */
  userAgent?: string;
  /** Obey robots.txt and crawl-delay for network sources. Default true. */
  respectRobots?: boolean;
  /** Index at most this many pages (after include/exclude), for a quick look at a big site. */
  maxPages?: number;
  /** Pages fetched at once. Default 4. */
  concurrency?: number;
  /** Per page. Default 30 seconds. */
  timeoutMs?: number;
  chunk?: { targetTokens?: number; overlapTokens?: number };
  /**
   * Turns each chunk into a vector. Leave it out to build an index without
   * embeddings, for `keywordRetriever`: the store then has to have 0
   * dimensions, such as `memoryVectors({ dimensions: 0 })`.
   */
  embedder?: Embedder;
  store: VectorStore;
  /** Remembers what was indexed, so unchanged pages aren't embedded again. */
  manifest: KeyValueStore;
  /** Extra metadata for every chunk of a page, such as `{ collection: 'docs' }`. */
  metadata?: (doc: ExtractedDoc) => Record<string, MetadataValue>;
  /**
   * Contextual retrieval: before a chunk is embedded, a model writes a sentence
   * or two that places it in its page ("This section is from the Team plan's
   * billing FAQ; it covers refunds after the trial"), and that is embedded with
   * the chunk, so "It costs $20 a month" still matches a question about the
   * Team plan. The page goes in the system prompt and the chunk in the message,
   * so a provider that caches prompts reads the page from the cache for every
   * chunk after the first. The stored text stays the chunk alone; the context is
   * kept in its metadata as `context`. Turning this on or off, or changing the
   * model, embeds pages again. A model call that fails fails the page. Costs
   * model tokens on top of embedding: see `IngestStats.modelTokens`.
   */
  contextualize?: false | { provider: ProviderConfig | AIProvider };
  /** Discover, fetch, extract and chunk, but write nothing and embed nothing. */
  dryRun?: boolean;
  /** Re-embed every page, even unchanged ones. */
  force?: boolean;
  /**
   * Remove pages that are in the index but no longer discovered. Skipped when
   * discovery or robots.txt errors prevent verifying the site's pages.
   */
  prune?: boolean;
  /** Progress, one event per page and step. */
  onEvent?: (event: IngestEvent) => void;
  /** For tests and proxies. */
  fetch?: typeof fetch;
}

export interface DiscoveredPage {
  url: string;
  /** For directory sources: the file to read instead of fetching. */
  file?: string;
  /** For crawl and pages sources: the HTML, so extraction doesn't fetch it. */
  html?: string;
  /** For pages sources: where the content is. */
  selector?: string;
}

export interface ExtractedDoc {
  url: string;
  title?: string;
  /** From `<html lang>`, such as `de` or `pt-BR`. */
  lang?: string;
  description?: string;
  markdown: string;
  /** What a link to a heading in the page ends with (without the `#`), by the heading's line in `markdown`, from 0. */
  anchors?: Record<number, string>;
}

export interface Chunk {
  /** 0-based position in the page. */
  index: number;
  /** What's embedded and stored: the heading path, then the text. */
  text: string;
  /** The headings above this chunk, such as `Pricing > Enterprise`. */
  section?: string;
  /** The nearest heading above this chunk that a link can open. Absent at the top of the page. */
  anchor?: string;
}

export type IngestEvent =
  | { type: 'discovered'; pages: number; errors: string[] }
  | { type: 'page'; url: string; status: 'indexed' | 'unchanged' | 'skipped' | 'failed'; chunks?: number; reason?: string }
  | { type: 'pruned'; url: string };

export interface IngestStats {
  discovered: number;
  indexed: number;
  unchanged: number;
  skipped: number;
  failed: number;
  pruned: number;
  chunks: number;
  /** Texts sent to the embedder. 0 on a re-run where nothing changed, and without an embedder. */
  embedded: number;
  /** Chunks a model wrote context for (`contextualize`). 0 when it is off, in a dry run, and for unchanged pages. */
  contextualized: number;
  /** What those calls used, cache reads and writes included. */
  modelTokens: { inputTokens: number; outputTokens: number };
  /** Discovery problems and unavailable robots.txt policies, once per origin. */
  errors: string[];
  /** Why pruning didn't run, when it was asked for. */
  pruneSkipped?: string;
}
