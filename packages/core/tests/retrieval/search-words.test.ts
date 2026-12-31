import { describe, expect, it, vi } from 'vitest';
import { indexFileRetriever, keywordRetriever, memoryVectors, toIndexFile, type ModelRequest, type Reranker, type VectorRecord } from '../../src/index.js';

const page = (id: string, title: string, text: string, locale = 'en'): VectorRecord => ({
  id,
  text,
  vector: new Float32Array(0),
  source: { id: `https://example.test/${id}`, url: `https://example.test/${id}`, title },
  metadata: { locale },
});

const PAGES = [
  page('refunds', 'Refund policy', 'Refunds go back to your card within 14 days.'),
  page('shipping', 'Shipping', 'Delivery to Canada takes five to seven days. Every parcel is tracked.'),
  page('team', 'About us', 'We work from an office in Lisbon.'),
];

async function store(pages = PAGES) {
  const vectors = memoryVectors({ dimensions: 0 });
  await vectors.upsert(pages);
  return vectors;
}

const answers = (words: string | undefined) => vi.fn(async (_request: ModelRequest) => words);
const ids = (chunks: Array<{ id: string }>) => chunks.map(({ id }) => id);

describe('search words from the model', () => {
  it('finds the page for a question in other words or another language', async () => {
    const retriever = keywordRetriever({ store: await store() });
    const question = 'Wie bekomme ich mein Geld zurück?';
    expect(await retriever.retrieve({ text: question })).toEqual([]);

    const ask = answers('refund refunds money back card days');
    expect(ids(await retriever.retrieve({ text: question, ask }))[0]).toBe('refunds');
    expect(ask).toHaveBeenCalledOnce();
    expect(ask.mock.calls[0][0].question).toBe(question);
  });

  it("doesn't ask when a page has the question's words", async () => {
    const ask = answers('never used');
    const retriever = keywordRetriever({ store: await store() });
    // Plurals and filler words don't make a question look unanswered.
    for (const text of ['How long does a refund take to get back to my card?', 'Do you deliver to Canada, and is the parcel tracked?']) {
      expect(await retriever.retrieve({ text, ask })).not.toEqual([]);
    }
    expect(ask).not.toHaveBeenCalled();
  });

  it("doesn't count words that are spread over several pages", async () => {
    // "Lisbon", "parcel" and "card" are all there, on three different pages.
    const ask = answers('pickup office');
    await keywordRetriever({ store: await store() }).retrieve({ text: 'Lisbon parcel card pickup', ask });
    expect(ask).toHaveBeenCalledOnce();
  });

  it("doesn't ask about a greeting or a thank you", async () => {
    const ask = answers('never used');
    const retriever = keywordRetriever({ store: await store() });
    for (const text of ['hi', 'Hello there!', 'Thank you', '', '???']) await retriever.retrieve({ text, ask });
    expect(ask).not.toHaveBeenCalled();
  });

  it("keeps what the question's own words found", async () => {
    // The model misses the point, and the one good clue is a word from the question.
    const ask = answers('refund card days');
    const found = ids(await keywordRetriever({ store: await store() }).retrieve({ text: 'Wo ist euer Büro, Lisbon oder Porto?', ask }));
    expect(ask).toHaveBeenCalledOnce();
    expect(found).toContain('team');
    expect(found).toContain('refunds');
  });

  it('goes on without the model when it has no answer', async () => {
    const retriever = keywordRetriever({ store: await store() });
    const text = 'Wo ist euer Büro, Lisbon oder Porto?';
    const alone = await retriever.retrieve({ text });
    for (const nothing of [undefined, '', '  \n']) expect(await retriever.retrieve({ text, ask: answers(nothing) })).toEqual(alone);
  });

  it('can be turned off', async () => {
    const ask = answers('refund');
    const text = 'Wie bekomme ich mein Geld zurück?';
    await keywordRetriever({ store: await store(), askModel: false }).retrieve({ text, ask });
    const file = JSON.stringify(toIndexFile(PAGES));
    await indexFileRetriever({ read: async () => file, askModel: false }).retrieve({ text, ask });
    expect(ask).not.toHaveBeenCalled();
  });

  it('keeps the filter, the number of results, and the question for the reranker', async () => {
    const pages = [...PAGES, page('refunds-de', 'Erstattung', 'Refunds dauern 14 Tage.', 'de')];
    const rerank = vi.fn<Reranker['rerank']>(async (_query, chunks) => chunks);
    const text = 'Wie bekomme ich mein Geld zurück?';
    const found = await keywordRetriever({ store: await store(pages), reranker: { rerank } }).retrieve({ text, topK: 1, filter: { locale: 'de' }, ask: answers('refunds') });
    expect(ids(found)).toEqual(['refunds-de']);
    expect(rerank.mock.calls[0][0]).toBe(text);
  });

  it('tells the model the language and titles of the site', async () => {
    const many = Array.from({ length: 50 }, (_, i) => page(`p${i}`, i === 0 ? `Long\n${'x'.repeat(500)}` : `Page ${i}`, `Text ${i}`, i < 10 ? 'fr' : 'de-DE'));
    const file = JSON.stringify(toIndexFile(many));
    const ask = answers('x');
    // Nothing matches, so the titles can only come from the file.
    await indexFileRetriever({ read: async () => file }).retrieve({ text: 'サイトの色を変更する方法', ask });
    const { instructions } = ask.mock.calls[0][0];
    expect(instructions).toContain('The pages are in de-DE.');
    const titles = instructions.split('\n').filter((line) => line.startsWith('- '));
    expect(titles).toHaveLength(30);
    expect(Math.max(...titles.map((title) => title.length))).toBeLessThanOrEqual(102);
  });

  it("tells it what the search found when the site's pages aren't at hand", async () => {
    const ask = answers('x');
    const retriever = keywordRetriever({ store: await store() });
    await retriever.retrieve({ text: 'Wo ist euer Büro, Lisbon oder Porto?', ask });
    expect(ask.mock.calls[0][0].instructions).toContain('The pages are in en. Some of their titles:\n- About us');
    await retriever.retrieve({ text: 'サイトの色を変更する方法', ask });
    expect(ask.mock.calls[1][0].instructions).toContain('in English and in the language of the question');
  });

  it("doesn't search with an essay", async () => {
    const vectors = await store();
    const keywordQuery = vi.spyOn(vectors, 'keywordQuery');
    await keywordRetriever({ store: vectors }).retrieve({ text: 'Wie bekomme ich mein Geld zurück?', ask: answers('word '.repeat(5_000)) });
    expect(keywordQuery.mock.calls[1][0].text.length).toBeLessThanOrEqual(300);
  });
});
