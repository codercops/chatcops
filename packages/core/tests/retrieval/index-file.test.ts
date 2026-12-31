import { afterEach, describe, expect, it, vi } from 'vitest';
import { indexFileRetriever, toIndexFile, type Embedder, type Reranker, type VectorRecord } from '../../src/index.js';

const record = (id: string, text: string, vector: number[] = []): VectorRecord => ({
  id,
  text,
  vector: Float32Array.from(vector),
  source: { id: `https://example.test/${id}`, url: `https://example.test/${id}`, title: id },
  metadata: { locale: 'en' },
});

/** "money" means refunds here, which only an embedding knows. */
const embedder: Embedder = {
  id: 'test:tiny@2',
  dimensions: 2,
  embed: async (texts) => texts.map((text) => Float32Array.from(/refund|money/i.test(text) ? [1, 0.1] : [0.1, 1])),
};

const plain = toIndexFile([record('shipping', 'Shipping is free'), record('refunds', 'Refunds take 14 days')]);
const embedded = toIndexFile([record('shipping', 'Shipping is free', [0.1, 1]), record('refunds', 'Refunds take 14 days', [1, 0.1])], embedder);
const ids = async (chunks: Promise<Array<{ id: string }>>) => (await chunks).map((chunk) => chunk.id);

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('toIndexFile', () => {
  it('has a version, says how it was embedded, and is the same whatever the order of the records', () => {
    expect(plain).toMatchObject({ version: 1, embedder: null, dimensions: 0 });
    expect(plain.chunks.map((chunk) => chunk.id)).toEqual(['refunds', 'shipping']);
    expect(plain.chunks[0]).toEqual({
      id: 'refunds',
      text: 'Refunds take 14 days',
      source: { id: 'https://example.test/refunds', url: 'https://example.test/refunds', title: 'refunds' },
      metadata: { locale: 'en' },
    });
    expect(embedded).toMatchObject({ version: 1, embedder: 'test:tiny@2', dimensions: 2 });
    expect(toIndexFile([record('b', 'B'), record('a', 'A')])).toEqual(toIndexFile([record('a', 'A'), record('b', 'B')]));
  });

  it('writes vectors as little-endian 32-bit floats', () => {
    const [chunk] = toIndexFile([record('a', 'A', [1, -2.5])], embedder).chunks;
    expect([...Buffer.from(chunk.vector as string, 'base64')]).toEqual([0, 0, 128, 63, 0, 0, 32, 192]);
  });
});

