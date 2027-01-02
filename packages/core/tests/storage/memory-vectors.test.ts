import { describe, expect, it } from 'vitest';
import { matchesFilter, memoryVectors, segmentWords, type VectorRecord } from '../../src/index.js';

const record = (id: string, vector: number[], extra: Partial<VectorRecord> = {}): VectorRecord => ({
  id,
  vector: Float32Array.from(vector),
  text: `Text ${id}`,
  source: { id: 'page', url: 'https://example.test/' },
  ...extra,
});

describe('memoryVectors', () => {
  it('needs a whole number of dimensions', () => {
    for (const dimensions of [-1, 1.5, Number.NaN]) {
      expect(() => memoryVectors({ dimensions })).toThrow('dimensions as a whole number');
    }
    expect(memoryVectors({ dimensions: 3 }).dimensions).toBe(3);
  });

  it('refuses an upsert past maxRecords and stores none of it, but replacing records is fine', async () => {
    const store = memoryVectors({ dimensions: 2, maxRecords: 2 });
    await store.upsert([record('a', [1, 0]), record('b', [0, 1])]);
    await expect(store.upsert([record('c', [1, 1])])).rejects.toThrow('at most 2 records');
    await store.upsert([record('a', [0, 1])]);
    expect((await store.query({ vector: Float32Array.from([1, 1]), topK: 5 })).map((r) => r.id).sort()).toEqual(['a', 'b']);
  });

  it('rejects NaN and Infinity in a vector, and stores nothing from that upsert', async () => {
    const store = memoryVectors({ dimensions: 2 });
    await expect(store.upsert([record('ok', [1, 0]), record('bad', [Number.NaN, 0])])).rejects.toThrow('finite');
    await expect(store.query({ vector: Float32Array.from([Infinity, 0]), topK: 1 })).rejects.toThrow('finite');
    expect(await store.query({ vector: Float32Array.from([1, 0]), topK: 5 })).toEqual([]);
  });

  it('scores a zero vector as 0 rather than NaN', async () => {
    const store = memoryVectors({ dimensions: 2 });
    await store.upsert([record('zero', [0, 0]), record('x', [1, 0])]);
    const results = await store.query({ vector: Float32Array.from([1, 0]), topK: 5 });
    expect(results.map((r) => [r.id, r.score])).toEqual([['x', 1], ['zero', 0]]);
    expect(await store.query({ vector: Float32Array.from([0, 0]), topK: 5 })).toEqual([
      expect.objectContaining({ id: 'x', score: 0 }),
      expect.objectContaining({ id: 'zero', score: 0 }),
    ]);
  });

  it('returns nothing for topK below 1, and rounds a fractional topK down', async () => {
    const store = memoryVectors({ dimensions: 2 });
    await store.upsert([record('a', [1, 0]), record('b', [0, 1])]);
    expect(await store.query({ vector: Float32Array.from([1, 0]), topK: 0 })).toEqual([]);
    expect(await store.query({ vector: Float32Array.from([1, 0]), topK: Number.NaN })).toEqual([]);
    expect(await store.query({ vector: Float32Array.from([1, 0]), topK: 1.9 })).toHaveLength(1);
  });

  it('breaks score ties by id, so results are stable', async () => {
    const store = memoryVectors({ dimensions: 2 });
    await store.upsert([record('b', [1, 0]), record('a', [1, 0]), record('c', [1, 0])]);
    expect((await store.query({ vector: Float32Array.from([1, 0]), topK: 3 })).map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });

  it('holds records without embeddings at 0 dimensions, found by words but not by meaning', async () => {
    const store = memoryVectors({ dimensions: 0 });
    await store.upsert([record('a', [], { text: 'Refunds take 14 days' }), record('b', [], { text: 'Shipping is free' })]);
    expect((await store.keywordQuery?.({ text: 'refunds', topK: 5 }))?.map((r) => r.id)).toEqual(['a']);
    await expect(store.query({ vector: new Float32Array(0), topK: 5 })).rejects.toThrow('Use keywordRetriever');
    await expect(store.upsert([record('c', [1, 0])])).rejects.toThrow('has 2 dimensions, but this store holds 0');
  });

  describe('keywordQuery', () => {
    const ids = async (docs: Array<Partial<VectorRecord> & { id: string }>, text: string) => {
      const store = memoryVectors({ dimensions: 0 });
      await store.upsert(docs.map(({ id, ...extra }) => record(id, [], extra)));
      return (await store.keywordQuery?.({ text, topK: 10 }))?.map((r) => r.id);
    };

    it('matches singular and plural forms both ways', async () => {
      const docs = [
        { id: 'refund', text: 'A refund arrives in 14 days' },
        { id: 'policies', text: 'Our policies' },
        { id: 'boxes', text: 'Boxes of tea' },
        { id: 'classes', text: 'Evening classes' },
      ];
      expect(await ids(docs, 'refunds')).toEqual(['refund']);
      expect(await ids(docs, 'policy')).toEqual(['policies']);
      expect(await ids(docs, 'box')).toEqual(['boxes']);
      expect(await ids(docs, 'class')).toEqual(['classes']);
      expect(await ids(docs, "the refund's date")).toEqual(['refund']);
    });

    it('leaves short words, words ending in ss and other scripts alone', async () => {
      const docs = [
        { id: 'css', text: 'Change it with CSS' },
        { id: 'accessible', text: 'Access for everyone' },
        { id: 'ja', text: '料金プランは月額です' },
      ];
      expect(await ids(docs, 'css')).toEqual(['css']);
      expect(await ids(docs, 'access')).toEqual(['accessible']);
      expect(await ids(docs, '料金')).toEqual(['ja']);
    });

    it('ignores filler words, unless there is nothing else to go on', async () => {
      const docs = [
        { id: 'filler', text: 'How do I do this and what does it do for you?' },
        { id: 'theme', text: 'Theme colors' },
      ];
      expect(await ids(docs, 'How do I change the theme?')).toEqual(['theme']);
      expect(await ids(docs, 'What does this do?')).toEqual(['filler']);
    });

    it('counts a word in the page title or section as more than one in the text', async () => {
      const source = { id: 'page', url: 'https://example.test/' };
      const docs = [
        { id: 'a', text: 'Set the theme once', source },
        { id: 'b', text: 'Pick your colors', source: { ...source, title: 'Theme', section: 'Colors' } },
      ];
      expect(await ids(docs, 'theme')).toEqual(['b', 'a']);
    });
  });

  it('has no keyword results for a query with no words', async () => {
    const store = memoryVectors({ dimensions: 2 });
    await store.upsert([record('a', [1, 0], { text: 'Hello there' })]);
    expect(await store.keywordQuery?.({ text: '  ?! ', topK: 5 })).toEqual([]);
    expect(await memoryVectors({ dimensions: 2 }).keywordQuery?.({ text: 'hello', topK: 5 })).toEqual([]);
  });
});

describe('segmentWords', () => {
  it('lowercases, normalizes and drops punctuation', () => {
    expect(segmentWords('Hello, WORLD! Ｆｕｌｌ-width')).toEqual(['hello', 'world', 'full', 'width']);
  });

  it('splits Japanese and Chinese, which have no spaces', () => {
    expect(segmentWords('料金プランは月額です')).toContain('料金');
    expect(segmentWords('我们的价格按月计算')).toContain('价格');
  });
});

describe('matchesFilter', () => {
  it('matches every key, by value or any of a list, with the same type', () => {
    const metadata = { locale: 'de', page: 1, public: true };
    expect(matchesFilter(metadata, {})).toBe(true);
    expect(matchesFilter(metadata, { locale: 'de', public: true })).toBe(true);
    expect(matchesFilter(metadata, { locale: ['en', 'de'] })).toBe(true);
    expect(matchesFilter(metadata, { page: '1' })).toBe(false);
    expect(matchesFilter(metadata, { missing: 'x' })).toBe(false);
    expect(matchesFilter(undefined, { locale: 'de' })).toBe(false);
    // Inherited properties aren't metadata.
    expect(matchesFilter(metadata, { toString: 'x' })).toBe(false);
  });
});
