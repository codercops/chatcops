import { memoryVectors } from '../storage/memory-vectors.js';
import type { MetadataValue, VectorRecord, VectorSource } from '../storage/types.js';
import { hybridRetriever, keywordRetrieverFor } from './retrievers.js';
import { siteHints } from './search-words.js';
import type { Embedder, Reranker, Retriever } from './types.js';

/** The format this version writes, and the only one it reads. */
const VERSION = 1;
/** A read that hasn't finished by now has failed. */
const READ_TIMEOUT_MS = 15_000;
/**
 * How long a question waits for a read that another question started, before it
 * reads the file itself. On Workers a request's work, timers included, stops
 * when that request ends, so the other read may never finish or fail.
 */
const SHARED_READ_MS = 2_000;

/** A whole search index as one JSON file: what `chatcops ingest --out` writes. */
export interface IndexFile {
  version: 1;
  /** The id of the embedder it was built with, or null for an index without embeddings. */
  embedder: string | null;
  /** 0 without embeddings. */
  dimensions: number;
  chunks: IndexFileChunk[];
}

export interface IndexFileChunk {
  id: string;
  text: string;
  source: VectorSource;
  metadata?: Record<string, MetadataValue>;
  /** The embedding as base64: 32-bit floats, little-endian. Absent without embeddings. */
  vector?: string;
}

export interface IndexFileRetrieverOptions {
  /**
   * Returns the file, as text, bytes or the parsed JSON. It's called on the
   * first question, so it can use whatever the platform has: `readFile` on
   * Node, `fetch`, or a Worker's static assets.
   */
  read: () => Promise<string | object>;
  /** The embedder the index was built with. Leave it out for an index without embeddings. */
  embedder?: Embedder;
  /**
   * Read the file again once the copy in memory is this old (ms), so a new
   * index is picked up without a restart. When that fails, the old copy stays.
   * Default: never.
   */
  refreshMs?: number;
  /**
   * For an index without embeddings: let the bot's model write better search
   * words when no page has most of the question's. Default true. See
   * `KeywordRetrieverOptions`.
   */
  askModel?: boolean;
  /** Records fetched before reranking. Default 20, and never fewer than `topK`. */
  candidates?: number;
  /** Optional: reorders the candidates before the top ones are kept. */
  reranker?: Reranker;
}

/** Records as an index file, ready for `JSON.stringify`. Sorted by id, so the same pages give the same file. */
export function toIndexFile(records: VectorRecord[], embedder?: Pick<Embedder, 'id' | 'dimensions'>): IndexFile {
  return {
    version: VERSION,
    embedder: embedder?.id ?? null,
    dimensions: embedder?.dimensions ?? 0,
    chunks: [...records]
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map(({ id, text, source, metadata, vector }) => ({
        id,
        text,
        source,
        ...(metadata ? { metadata } : {}),
        ...(embedder ? { vector: encodeVector(vector) } : {}),
      })),
  };
}

/**
 * Searches an index file held in memory, with no database: by words and
 * meaning when it has embeddings, by words alone when it doesn't. The file is
 * read on the first question and kept. A read that fails is tried again on the
 * next question.
 */
export function indexFileRetriever(options: IndexFileRetrieverOptions): Retriever {
  let current: Retriever | undefined;
  let loadedAt = 0;
  let first: Promise<Retriever> | undefined;
  /** When the last refresh began. It stops counting as running after `READ_TIMEOUT_MS`. */
  let refreshingSince = -Infinity;

  const load = async () => {
    const content = await within(options.read(), READ_TIMEOUT_MS);
    if (content === undefined) throw new Error(`Reading the index file took more than ${READ_TIMEOUT_MS / 1000} seconds.`);
    const retriever = await fromFile(parse(content), options);
    current = retriever;
    loadedAt = Date.now();
    return retriever;
  };

  async function ready(): Promise<Retriever> {
    if (!current) {
      const shared = first && (await within(first, SHARED_READ_MS));
      if (shared) return shared;
      const own = load();
      first = own;
      try {
        return await own;
      } finally {
        if (first === own) first = undefined;
      }
    }
    const now = Date.now();
    if (options.refreshMs === undefined || now - loadedAt < options.refreshMs || now - refreshingSince < READ_TIMEOUT_MS) return current;
    // One question waits for the new file, others use the old copy meanwhile.
    // Waiting matters on Workers, where work left running after a response can be dropped.
    refreshingSince = now;
    try {
      return await load();
    } catch (error) {
      loadedAt = Date.now();
      console.warn(`[chatcops] Couldn't read the index file again, still using the last copy: ${error instanceof Error ? error.message : String(error)}`);
      return current;
    } finally {
      refreshingSince = -Infinity;
    }
  }

  return { retrieve: async (query) => (await ready()).retrieve(query) };
}

