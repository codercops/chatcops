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
