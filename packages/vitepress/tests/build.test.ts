import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { indexFileRetriever, type IndexFile } from '@chatcops/core';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { build, type UserConfig } from 'vitepress';
import chatcops, { type ChatCopsOptions } from '../src/index.js';

const site = join(import.meta.dirname, 'site');
const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** Builds tests/site with the plugin, as `vitepress build` does. */
async function buildSite(options: ChatCopsOptions, config: UserConfig = {}) {
  const outDir = mkdtempSync(join(tmpdir(), 'chatcops-vitepress-'));
  made.push(outDir);
  const messages: string[] = [];
  const log = (message: string) => void messages.push(message);
  await build(site, {
    onAfterConfigResolve(resolved) {
      // The config file's job, which a test can't do with its own options each time.
      const { base, sitemap, transformHtml, buildEnd, head } = config;
      Object.assign(resolved, { outDir, cacheDir: join(outDir, '.cache'), cleanUrls: config.cleanUrls ?? false, sitemap, transformHtml, buildEnd });
      Object.assign(resolved.site, { base: base ?? '/', head: [...resolved.site.head, ...(head ?? [])] });
      Object.assign(resolved.logger, { info: log, warn: log });
      resolved.vite = { ...resolved.vite, plugins: [chatcops(options)], logLevel: 'silent' };
    },
  });
  const read = (file: string) => readFileSync(join(outDir, file), 'utf8');
  const index: IndexFile = JSON.parse(read('chatcops-index.json'));
  return { read, index, messages, raw: read('chatcops-index.json'), pages: [...new Set(index.chunks.map(({ source }) => source.id))].sort() };
}

const chunkAt = (index: IndexFile, url: string) => index.chunks.find(({ source }) => decodeURIComponent(source.url) === url);

describe('a VitePress build', () => {
  it('writes an index a bot can answer from, with links to the headings', async () => {
    const { index, pages, messages } = await buildSite({}, { base: '/docs/', sitemap: { hostname: 'https://acme.test' } });

    expect(pages).toEqual(['', 'api/client.html', 'blog.html', 'guide/', 'uk/'].map((path) => `https://acme.test/docs/${path}`));
    expect(messages.join('\n')).toMatch(/\[chatcops\] 5 pages in chatcops-index\.json \(\d kB\)/);
    // The page's own title, not "Guide | Acme docs", and no labels from the code blocks.
    expect(chunkAt(index, 'https://acme.test/docs/guide/#setup')).toMatchObject({
      text: 'Guide > Install\n\nnpm acme.config.ts\n\n```\nnpm i acme\n```\n\n```\nexport default {};\n```',
      source: { title: 'Guide', section: 'Guide > Install' },
      metadata: { locale: 'en-US' },
    });
    expect(chunkAt(index, 'https://acme.test/docs/uk/#встановлення')).toMatchObject({ metadata: { locale: 'uk' } });
    // The home page's text comes from its frontmatter.
    expect(index.chunks.filter(({ source }) => source.url === 'https://acme.test/docs/').map(({ text }) => text).sort()).toEqual([
      'Acme docs > Acme A tool for teams\n\nShips in a minute',
      'Acme docs > Acme A tool for teams > Fast\n\nBuilds take 3 seconds.',
    ]);
    expect(chunkAt(index, 'https://acme.test/docs/blog.html#first-post')?.text).toBe('Blog > First post\n\nWe moved to a bigger office.');

    const [best] = await indexFileRetriever({ read: async () => index }).retrieve({ text: 'How do I install acme?' });
    expect(best.source.url).toBe('https://acme.test/docs/guide/#setup');
  });

  it('gives the same index for the same pages, and puts the chat on all of them', async () => {
    const options = { apiUrl: 'https://bot.acme.test/chat', siteUrl: 'acme.test', exclude: ['api/**'], welcomeMessage: 'Hi </script> there' };
    const [first, second] = [await buildSite(options, { cleanUrls: true }), await buildSite(options, { cleanUrls: true })];
    expect(second.raw).toBe(first.raw);
    expect(first.pages).toEqual(['', 'blog', 'guide/', 'uk/'].map((path) => `https://acme.test/${path}`));

    // A page that's left out of the index still has the chat.
    for (const page of ['index.html', 'guide/index.html', 'guide/draft.html', 'api/client.html', 'uk/index.html', '404.html']) {
      const html = first.read(page);
      expect(html.match(/<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/@chatcops\/widget@1\/dist\/chatcops\.min\.js" defer><\/script>/g)).toHaveLength(1);
      expect(html).toContain('"apiUrl":"https://bot.acme.test/chat"');
      expect(html).toContain('Hi \\u003c/script> there');
    }
  });

  it("runs the site's own hooks, and adds no chat without a bot", async () => {
    const buildEnd = vi.fn();
    const transformHtml = vi.fn((code: string) => code.replace('<head>', '<head><!-- mine -->'));
    const { read } = await buildSite({ siteUrl: 'https://acme.test' }, { buildEnd, transformHtml, head: [['meta', { name: 'mine' }]] });
    expect(buildEnd).toHaveBeenCalledOnce();
    expect(read('guide/index.html')).toContain('<head><!-- mine -->');
    expect(read('guide/index.html')).toContain('<meta name="mine">');
    expect(read('guide/index.html')).not.toContain('chatcops');
  });

  it("says what's missing before it builds anything", async () => {
    await expect(buildSite({})).rejects.toThrow('Set `siteUrl` in chatcops({ ... }), or `sitemap.hostname`');
    expect(() => chatcops().configResolved({ command: 'build' })).toThrow('only works in a VitePress site');
  });
});
