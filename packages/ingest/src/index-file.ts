import type { IndexFile, KeyValueStore, VectorRecord, VectorStore } from '@chatcops/core';
import { ingest } from './ingest.js';
import type { IngestConfig, IngestStats } from './types.js';

/** What `ingest()` takes, without what only matters for an index that's kept in a store and updated. */
export type IndexFileConfig = Omit<IngestConfig, 'store' | 'manifest' | 'index' | 'force' | 'prune'>;

/**
 * Builds an index file from your pages, with no database: discovers, fetches,
 * extracts and chunks them like `ingest()`, and returns the file for
 * `indexFileRetriever`. Without an `embedder`, it needs no API key and is
 * searched by words only. Every page is read each time.
 */
export async function buildIndexFile(config: IndexFileConfig): Promise<{ file: IndexFile; stats: IngestStats }> {
  const { toIndexFile } = await import('@chatcops/core');
  const records = new Map<string, VectorRecord>();
  const store: VectorStore = {
    dimensions: config.embedder?.dimensions ?? 0,
    async upsert(batch) {
      for (const record of batch) records.set(record.id, record);
    },
    async query() {
      return [];
    },
    async deleteBySource(sourceId) {
      for (const [id, record] of records) if (record.source.id === sourceId) records.delete(id);
    },
  };
  const stats = await ingest({ ...config, store, manifest: nothingKept });
  return { file: toIndexFile([...records.values()], config.embedder), stats };
}

/** The file is written from scratch, so no page is ever skipped as unchanged. */
const nothingKept: KeyValueStore = {
  get: async () => null,
  set: async () => {},
  delete: async () => {},
};