async function fromFile(file: IndexFile, { embedder, candidates, reranker, askModel }: IndexFileRetrieverOptions): Promise<Retriever> {
  if (file.embedder === null && embedder) {
    throw new Error(`The index file has no embeddings, so ${embedder.id} can't search it. Leave out the embedder, or build the index with it.`);
  }
  if (file.embedder !== null && embedder?.id !== file.embedder) {
    throw new Error(`The index file was built with ${file.embedder}, ${embedder ? `not ${embedder.id}` : 'and there is no embedder to search it with'}. Use the embedder that built it.`);
  }
  const store = memoryVectors({ dimensions: file.dimensions, maxRecords: Math.max(1, file.chunks.length) });
  await store.upsert(file.chunks.map(({ vector, ...chunk }) => ({ ...chunk, vector: vector === undefined ? new Float32Array(0) : decodeVector(vector) })));
  return embedder ? hybridRetriever({ store, embedder, candidates, reranker }) : keywordRetrieverFor({ store, candidates, reranker, askModel }, siteHints(file.chunks));
}

/** The file's contents, checked, so a wrong or damaged file says so instead of failing on a question. */
function parse(content: string | object): IndexFile {
  let file: Partial<IndexFile> | null;
  if (typeof content === 'string' || content instanceof ArrayBuffer || ArrayBuffer.isView(content)) {
    try {
      file = JSON.parse(typeof content === 'string' ? content : new TextDecoder().decode(content as Uint8Array));
    } catch {
      throw new Error("The index file isn't valid JSON. Build it with chatcops ingest --out.");
    }
  } else {
    file = content;
  }
  if (typeof file !== 'object' || file === null || file.version === undefined) {
    throw new Error("This isn't an index file. Build one with chatcops ingest --out.");
  }
  if (file.version !== VERSION) {
    throw new Error(`The index file has version ${file.version}, and this @chatcops/core reads version ${VERSION}. Build it again with the matching chatcops version.`);
  }
  if (!Array.isArray(file.chunks) || typeof file.dimensions !== 'number' || (file.embedder !== null && typeof file.embedder !== 'string')) {
    throw new Error('The index file is damaged. Build it again with chatcops ingest --out.');
  }
  const bad = file.chunks.findIndex(
    (chunk) =>
      typeof chunk?.id !== 'string' ||
      typeof chunk.text !== 'string' ||
      typeof chunk.source?.id !== 'string' ||
      typeof chunk.source.url !== 'string' ||
      (file.embedder === null ? chunk.vector !== undefined : typeof chunk.vector !== 'string')
  );
  if (bad >= 0) throw new Error(`The index file is damaged at chunk ${bad + 1}. Build it again with chatcops ingest --out.`);
  return file as IndexFile;
}

/** What `work` gives, or undefined when that takes longer than `ms`. */
async function within<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function encodeVector(vector: Float32Array): string {
  const view = new DataView(new ArrayBuffer(vector.length * 4));
  for (let i = 0; i < vector.length; i++) view.setFloat32(i * 4, vector[i], true);
  let binary = '';
  for (let i = 0; i < view.byteLength; i++) binary += String.fromCharCode(view.getUint8(i));
  return btoa(binary);
}

function decodeVector(text: string): Float32Array {
  const binary = atob(text);
  const view = new DataView(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) view.setUint8(i, binary.charCodeAt(i));
  return Float32Array.from({ length: Math.floor(binary.length / 4) }, (_, i) => view.getFloat32(i * 4, true));
}
