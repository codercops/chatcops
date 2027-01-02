import type { IndexFile } from '@chatcops/core';

/** A stored value can be 2 MB, and a character takes up to 2 bytes. */
const PART_LENGTH = 500_000;

interface Kept {
  parts: number;
  etag?: string;
}

/** What the bot knows about the index, for its own page. */
export interface IndexStatus {
  pages: number;
  /** When the site last gave an answer that could be used. */
  readAt?: number;
  /** Why the last try didn't work. */
  problem?: string;
}

/** The search index your docs site publishes, with a copy for when the site doesn't answer. */
export class SiteIndex {
  readonly status: IndexStatus = { pages: 0 };

  constructor(
    private readonly site: URL,
    private readonly storage: DurableObjectStorage
  ) {}

  get url(): URL {
    return new URL('chatcops-index.json', this.site);
  }

  /** The site's index, or the last good copy when that can't be read. */
  async read(): Promise<IndexFile> {
    const kept = await this.storage.get<Kept>('index');
    let file: IndexFile;
    try {
      const response = await fetch(this.url, { headers: kept?.etag ? { 'if-none-match': kept.etag } : {}, signal: AbortSignal.timeout(10_000) });
      if (response.status === 304 && kept) {
        file = await this.copy(kept);
      } else if (response.ok) {
        const text = await response.text();
        file = parse(text);
        await this.keep(text, response.headers.get('etag') ?? undefined, kept);
      } else {
        await response.body?.cancel();
        throw new Error(`it answered HTTP ${response.status}`);
      }
      this.status.readAt = Date.now();
      this.status.problem = undefined;
    } catch (error) {
      this.status.problem = error instanceof Error ? error.message : String(error);
      if (!kept) throw new Error(`Couldn't read ${this.url}: ${this.status.problem}`);
      console.warn(`[chatcops] Couldn't read ${this.url}, still using the last copy: ${this.status.problem}`);
      file = await this.copy(kept);
    }
    // An index built with the site can have links without the domain.
    for (const { source } of file.chunks) source.url = new URL(source.url, this.site).href;
    this.status.pages = new Set(file.chunks.map(({ source }) => source.url.split('#')[0])).size;
    return file;
  }

  private async copy({ parts }: Kept): Promise<IndexFile> {
    const names = Array.from({ length: parts }, (_, i) => `index:${i}`);
    const stored = await this.storage.get<string>(names);
    return parse(names.map((name) => stored.get(name) ?? '').join(''));
  }

  private async keep(text: string, etag: string | undefined, before: Kept | undefined): Promise<void> {
    const parts = Math.ceil(text.length / PART_LENGTH);
    const entries: Record<string, unknown> = { index: { parts, etag } satisfies Kept };
    for (let i = 0; i < parts; i++) entries[`index:${i}`] = text.slice(i * PART_LENGTH, (i + 1) * PART_LENGTH);
    // Without an await in between, both are saved or neither.
    const saved = this.storage.put(entries);
    const extra = Array.from({ length: Math.max(0, (before?.parts ?? 0) - parts) }, (_, i) => `index:${parts + i}`);
    await Promise.all([saved, extra.length ? this.storage.delete(extra) : undefined]);
  }
}

/** The index, checked before it replaces the copy that works. */
function parse(text: string): IndexFile {
  let file: Partial<IndexFile> | null = null;
  try {
    file = JSON.parse(text);
  } catch {
    // Many sites answer with a page when a file isn't there.
  }
  if (!Array.isArray(file?.chunks)) throw new Error("it isn't an index file");
  if (file.version !== 1) throw new Error(`it has version ${file.version}, and this bot reads version 1. Update the @chatcops packages in package.json`);
  if (file.embedder) throw new Error('it was built with embeddings, and this bot searches by words. Build it without an embedder');
  if (!file.chunks.every((chunk) => chunk?.id && typeof chunk.text === 'string' && typeof chunk.source?.url === 'string')) throw new Error('it is damaged');
  return file as IndexFile;
}
