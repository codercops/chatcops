import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import starlight from '@astrojs/starlight';
import { indexFileRetriever, type IndexFile } from '@chatcops/core';
import { build, type AstroInlineConfig } from 'astro';
import { afterAll, describe, expect, it, vi } from 'vitest';
import chatcops, { type ChatCopsOptions } from '../src/index.js';

const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** Builds tests/site with the plugin, as `astro build` does. */
async function buildSite(options: ChatCopsOptions, config: AstroInlineConfig = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'chatcops-starlight-')));
  made.push(dir);
  await build({
    root: join(import.meta.dirname, 'site'),
    configFile: false,
    logLevel: 'silent',
    outDir: join(dir, 'dist'),
    cacheDir: join(dir, 'cache'),
    integrations: [
      starlight({
        title: 'Acme docs',
        defaultLocale: 'root',
        locales: { root: { label: 'English', lang: 'en' }, uk: { label: 'Українська', lang: 'uk' } },
        head: [{ tag: 'meta', attrs: { name: 'mine' } }],
        pagefind: false,
        plugins: [chatcops(options)],
      }),
    ],
    ...config,
  });
  const read = (file: string) => readFileSync(join(dir, 'dist', file), 'utf8');
  const index: IndexFile = JSON.parse(read('chatcops-index.json'));
  return { read, index, raw: read('chatcops-index.json'), pages: [...new Set(index.chunks.map(({ source }) => source.id))].sort() };
}

const chunkAt = (index: IndexFile, url: string) => index.chunks.find(({ source }) => decodeURIComponent(source.url) === url);

describe('a Starlight build', () => {
  it('writes an index a bot can answer from, with links to the headings', async () => {
    const { index, pages, read } = await buildSite({ exclude: ['reference/**'] }, { site: 'https://acme.test', base: '/docs' });

    // Not the 404 page, the page without search, one that isn't docs, or English copies of what isn't translated.
    expect(pages).toEqual(['', 'guides/start/', 'uk/guides/start/'].map((path) => `https://acme.test/docs/${path}`));
    expect(chunkAt(index, 'https://acme.test/docs/guides/start/#install-acme')).toMatchObject({
      text: 'Get started > Install Acme\n\n-   npm\n-   pnpm\n\n```\nnpm i acme\n```\n\n```\npnpm add acme\n```\n\nNode 22 or later.',
      source: { title: 'Get started', section: 'Install Acme' },
      metadata: { locale: 'en' },
    });
    expect(chunkAt(index, 'https://acme.test/docs/uk/guides/start/#встановлення')).toMatchObject({ metadata: { locale: 'uk' } });
    expect(chunkAt(index, 'https://acme.test/docs/')?.text).toBe('Acme docs\n\nShips in a minute');

    const [best] = await indexFileRetriever({ read: async () => index }).retrieve({ text: 'How do I install acme with pnpm?', locale: 'en' });
    expect(best.source.url).toBe('https://acme.test/docs/guides/start/#install-acme');
    expect(read('guides/start/index.html')).not.toContain('chatcops');
  });

  it('gives the same index for the same pages, and puts the chat on all of them', async () => {
    const options = { apiUrl: 'https://bot.acme.test/chat', welcomeMessage: 'Hi </script> there' };
    const config: AstroInlineConfig = { site: 'https://acme.test', trailingSlash: 'never', build: { format: 'file' } };
    const [first, second] = [await buildSite(options, config), await buildSite(options, config)];
    expect(second.raw).toBe(first.raw);
    // The addresses Starlight gives its pages with these settings.
    expect(first.pages).toEqual(['guides/start.html', 'index.html', 'reference/client.html', 'uk/guides/start.html'].map((path) => `https://acme.test/${path}`));

    for (const page of ['index.html', 'guides/start.html', 'guides/draft.html', 'uk/guides/start.html', '404.html']) {
      const html = first.read(page);
      expect(html.match(/<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/@chatcops\/widget@1\/dist\/chatcops\.min\.js" defer><\/script>/g)).toHaveLength(1);
      expect(html).toContain('"apiUrl":"https://bot.acme.test/chat"');
      expect(html).toContain('Hi \\u003c/script> there');
      // The site's own tags are still there.
      expect(html).toContain('<meta name="mine"');
    }
  });

  it("moves the chat to the next page with Astro's page transitions", async () => {
    const { read } = await buildSite({ apiUrl: '/chat' }, { site: 'https://acme.test' });
    const script = /<script type="module">(\(function keepChat[\s\S]*?)<\/script>/.exec(read('guides/start/index.html'))?.[1];
    const chat = {};
    const append = vi.fn();
    const page = {
      addEventListener: (type: string, listener: (event: object) => void) => {
        expect(type).toBe('astro:before-swap');
        listener({ newDocument: { body: { append } } });
      },
      querySelector: (selector: string) => (selector === 'body > .chatcops-root' ? chat : null),
    };
    new Function('document', script as string)(page);
    expect(append).toHaveBeenCalledExactlyOnceWith(chat);
  });

  it("says what's missing when the site has no address", async () => {
    await expect(buildSite({})).rejects.toThrow('Set `site` in your Astro config');
  });
});
