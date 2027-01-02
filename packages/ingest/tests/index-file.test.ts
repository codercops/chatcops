import { indexFileRetriever, type Embedder } from '@chatcops/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildIndexFile } from '../src/index.js';
import { fixtureSite, type FixtureSite } from './site.js';

let site: FixtureSite;
beforeAll(async () => {
  site = await fixtureSite();
});
afterAll(() => site.close());

const sources = () => [{ type: 'urls' as const, urls: [`${site.url}/pricing`, `${site.url}/refunds`, `${site.url}/gone`] }];

describe('buildIndexFile', () => {
  it('builds a file that needs no embedder, and carries on past a broken page', async () => {
    const { file, stats } = await buildIndexFile({ sources: sources() });
    expect(stats).toMatchObject({ indexed: 2, failed: 1, embedded: 0 });
    expect(file).toMatchObject({ version: 1, embedder: null, dimensions: 0 });
    expect(file.chunks).toHaveLength(stats.chunks);

    const [best] = await indexFileRetriever({ read: async () => JSON.stringify(file) }).retrieve({ text: 'refunds' });
    expect(best.source.url).toBe(`${site.url}/refunds`);
  });

  it('links to the heading an answer is under, and keeps the page as the id', async () => {
    const url = `${site.url}/plans`;
    site.set('/plans', '<main><h1 id="plans">Plans</h1><p>Two plans.</p><h2 id="größe &amp; preis">Size</h2><p>Ten seats.</p></main>');
    const { file } = await buildIndexFile({ sources: [{ type: 'urls', urls: [url] }] });
    expect(file.chunks.map(({ source }) => source.url).sort()).toEqual([url, `${url}#gr%C3%B6%C3%9Fe%20&%20preis`]);
    expect(new Set(file.chunks.map(({ source }) => source.id))).toEqual(new Set([url]));
  });

  it('embeds with the embedder when there is one', async () => {
    const embedder: Embedder = { id: 'test:fake@2', dimensions: 2, embed: async (texts) => texts.map(() => Float32Array.from([1, 0])) };
    const { file, stats } = await buildIndexFile({ sources: sources(), embedder });
    expect(stats.embedded).toBe(stats.chunks);
    expect(file).toMatchObject({ embedder: 'test:fake@2', dimensions: 2 });
    expect(file.chunks.every((chunk) => chunk.vector === file.chunks[0].vector && chunk.vector)).toBeTruthy();
  });

  it('is empty after a dry run', async () => {
    const { file, stats } = await buildIndexFile({ sources: sources(), dryRun: true });
    expect(stats.chunks).toBeGreaterThan(0);
    expect(file.chunks).toEqual([]);
  });
});