describe('indexFileRetriever', () => {
  it.each([
    ['text', JSON.stringify(plain)],
    ['bytes', new TextEncoder().encode(JSON.stringify(plain))],
    ['an ArrayBuffer', new TextEncoder().encode(JSON.stringify(plain)).buffer as ArrayBuffer],
    ['parsed JSON', plain],
  ])('searches a file without embeddings by words, given %s', async (_kind, content) => {
    const chunks = await indexFileRetriever({ read: async () => content }).retrieve({ text: 'refunds' });
    expect(chunks).toEqual([expect.objectContaining({ id: 'refunds', source: expect.objectContaining({ url: 'https://example.test/refunds' }), metadata: { locale: 'en' } })]);
  });

  it('searches a file with embeddings by meaning too', async () => {
    const retriever = indexFileRetriever({ read: async () => JSON.stringify(embedded), embedder });
    expect((await ids(retriever.retrieve({ text: 'Can I get my money back?' })))[0]).toBe('refunds');
  });

  it('passes on a reranker', async () => {
    const rerank = vi.fn<Reranker['rerank']>(async (_query, chunks) => chunks);
    await indexFileRetriever({ read: async () => plain, reranker: { rerank } }).retrieve({ text: 'refunds' });
    expect(rerank).toHaveBeenCalledOnce();
  });

  it('reads the file on the first question, once, even when several arrive together', async () => {
    const read = vi.fn(async () => plain);
    const retriever = indexFileRetriever({ read });
    expect(read).not.toHaveBeenCalled();
    await Promise.all([retriever.retrieve({ text: 'refunds' }), retriever.retrieve({ text: 'shipping' })]);
    await retriever.retrieve({ text: 'refunds' });
    expect(read).toHaveBeenCalledOnce();
  });

  it('tries again on the next question after a failed read', async () => {
    const read = vi.fn(async (): Promise<object> => plain).mockRejectedValueOnce(new Error('HTTP 503'));
    const retriever = indexFileRetriever({ read });
    await expect(retriever.retrieve({ text: 'refunds' })).rejects.toThrow('HTTP 503');
    expect(await ids(retriever.retrieve({ text: 'refunds' }))).toEqual(['refunds']);
  });

  it("gives up on a read that hangs, so it can't block later questions", async () => {
    vi.useFakeTimers();
    const read = vi.fn(async (): Promise<object> => plain).mockReturnValueOnce(new Promise(() => {}));
    const retriever = indexFileRetriever({ read });
    const first = expect(retriever.retrieve({ text: 'refunds' })).rejects.toThrow('took more than 15 seconds');
    await vi.advanceTimersByTimeAsync(15_000);
    await first;
    expect(await ids(retriever.retrieve({ text: 'refunds' }))).toEqual(['refunds']);
  });

  it("doesn't wait for another question's read that never ends", async () => {
    vi.useFakeTimers();
    const read = vi.fn(async (): Promise<object> => plain).mockReturnValueOnce(new Promise(() => {}));
    const retriever = indexFileRetriever({ read });
    retriever.retrieve({ text: 'refunds' }).catch(() => {});
    const second = ids(retriever.retrieve({ text: 'refunds' }));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await second).toEqual(['refunds']);
    expect(await ids(retriever.retrieve({ text: 'refunds' }))).toEqual(['refunds']);
    expect(read).toHaveBeenCalledTimes(2);
  });

  describe('refreshMs', () => {
    it('refreshes again after a refresh that never ended', async () => {
      vi.useFakeTimers();
      const read = vi
        .fn(async (): Promise<object> => newer)
        .mockResolvedValueOnce(plain)
        .mockReturnValueOnce(new Promise(() => {}));
      const retriever = indexFileRetriever({ read, refreshMs: 1000 });
      await retriever.retrieve({ text: 'refunds' });
      vi.setSystemTime(Date.now() + 1000);
      retriever.retrieve({ text: 'refunds' }).catch(() => {});
      expect(await ids(retriever.retrieve({ text: 'refunds' }))).toEqual(['refunds']);
      vi.setSystemTime(Date.now() + 15_000);
      expect(await ids(retriever.retrieve({ text: 'refunds' }))).toEqual(['returns']);
      expect(read).toHaveBeenCalledTimes(3);
    });

    const newer = toIndexFile([record('returns', 'Refunds are now called returns')]);

    it('reads the file again once it is old enough', async () => {
      vi.useFakeTimers();
      const read = vi.fn(async (): Promise<object> => newer).mockResolvedValueOnce(plain);
      const retriever = indexFileRetriever({ read, refreshMs: 60_000 });
      expect(await ids(retriever.retrieve({ text: 'refunds' }))).toEqual(['refunds']);
      vi.advanceTimersByTime(59_999);
      expect(await ids(retriever.retrieve({ text: 'refunds' }))).toEqual(['refunds']);
      vi.advanceTimersByTime(1);
      expect(await ids(retriever.retrieve({ text: 'refunds' }))).toEqual(['returns']);
      expect(read).toHaveBeenCalledTimes(2);
    });

    it('answers other questions from the old copy while one waits for the new file', async () => {
      vi.useFakeTimers();
      let arrive = (_file: object) => {};
      const read = vi
        .fn(async (): Promise<object> => plain)
        .mockResolvedValueOnce(plain)
        .mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)));
      const retriever = indexFileRetriever({ read, refreshMs: 1000 });
      await retriever.retrieve({ text: 'refunds' });
      vi.advanceTimersByTime(1000);
      const waiting = ids(retriever.retrieve({ text: 'refunds' }));
      expect(await ids(retriever.retrieve({ text: 'refunds' }))).toEqual(['refunds']);
      arrive(newer);
      expect(await waiting).toEqual(['returns']);
      expect(read).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['a failed read', async () => Promise.reject(new Error('HTTP 503'))],
      ['a damaged file', async () => '{"version":1'],
    ])('keeps the old copy after %s, says so, and waits before the next try', async (_what, broken) => {
      vi.useFakeTimers();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const read = vi.fn<() => Promise<string | object>>(broken).mockResolvedValueOnce(plain);
      const retriever = indexFileRetriever({ read, refreshMs: 1000 });
      await retriever.retrieve({ text: 'refunds' });
      vi.advanceTimersByTime(1000);
      expect(await ids(retriever.retrieve({ text: 'refunds' }))).toEqual(['refunds']);
      expect(await ids(retriever.retrieve({ text: 'refunds' }))).toEqual(['refunds']);
      expect(read).toHaveBeenCalledTimes(2);
      expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('still using the last copy'));
    });
  });

  it.each<[string, string | object, string]>([
    ['not JSON', '<!doctype html>', "isn't valid JSON"],
    ['other JSON', '{"name":"app"}', "isn't an index file"],
    ['a list', '[]', "isn't an index file"],
    ['null', 'null', "isn't an index file"],
    ['a newer version', { ...plain, version: 2 }, 'has version 2, and this @chatcops/core reads version 1'],
    ['no chunks', { version: 1, embedder: null, dimensions: 0 }, 'is damaged'],
    ['a chunk without text', { ...plain, chunks: [plain.chunks[0], { id: 'x', source: plain.chunks[0].source }] }, 'damaged at chunk 2'],
    ['a chunk without its page', { ...plain, chunks: [{ id: 'x', text: 'x' }] }, 'damaged at chunk 1'],
    ['a vector where there should be none', { ...plain, chunks: [{ ...plain.chunks[0], vector: 'AAAA' }] }, 'damaged at chunk 1'],
  ])('refuses %s', async (_what, content, message) => {
    await expect(indexFileRetriever({ read: async () => content }).retrieve({ text: 'refunds' })).rejects.toThrow(message);
  });

  it('refuses a vector that was cut short', async () => {
    const cut = { ...embedded, chunks: [{ ...embedded.chunks[0], vector: 'AAAAAA==' }] };
    await expect(indexFileRetriever({ read: async () => cut, embedder }).retrieve({ text: 'refunds' })).rejects.toThrow('has 1 dimensions, but this store holds 2');
  });

  it('refuses an embedder that did not build the file', async () => {
    const search = (file: object, other?: Embedder) => indexFileRetriever({ read: async () => file, embedder: other }).retrieve({ text: 'refunds' });
    await expect(search(embedded, { ...embedder, id: 'other:model@2' })).rejects.toThrow('was built with test:tiny@2, not other:model@2');
    await expect(search(embedded)).rejects.toThrow('was built with test:tiny@2, and there is no embedder to search it with');
    await expect(search(plain, embedder)).rejects.toThrow("has no embeddings, so test:tiny@2 can't search it");
  });
});
