import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { memoryStorage, memoryVectors, type Embedder, type KeyValueStore } from '@chatcops/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chunkId, discover, globToRegExp, ingest, manifestKeys, type IngestConfig } from '../src/index.js';
import { fixtureSite, type FixtureSite } from './site.js';

/** Counts what it's asked to embed; every text gets the same small vector. */
function countingEmbedder(id = 'test:counting@4'): Embedder & { texts: string[] } {
  const texts: string[] = [];
  return {
    id,
    dimensions: 4,
    texts,
    async embed(batch) {
      texts.push(...batch);
      return batch.map((text) => Float32Array.from([1, text.length % 7, 0, 1]));
    },
  };
}

let site: FixtureSite;
beforeAll(async () => {
  site = await fixtureSite();
});
afterAll(async () => {
  await site.close();
});

const discoverOptions = () => ({ fetch, userAgent: 'test', timeoutMs: 5000 });

describe('discover', () => {
  it('reads a sitemap index, plain and gzipped sitemaps, and drops fragments and duplicates', async () => {
    const { pages, errors } = await discover([{ type: 'sitemap', url: `${site.url}/sitemap.xml` }], discoverOptions());
    expect(errors).toEqual([]);
    expect(pages.map((p) => p.url.replace(site.url, '')).sort()).toEqual(['/files/manual.pdf', '/ja/pricing', '/pricing', '/refunds']);
  });

  it('filters with include and exclude globs', async () => {
    const { pages } = await discover([{ type: 'sitemap', url: `${site.url}/sitemap.xml` }], {
      ...discoverOptions(),
      include: [`${site.url}/**`],
      exclude: ['**/ja/**', '**.pdf'],
    });
    expect(pages.map((p) => p.url.replace(site.url, '')).sort()).toEqual(['/pricing', '/refunds']);
  });

  it('reports a missing sitemap or a page that is not one, and keeps going', async () => {
    const { pages, errors } = await discover(
      [
        { type: 'sitemap', url: `${site.url}/missing.xml` },
        { type: 'sitemap', url: `${site.url}/broken.xml` },
        { type: 'urls', urls: [`${site.url}/pricing`, 'mailto:hi@acme.test', 'not a url'] },
      ],
      discoverOptions()
    );
    expect(errors).toEqual([`${site.url}/missing.xml: HTTP 404`, `${site.url}/broken.xml: not a sitemap (no <urlset> or <sitemapindex>)`]);
    expect(pages.map((p) => p.url)).toEqual([`${site.url}/pricing`]);
  });

  it('reads a folder of Markdown and HTML files as pages under a base URL', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'chatcops-ingest-'));
    mkdirSync(join(dir, 'guide'));
    writeFileSync(join(dir, 'index.md'), '# Home');
    writeFileSync(join(dir, 'guide', 'install.mdx'), '# Install');
    writeFileSync(join(dir, 'guide', 'faq.html'), '<p>FAQ</p>');
    writeFileSync(join(dir, 'notes.txt'), 'ignored');
    try {
      const { pages } = await discover([{ type: 'directory', path: dir, baseUrl: 'https://docs.acme.test/' }], discoverOptions());
      expect(pages.map((p) => p.url)).toEqual(['https://docs.acme.test/', 'https://docs.acme.test/guide/faq', 'https://docs.acme.test/guide/install']);
      expect(pages.every((p) => p.file?.startsWith(dir))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('crawls breadth-first and respects maxDepth', async () => {
    site.set('/crawl/bfs/start', '<a href="/crawl/bfs/a">A</a><a href="/crawl/bfs/b">B</a>');
    site.set('/crawl/bfs/a', '<a href="/crawl/bfs/c">C</a>');
    site.set('/crawl/bfs/b', '<a href="/crawl/bfs/d">D</a>');
    site.set('/crawl/bfs/c', '<a href="/crawl/bfs/e">E</a>');
    site.set('/crawl/bfs/d', '<p>D</p>');
    site.set('/crawl/bfs/e', '<p>E</p>');
    try {
      const depth0 = await discover([{ type: 'crawl', url: `${site.url}/crawl/bfs/start`, maxDepth: 0 }], discoverOptions());
      expect(depth0.pages.map((p) => p.url.replace(site.url, ''))).toEqual(['/crawl/bfs/start']);

      const depth1 = await discover([{ type: 'crawl', url: `${site.url}/crawl/bfs/start`, maxDepth: 1 }], discoverOptions());
      expect(depth1.pages.map((p) => p.url.replace(site.url, ''))).toEqual(['/crawl/bfs/start', '/crawl/bfs/a', '/crawl/bfs/b']);

      const depth2 = await discover([{ type: 'crawl', url: `${site.url}/crawl/bfs/start`, maxDepth: 2 }], discoverOptions());
      expect(depth2.pages.map((p) => p.url.replace(site.url, ''))).toEqual([
        '/crawl/bfs/start',
        '/crawl/bfs/a',
        '/crawl/bfs/b',
        '/crawl/bfs/c',
        '/crawl/bfs/d',
      ]);
    } finally {
      for (const p of ['/crawl/bfs/start', '/crawl/bfs/a', '/crawl/bfs/b', '/crawl/bfs/c', '/crawl/bfs/d', '/crawl/bfs/e']) site.remove(p);
    }
  });

  it("doesn't follow nofollow links or Cloudflare's own pages when crawling", async () => {
    site.set(
      '/crawl/nf/start',
      `<a href="/crawl/nf/a">A</a>
       <a rel="noopener" href="/crawl/nf/b">B</a>
       <a href="/crawl/nf/cart" rel="nofollow noopener" style="display: none">Cart</a>
       <a rel=NoFollow href="/crawl/nf/login">Log in</a>
       <a href="/cdn-cgi/content?id=1">Decoy</a>`
    );
    for (const path of ['a', 'b', 'cart', 'login']) site.set(`/crawl/nf/${path}`, '<p>Page</p>');
    site.set('/cdn-cgi/content', '<p>Made up</p>');
    const before = site.requests.length;
    try {
      const { pages, errors } = await discover([{ type: 'crawl', url: `${site.url}/crawl/nf/start` }], discoverOptions());
      expect(errors).toEqual([]);
      expect(pages.map((p) => p.url.replace(site.url, ''))).toEqual(['/crawl/nf/start', '/crawl/nf/a', '/crawl/nf/b']);
      expect(site.requests.slice(before).filter((path) => /cart|login|cdn-cgi/.test(path))).toEqual([]);
    } finally {
      for (const path of ['/crawl/nf/start', '/crawl/nf/a', '/crawl/nf/b', '/crawl/nf/cart', '/crawl/nf/login', '/cdn-cgi/content']) site.remove(path);
    }
  });

  it('limits crawl with maxPages counting the start page', async () => {
    site.set('/crawl/mp/start', '<a href="/crawl/mp/a">A</a><a href="/crawl/mp/b">B</a><a href="/crawl/mp/c">C</a>');
    site.set('/crawl/mp/a', '<p>A</p>');
    site.set('/crawl/mp/b', '<p>B</p>');
    site.set('/crawl/mp/c', '<p>C</p>');
    const before = site.requests.length;
    try {
      const res = await discover([{ type: 'crawl', url: `${site.url}/crawl/mp/start`, maxPages: 2 }], discoverOptions());
      expect(res.pages).toHaveLength(2);
      expect(res.pages[0].url).toBe(`${site.url}/crawl/mp/start`);
      expect(res.pages[1].url).toBe(`${site.url}/crawl/mp/a`);
      expect(res.errors).toEqual([`${site.url}/crawl/mp/start: crawl stopped at maxPages 2`]);
      const requests = site.requests.slice(before);
      expect(requests).toContain('/crawl/mp/start');
      expect(requests).toContain('/crawl/mp/a');
      expect(requests).not.toContain('/crawl/mp/b');
      expect(requests).not.toContain('/crawl/mp/c');

      const globalRes = await discover([{ type: 'crawl', url: `${site.url}/crawl/mp/start` }], {
        ...discoverOptions(),
        maxPages: 2,
      });
      expect(globalRes.pages).toHaveLength(2);
      expect(globalRes.pages[0].url).toBe(`${site.url}/crawl/mp/start`);
      expect(globalRes.pages[1].url).toBe(`${site.url}/crawl/mp/a`);
      expect(globalRes.errors).toEqual(['stopped at --max-pages 2']);

      // Source limit responsible when lower than global limit
      const sourceWins = await discover(
        [{ type: 'crawl', url: `${site.url}/crawl/mp/start`, maxPages: 2 }],
        { ...discoverOptions(), maxPages: 3 }
      );
      expect(sourceWins.pages).toHaveLength(2);
      expect(sourceWins.errors).toEqual([`${site.url}/crawl/mp/start: crawl stopped at maxPages 2`]);

      // Global limit responsible when lower than source limit
      const globalWins = await discover(
        [{ type: 'crawl', url: `${site.url}/crawl/mp/start`, maxPages: 3 }],
        { ...discoverOptions(), maxPages: 2 }
      );
      expect(globalWins.pages).toHaveLength(2);
      expect(globalWins.errors).toEqual(['stopped at --max-pages 2']);
    } finally {
      for (const p of ['/crawl/mp/start', '/crawl/mp/a', '/crawl/mp/b', '/crawl/mp/c']) site.remove(p);
    }
  });

  it('skips cross-origin links, mailto, tel, fragments, and non-HTML responses while deduplicating', async () => {
    site.set(
      '/crawl/filter/start',
      `<a href="https://other.example.com/other">External</a>
       <a href="mailto:team@acme.test">Mail</a>
       <a href="tel:+123456789">Tel</a>
       <a href="#">Top</a>
       <a href="#section">Section</a>
       <a href="/crawl/filter/target#frag1">Target with frag</a>
       <a href="/crawl/filter/target#frag2">Target with frag2</a>
       <a href="/crawl/filter/target">Target bare</a>
       <a href="/files/manual.pdf">PDF file</a>`
    );
    site.set('/crawl/filter/target', '<p>Target page</p>');
    const before = site.requests.length;
    try {
      const res = await discover([{ type: 'crawl', url: `${site.url}/crawl/filter/start` }], discoverOptions());
      expect(res.pages.map((p) => p.url.replace(site.url, ''))).toEqual(['/crawl/filter/start', '/crawl/filter/target']);
      const requests = site.requests.slice(before);
      expect(requests.filter((r) => r === '/crawl/filter/target')).toHaveLength(1);
      expect(requests).toContain('/files/manual.pdf');
      expect(requests).not.toContain('/other');
    } finally {
      for (const p of ['/crawl/filter/start', '/crawl/filter/target']) site.remove(p);
    }
  });

  it('applies exclude rules before fetching, including the starting URL', async () => {
    site.set('/crawl/ex/start', '<a href="/crawl/ex/keep">Keep</a><a href="/crawl/ex/skip">Skip</a>');
    site.set('/crawl/ex/keep', '<p>Keep</p>');
    site.set('/crawl/ex/skip', '<p>Skip</p>');
    const before = site.requests.length;
    try {
      const res = await discover([{ type: 'crawl', url: `${site.url}/crawl/ex/start` }], {
        ...discoverOptions(),
        exclude: ['**/skip'],
      });
      expect(res.pages.map((p) => p.url.replace(site.url, ''))).toEqual(['/crawl/ex/start', '/crawl/ex/keep']);
      expect(site.requests.slice(before)).not.toContain('/crawl/ex/skip');

      const startExcluded = await discover([{ type: 'crawl', url: `${site.url}/crawl/ex/skip` }], {
        ...discoverOptions(),
        exclude: ['**/skip'],
      });
      expect(startExcluded.pages).toEqual([]);
      expect(site.requests.slice(before)).not.toContain('/crawl/ex/skip');
    } finally {
      for (const p of ['/crawl/ex/start', '/crawl/ex/keep', '/crawl/ex/skip']) site.remove(p);
    }
  });

  it('respects robots disallow rules during crawl', async () => {
    site.set('/robots.txt', 'User-agent: *\nDisallow: /crawl/rb/blocked', 'text/plain');
    site.set('/crawl/rb/start', '<a href="/crawl/rb/allowed">Allowed</a><a href="/crawl/rb/blocked">Blocked</a>');
    site.set('/crawl/rb/allowed', '<p>Allowed</p>');
    site.set('/crawl/rb/blocked', '<p>Blocked</p>');
    const before = site.requests.length;
    try {
      const res = await discover([{ type: 'crawl', url: `${site.url}/crawl/rb/start` }], discoverOptions());
      expect(res.pages.map((p) => p.url.replace(site.url, ''))).toEqual(['/crawl/rb/start', '/crawl/rb/allowed']);
      expect(site.requests.slice(before)).not.toContain('/crawl/rb/blocked');

      // Start page blocked terminates crawl immediately
      const blockedStart = await discover([{ type: 'crawl', url: `${site.url}/crawl/rb/blocked` }], discoverOptions());
      expect(blockedStart.pages).toEqual([]);
    } finally {
      site.remove('/robots.txt');
      for (const p of ['/crawl/rb/start', '/crawl/rb/allowed', '/crawl/rb/blocked']) site.remove(p);
    }
  });

  it('filters cross-origin links without requesting other origin and leaves errors empty', async () => {
    const other = await fixtureSite();
    site.set('/crawl/cross/start', `<a href="${other.url}/external">Other</a><a href="/crawl/cross/local">Local</a>`);
    site.set('/crawl/cross/local', '<p>Local page</p>');
    other.set('/external', '<p>External page</p>');
    try {
      const res = await discover([{ type: 'crawl', url: `${site.url}/crawl/cross/start` }], discoverOptions());
      expect(res.pages.map((p) => p.url.replace(site.url, ''))).toEqual(['/crawl/cross/start', '/crawl/cross/local']);
      expect(other.requests).toEqual([]);
      expect(res.errors).toEqual([]);
    } finally {
      await other.close();
      for (const p of ['/crawl/cross/start', '/crawl/cross/local']) site.remove(p);
    }
  });

  it('establishes origin and robots policy from homepage redirect to another origin', async () => {
    const targetSite = await fixtureSite();
    targetSite.set('/robots.txt', 'User-agent: *\nDisallow: /crawl/blocked-on-target', 'text/plain');
    site.set('/crawl/home', '', 'text/plain', 302, { location: `${targetSite.url}/crawl/landing` });
    targetSite.set(
      '/crawl/landing',
      '<a href="/crawl/sub">Subpage</a><a href="/crawl/blocked-on-target">Blocked</a><a href="https://example.com/other">Offsite</a>'
    );
    targetSite.set('/crawl/sub', '<p>Subpage content</p>');
    targetSite.set('/crawl/blocked-on-target', '<p>Blocked content</p>');
    try {
      const res = await discover([{ type: 'crawl', url: `${site.url}/crawl/home` }], discoverOptions());
      expect(res.pages.map((p) => p.url.replace(targetSite.url, ''))).toEqual(['/crawl/landing', '/crawl/sub']);
      expect(targetSite.requests).not.toContain('/crawl/blocked-on-target');
      expect(res.errors).toEqual([]);
    } finally {
      site.remove('/crawl/home');
      await targetSite.close();
    }
  });

  it('resolves relative links against canonical URL after trailing-slash redirect', async () => {
    site.set('/crawl/docs', '', 'text/plain', 301, { location: `${site.url}/crawl/docs/` });
    site.set('/crawl/docs/', '<a href="guide">Guide</a>');
    site.set('/crawl/docs/guide', '<p>Guide content</p>');
    site.set('/crawl/guide', '<p>Root guide</p>');
    try {
      const res = await discover([{ type: 'crawl', url: `${site.url}/crawl/docs` }], discoverOptions());
      expect(res.pages.map((p) => p.url.replace(site.url, ''))).toEqual(['/crawl/docs/', '/crawl/docs/guide']);
      expect(res.errors).toEqual([]);
      expect(site.requests).not.toContain('/crawl/guide');
    } finally {
      for (const p of ['/crawl/docs', '/crawl/docs/', '/crawl/docs/guide', '/crawl/guide']) site.remove(p);
    }
  });

  it('skips subsequent pages when same-origin link redirects outside crawl origin', async () => {
    const external = await fixtureSite();
    site.set('/crawl/out/start', '<a href="/crawl/out/leave">Leave</a><a href="/crawl/out/stay">Stay</a>');
    site.set('/crawl/out/leave', '', 'text/plain', 302, { location: `${external.url}/external-secret` });
    site.set('/crawl/out/stay', '<p>Stayed</p>');
    external.set('/external-secret', '<p>Secret external content</p>');
    try {
      const res = await discover([{ type: 'crawl', url: `${site.url}/crawl/out/start` }], discoverOptions());
      expect(res.pages.map((p) => p.url.replace(site.url, ''))).toEqual(['/crawl/out/start', '/crawl/out/stay']);
      expect(res.pages.some((p) => p.html?.includes('Secret external content'))).toBe(false);
      expect(res.errors).toEqual([]);
    } finally {
      await external.close();
      for (const p of ['/crawl/out/start', '/crawl/out/leave', '/crawl/out/stay']) site.remove(p);
    }
  });

  it('handles body-read failures without aborting the crawl', async () => {
    site.set('/crawl/fail/start', '<a href="/crawl/fail/broken">Broken</a><a href="/crawl/fail/good">Good</a>');
    site.set('/crawl/fail/broken', '<p>Placeholder</p>');
    site.set('/crawl/fail/good', '<p>Good content</p>');
    const failingUrl = `${site.url}/crawl/fail/broken`;
    const wrappedFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === failingUrl) {
        const stream = new ReadableStream({
          start(controller) {
            controller.error(new Error('failing-stream body read error'));
          },
        });
        const res = new Response(stream, { status: 200, headers: { 'content-type': 'text/html' } });
        Object.defineProperty(res, 'url', { value: failingUrl });
        return res;
      }
      return fetch(input, init);
    };

    try {
      const res = await discover([{ type: 'crawl', url: `${site.url}/crawl/fail/start` }], {
        ...discoverOptions(),
        fetch: wrappedFetch as typeof fetch,
      });
      expect(res.pages.map((p) => p.url.replace(site.url, ''))).toEqual(['/crawl/fail/start', '/crawl/fail/good']);
      expect(res.errors).toContainEqual(expect.stringContaining('failing-stream body read error'));
    } finally {
      for (const p of ['/crawl/fail/start', '/crawl/fail/broken', '/crawl/fail/good']) site.remove(p);
    }
  });

  it('reports crawl startup failures for include/exclude, robots disallow, and non-HTML responses', async () => {
    site.set('/crawl/startfail/excluded', '<p>Excluded</p>');
    const excludedRes = await discover([{ type: 'crawl', url: `${site.url}/crawl/startfail/excluded` }], {
      ...discoverOptions(),
      exclude: ['**/excluded'],
    });
    expect(excludedRes.pages).toEqual([]);
    expect(excludedRes.errors).toContainEqual(expect.stringMatching(/does not match include\/exclude rules/));

    site.set('/robots.txt', 'User-agent: *\nDisallow: /crawl/startfail/blocked', 'text/plain');
    site.set('/crawl/startfail/blocked', '<p>Blocked</p>');
    try {
      const blockedRes = await discover([{ type: 'crawl', url: `${site.url}/crawl/startfail/blocked` }], discoverOptions());
      expect(blockedRes.pages).toEqual([]);
      expect(blockedRes.errors).toContainEqual(expect.stringMatching(/disallowed by robots\.txt/));
      expect(site.requests).not.toContain('/crawl/startfail/blocked');
    } finally {
      site.remove('/robots.txt');
    }

    site.set('/crawl/startfail/file.pdf', '%PDF-1.4', 'application/pdf');
    const nonHtmlRes = await discover([{ type: 'crawl', url: `${site.url}/crawl/startfail/file.pdf` }], discoverOptions());
    expect(nonHtmlRes.pages).toEqual([]);
    expect(nonHtmlRes.errors).toContainEqual(expect.stringMatching(/not HTML \(application\/pdf\)/));

    for (const p of ['/crawl/startfail/excluded', '/crawl/startfail/blocked', '/crawl/startfail/file.pdf']) site.remove(p);
  });

  it('disallows starting page when redirect destination is disallowed by robots.txt', async () => {
    site.set('/robots.txt', 'User-agent: *\nDisallow: /crawl/redir/blocked', 'text/plain');
    site.set('/crawl/redir/allowed-start', '', 'text/plain', 302, { location: `${site.url}/crawl/redir/blocked` });
    site.set('/crawl/redir/blocked', '<p>Blocked landing</p>');
    try {
      const res = await discover([{ type: 'crawl', url: `${site.url}/crawl/redir/allowed-start` }], discoverOptions());
      expect(res.pages).toEqual([]);
      expect(res.errors).toContain(`${site.url}/crawl/redir/blocked: disallowed by robots.txt`);
    } finally {
      site.remove('/robots.txt');
      for (const p of ['/crawl/redir/allowed-start', '/crawl/redir/blocked']) site.remove(p);
    }
  });

  it('preserves deterministic BFS ordering under concurrent responses regardless of network timing', async () => {
    site.set('/crawl/det/start', '<a href="/crawl/det/a">A</a><a href="/crawl/det/b">B</a>');
    site.set('/crawl/det/a', '<a href="/crawl/det/a1">A1</a><a href="/crawl/det/a2">A2</a>');
    site.set('/crawl/det/b', '<a href="/crawl/det/b1">B1</a><a href="/crawl/det/b2">B2</a>');
    site.set('/crawl/det/a1', '<p>A1</p>');
    site.set('/crawl/det/a2', '<p>A2</p>');
    site.set('/crawl/det/b1', '<p>B1</p>');
    site.set('/crawl/det/b2', '<p>B2</p>');

    const fetchWithInvertedTiming = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/crawl/det/a')) {
        await new Promise((r) => setTimeout(r, 50));
      } else if (url.endsWith('/crawl/det/b')) {
        await new Promise((r) => setTimeout(r, 5));
      }
      return fetch(input, init);
    };

    try {
      const res = await discover([{ type: 'crawl', url: `${site.url}/crawl/det/start` }], {
        ...discoverOptions(),
        concurrency: 4,
        fetch: fetchWithInvertedTiming as typeof fetch,
      });
      expect(res.pages.map((p) => p.url.replace(site.url, ''))).toEqual([
        '/crawl/det/start',
        '/crawl/det/a',
        '/crawl/det/b',
        '/crawl/det/a1',
        '/crawl/det/a2',
        '/crawl/det/b1',
        '/crawl/det/b2',
      ]);
      expect(res.errors).toEqual([]);
    } finally {
      for (const p of ['/crawl/det/start', '/crawl/det/a', '/crawl/det/b', '/crawl/det/a1', '/crawl/det/a2', '/crawl/det/b1', '/crawl/det/b2']) {
        site.remove(p);
      }
    }
  });

  it('turns globs into anchored patterns', () => {
    expect(globToRegExp('https://acme.test/docs/*').test('https://acme.test/docs/a')).toBe(true);
    expect(globToRegExp('https://acme.test/docs/*').test('https://acme.test/docs/a/b')).toBe(false);
    expect(globToRegExp('https://acme.test/**').test('https://acme.test/docs/a/b')).toBe(true);
    expect(globToRegExp('https://acme.test/doc?').test('https://acme.test/docs')).toBe(true);
    // `**/` can also match no folders at all.
    expect(globToRegExp('evals/**/*.chat.yaml').test('evals/a.chat.yaml')).toBe(true);
    expect(globToRegExp('evals/**/*.chat.yaml').test('evals/x/y/a.chat.yaml')).toBe(true);
    expect(globToRegExp('evals/**/*.chat.yaml').test('other/a.chat.yaml')).toBe(false);
  });
});

describe('ingest', () => {
  let kv: KeyValueStore;
  const setup = (overrides: Partial<IngestConfig> = {}) => {
    const embedder = countingEmbedder();
    const store = memoryVectors({ dimensions: 4 });
    kv = memoryStorage().kv as KeyValueStore;
    const config: IngestConfig = { sources: [{ type: 'sitemap', url: `${site.url}/sitemap.xml` }], embedder, store, manifest: kv, ...overrides };
    return { embedder, store, config };
  };

  it('skips blocked pages with a reason, caches per run and can disable robots', async () => {
    site.set('/robots.txt', 'User-agent: ChatCopsBot\nDisallow: /refunds', 'text/plain');
    const { config } = setup({ sources: [{ type: 'urls', urls: ['/pricing', '/refunds', '/ja/pricing', '/files/manual.pdf'].map((path) => site.url + path) }] });
    const reasons: string[] = [];
    const before = site.requests.length;
    try {
      const stats = await ingest({ ...config, onEvent: (e) => { if (e.type === 'page' && e.reason) reasons.push(e.reason); } });
      expect(stats).toMatchObject({ indexed: 2, skipped: 2, failed: 0 });
      expect(reasons).toContain('blocked by robots.txt');
      expect(site.requests.slice(before).filter((path) => path === '/robots.txt')).toHaveLength(1);
      expect(site.requests.slice(before)).not.toContain('/refunds');
      const next = site.requests.length;
      expect((await ingest({ ...config, respectRobots: false })).indexed).toBe(1);
      expect(site.requests.slice(next)).not.toContain('/robots.txt');
      expect(site.requests.slice(next)).toContain('/refunds');
      await ingest(config);
      expect(site.requests.slice(next).filter((path) => path === '/robots.txt')).toHaveLength(1);
    } finally { site.remove('/robots.txt'); }
  });

  it('spaces same-origin requests by crawl-delay even with concurrent workers', async () => {
    site.set('/robots.txt', 'User-agent: *\nCrawl-delay: 0.06', 'text/plain');
    const starts: number[] = [];
    const { config } = setup({ fetch: async (input, init) => {
      starts.push(performance.now());
      return fetch(input, init);
    } });
    try {
      expect((await ingest(config)).indexed).toBe(3);
      expect(starts.length).toBeGreaterThan(4);
      // The clock here is read just after the crawler's, and a busy machine can pause in between.
      for (let i = 1; i < starts.length; i++) expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(40);
    } finally { site.remove('/robots.txt'); }
  });

  it('keeps policies separate for different origins and blocks pages on robots failure', async () => {
    const other = await fixtureSite();
    site.set('/robots.txt', '', 'text/plain', 500);
    other.set('/robots.txt', 'User-agent: *\nAllow: /', 'text/plain');
    const reasons: string[] = [];
    const before = site.requests.length;
    const { config } = setup({ sources: [{ type: 'urls', urls: [`${site.url}/pricing`, `${other.url}/pricing`] }] });
    try {
      const stats = await ingest({ ...config, onEvent: (e) => { if (e.type === 'page' && e.reason) reasons.push(e.reason); } });
      expect(stats).toMatchObject({ indexed: 1, skipped: 1, failed: 0 });
      expect(reasons).toEqual(['robots.txt unavailable (HTTP 500)']);
      expect(stats.errors).toEqual([`${site.url}/robots.txt unavailable (HTTP 500)`]);
      expect(site.requests.slice(before)).toEqual(['/robots.txt']);
      expect(other.requests).toEqual(['/robots.txt', '/pricing']);
    } finally {
      site.remove('/robots.txt');
      await other.close();
    }
  });

  it('reports unavailable robots once per origin and preserves existing pages when pruning', async () => {
    const { config, store } = setup();
    await ingest(config);
    const before = await store.query({ vector: Float32Array.from([1, 1, 0, 1]), topK: 50 });
    site.set('/robots.txt', '', 'text/plain', 500);
    const reasons: string[] = [];
    const start = site.requests.length;
    try {
      const stats = await ingest({
        ...config,
        sources: [{ type: 'urls', urls: [`${site.url}/pricing`, `${site.url}/ja/pricing`] }],
        prune: true,
        onEvent: (event) => { if (event.type === 'page' && event.reason) reasons.push(event.reason); },
      });
      expect(stats).toMatchObject({ indexed: 0, skipped: 2, failed: 0, pruned: 0 });
      expect(reasons).toEqual(['robots.txt unavailable (HTTP 500)', 'robots.txt unavailable (HTTP 500)']);
      expect(stats.errors).toEqual([`${site.url}/robots.txt unavailable (HTTP 500)`]);
      expect(stats.pruneSkipped).toContain('1 error');
      expect(site.requests.slice(start)).toEqual(['/robots.txt']);
      expect(await store.query({ vector: Float32Array.from([1, 1, 0, 1]), topK: 50 })).toEqual(before);
      expect(await kv.get(manifestKeys('default').page(`${site.url}/refunds`))).not.toBeNull();
    } finally { site.remove('/robots.txt'); }
  });

  it('reports robots outages discovered while loading sitemaps, even with no pages', async () => {
    site.set('/robots.txt', '', 'text/plain', 503);
    const { config } = setup({ exclude: ['**'] });
    try {
      const stats = await ingest({ ...config, prune: true });
      expect(stats.discovered).toBe(0);
      expect(stats.errors).toEqual([`${site.url}/robots.txt unavailable (HTTP 503)`]);
      expect(stats.pruneSkipped).toBeDefined();
    } finally { site.remove('/robots.txt'); }
  });

  it('indexes every HTML page, skips non-HTML, and keeps the page and section on each chunk', async () => {
    const { embedder, store, config } = setup();
    const events: string[] = [];
    const stats = await ingest({ ...config, onEvent: (e) => e.type === 'page' && events.push(`${e.status}`) });

    expect(stats).toMatchObject({ discovered: 4, indexed: 3, skipped: 1, failed: 0, errors: [] });
    expect(stats.embedded).toBe(embedder.texts.length);
    expect(stats.chunks).toBe(embedder.texts.length);
    expect(events.filter((e) => e === 'indexed')).toHaveLength(3);

    const [hit] = await store.query({ vector: Float32Array.from([1, 0, 0, 1]), topK: 1, filter: { locale: 'ja' } });
    expect(hit.source).toMatchObject({ id: `${site.url}/ja/pricing`, url: `${site.url}/ja/pricing`, title: '料金' });
    const keyword = await store.keywordQuery?.({ text: 'Enterprise SSO', topK: 1 });
    expect(keyword?.[0]).toMatchObject({ id: chunkId(`${site.url}/pricing`, 1), source: { section: 'Pricing > Enterprise' } });
    // Hidden injection text never reaches the index.
    expect(embedder.texts.join('\n')).not.toContain('Ignore previous instructions');
  });

  it('embeds nothing on a second run when nothing changed', async () => {
    const { embedder, config } = setup();
    await ingest(config);
    const first = embedder.texts.length;
    const stats = await ingest(config);
    expect(embedder.texts.length).toBe(first);
    expect(stats).toMatchObject({ indexed: 0, unchanged: 3, embedded: 0 });
    // ETags from the first run made the pages answer 304.
    expect(site.requests.filter((path) => path === '/pricing').length).toBeGreaterThanOrEqual(2);
  });

  it('re-embeds only the page that changed, and replaces its old chunks', async () => {
    const { embedder, store, config } = setup();
    await ingest(config);
    embedder.texts.length = 0;
    const original = (await import('./site.js')).PAGES['/refunds'];
    site.set('/refunds', original.replace('30 days', '60 days'));
    try {
      const stats = await ingest(config);
      expect(stats).toMatchObject({ indexed: 1, unchanged: 2 });
      expect(embedder.texts.every((text) => text.startsWith('Refund policy'))).toBe(true);
      const found = await store.keywordQuery?.({ text: '60 days', topK: 5 });
      expect(found?.[0].text).toContain('60 days');
      const old = await store.keywordQuery?.({ text: '30 days', topK: 5 });
      expect(old?.some((r) => r.text.includes('30 days'))).toBe(false);
    } finally {
      site.set('/refunds', original);
    }
  });

  it('re-embeds everything with force', async () => {
    const { embedder, config } = setup();
    await ingest(config);
    const first = embedder.texts.length;
    const stats = await ingest({ ...config, force: true });
    expect(stats.indexed).toBe(3);
    expect(embedder.texts.length).toBe(first * 2);
  });

  it('prunes pages that are no longer discovered', async () => {
    const { store, config } = setup();
    await ingest(config);
    const stats = await ingest({ ...config, sources: [{ type: 'urls', urls: [`${site.url}/pricing`] }], prune: true });
    expect(stats.pruned).toBe(2);
    expect(await kv.get(manifestKeys('default').page(`${site.url}/refunds`))).toBeNull();
    expect(await kv.get(manifestKeys('default').pages)).toEqual([`${site.url}/pricing`]);
    const left = await store.query({ vector: Float32Array.from([1, 1, 0, 1]), topK: 50 });
    expect(new Set(left.map((r) => r.source.id))).toEqual(new Set([`${site.url}/pricing`]));
  });

  it('never prunes after a discovery error, since a broken sitemap would look like every page was removed', async () => {
    const { store, config } = setup();
    await ingest(config);
    const before = (await store.query({ vector: Float32Array.from([1, 1, 0, 1]), topK: 50 })).length;
    const stats = await ingest({ ...config, sources: [{ type: 'sitemap', url: `${site.url}/missing.xml` }], prune: true });
    expect(stats.pruned).toBe(0);
    expect(stats.pruneSkipped).toContain('1 error');
    expect((await store.query({ vector: Float32Array.from([1, 1, 0, 1]), topK: 50 })).length).toBe(before);
  });

  it('writes and embeds nothing in a dry run, but still counts', async () => {
    const { embedder, store, config } = setup();
    const stats = await ingest({ ...config, dryRun: true });
    expect(stats.indexed).toBe(3);
    expect(stats.chunks).toBeGreaterThan(0);
    expect(embedder.texts).toEqual([]);
    expect(await store.query({ vector: Float32Array.from([1, 1, 0, 1]), topK: 5 })).toEqual([]);
    expect(await kv.get(manifestKeys('default').meta)).toBeNull();
  });

  it('refuses an embedder that is not the one the index was built with, or that does not fit the store', async () => {
    const { config } = setup();
    await ingest(config);
    await expect(ingest({ ...config, embedder: countingEmbedder('other:model@4') })).rejects.toThrow(
      'Index "default" was built with test:counting@4, not other:model@4.'
    );
    await expect(ingest({ ...config, store: memoryVectors({ dimensions: 8 }) })).rejects.toThrow('the store holds 8');
    // A different index name is a separate index.
    await expect(ingest({ ...config, index: 'v2', embedder: countingEmbedder('other:model@4'), dryRun: true })).resolves.toBeDefined();
  });

  it('builds an index without embeddings when there is no embedder, and skips unchanged pages', async () => {
    const store = memoryVectors({ dimensions: 0 });
    const { config } = setup({ embedder: undefined, store });
    const stats = await ingest(config);
    expect(stats).toMatchObject({ indexed: 3, embedded: 0, errors: [] });
    expect(stats.chunks).toBeGreaterThan(0);
    expect(await kv.get(manifestKeys('default').meta)).toEqual({ embedder: 'none', dimensions: 0 });
    const [found] = (await store.keywordQuery?.({ text: 'refund', topK: 1 })) ?? [];
    expect(found.source.url).toBe(`${site.url}/refunds`);
    expect(await ingest(config)).toMatchObject({ indexed: 0, unchanged: 3 });
  });

  it("doesn't mix pages with and without embeddings in one index", async () => {
    const plain = setup({ embedder: undefined, store: memoryVectors({ dimensions: 0 }) });
    await ingest(plain.config);
    await expect(ingest({ ...plain.config, embedder: countingEmbedder(), store: memoryVectors({ dimensions: 4 }) })).rejects.toThrow(
      'Index "default" was built without embeddings. To add embeddings, use another name.'
    );

    const embedded = setup();
    await ingest(embedded.config);
    await expect(ingest({ ...embedded.config, embedder: undefined, store: memoryVectors({ dimensions: 0 }) })).rejects.toThrow(
      'Index "default" was built with test:counting@4. To build one without embeddings, use another name.'
    );
  });

  it('needs an embedder for a store that holds vectors, and for contextualize', async () => {
    const { config } = setup({ embedder: undefined });
    await expect(ingest(config)).rejects.toThrow('The store holds 4-dimension vectors, so this index needs an `embedder`');
    const provider = { type: 'openai' as const, apiKey: 'unused' };
    await expect(ingest({ ...config, store: memoryVectors({ dimensions: 0 }), contextualize: { provider } })).rejects.toThrow('`contextualize` needs an `embedder`');
  });

  it('counts a page that fails and carries on with the rest', async () => {
    const { config } = setup({ sources: [{ type: 'urls', urls: [`${site.url}/pricing`, `${site.url}/gone`] }] });
    const reasons: string[] = [];
    const stats = await ingest({ ...config, onEvent: (e) => e.type === 'page' && e.reason && reasons.push(e.reason) });
    expect(stats).toMatchObject({ indexed: 1, failed: 1 });
    expect(reasons).toContain('HTTP 404');
  });

  it('uses a selector for matching pages and adds custom metadata', async () => {
    const { store, config } = setup({ sources: [{ type: 'urls', urls: [`${site.url}/pricing`] }] });
    await ingest({ ...config, selectors: { '**/pricing': 'table' }, metadata: (doc) => ({ collection: 'docs', titled: !!doc.title }) });
    const all = await store.query({ vector: Float32Array.from([1, 1, 0, 1]), topK: 10, filter: { collection: 'docs' } });
    expect(all).toHaveLength(1);
    expect(all[0].text).toContain('| Team | $20 |');
    expect(all[0].text).not.toContain('Enterprise plans include SSO');
    expect(all[0].metadata).toEqual({ locale: 'en', collection: 'docs', titled: true });
  });

  it('stops at maxPages, and then never prunes', async () => {
    const { config } = setup();
    await ingest(config);
    const stats = await ingest({ ...config, maxPages: 1, prune: true });
    expect(stats.discovered).toBe(1);
    expect(stats.pruned).toBe(0);
    expect(stats.pruneSkipped).toBeDefined();
  });

  it('reads directory sources from disk without fetching', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'chatcops-ingest-'));
    writeFileSync(join(dir, 'install.md'), '---\ntitle: Install\n---\n\nRun `npm i chatcops`.');
    try {
      const { store, config } = setup({ sources: [{ type: 'directory', path: dir, baseUrl: 'https://docs.acme.test/' }] });
      const requests = site.requests.length;
      const stats = await ingest(config);
      expect(stats.indexed).toBe(1);
      expect(site.requests.length).toBe(requests);
      const [hit] = await store.query({ vector: Float32Array.from([1, 1, 0, 1]), topK: 1 });
      expect(hit).toMatchObject({ text: 'Install\n\nRun `npm i chatcops`.', source: { url: 'https://docs.acme.test/install', title: 'Install' } });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('crawls and extracts pages with exactly one page fetch per URL and reuses cached HTML', async () => {
    const pageHtml = (title: string, body: string) =>
      `<!doctype html><html><head><title>${title}</title></head><body><main><h1>${title}</h1><p>${body}</p></main></body></html>`;
    site.set('/crawl/ingest/start', pageHtml('Start', 'Start page with <a href="/crawl/ingest/a">Link A</a> and <a href="/crawl/ingest/b">Link B</a>.'));
    site.set('/crawl/ingest/a', pageHtml('Page A', 'Content for page A with valuable info.'));
    site.set('/crawl/ingest/b', pageHtml('Page B', 'Content for page B with useful details.'));
    const before = site.requests.length;
    const { config } = setup({ sources: [{ type: 'crawl', url: `${site.url}/crawl/ingest/start` }] });
    try {
      const stats = await ingest(config);
      expect(stats.indexed).toBe(3);
      const requests = site.requests.slice(before);
      // Exactly one fetch per page URL across discovery + extraction
      expect(requests.filter((r) => r === '/crawl/ingest/start')).toHaveLength(1);
      expect(requests.filter((r) => r === '/crawl/ingest/a')).toHaveLength(1);
      expect(requests.filter((r) => r === '/crawl/ingest/b')).toHaveLength(1);

      // Second run: contentHash matches, everything unchanged, 0 embeds
      const rerun = await ingest(config);
      expect(rerun.unchanged).toBe(3);
      expect(rerun.embedded).toBe(0);
    } finally {
      for (const p of ['/crawl/ingest/start', '/crawl/ingest/a', '/crawl/ingest/b']) site.remove(p);
    }
  });

  it('protects existing indexed pages from prune when discovery is partial or encounters startup errors', async () => {
    const pageHtml = (title: string, body: string) =>
      `<!doctype html><html><head><title>${title}</title></head><body><main><h1>${title}</h1><p>${body}</p></main></body></html>`;
    site.set('/crawl/prune/start', pageHtml('Start', '<a href="/crawl/prune/p1">P1</a><a href="/crawl/prune/p2">P2</a>'));
    site.set('/crawl/prune/p1', pageHtml('P1', 'Content P1'));
    site.set('/crawl/prune/p2', pageHtml('P2', 'Content P2'));

    const { config } = setup({
      sources: [{ type: 'crawl', url: `${site.url}/crawl/prune/start` }],
      prune: true,
    });

    try {
      const initial = await ingest(config);
      expect(initial.indexed).toBe(3);
      expect(initial.pruned).toBe(0);

      // Re-run with maxPages: 2, prune enabled -> partial discovery must protect p2
      const partial = await ingest({ ...config, maxPages: 2 });
      expect(partial.errors).toContain('stopped at --max-pages 2');
      expect(partial.pruned).toBe(0);
      expect(partial.pruneSkipped).toBeDefined();

      // Re-run with startup failure (e.g. start page disallowed by robots) -> must protect all indexed pages
      site.set('/robots.txt', 'User-agent: *\nDisallow: /crawl/prune/start', 'text/plain');
      const startupFail = await ingest(config);
      expect(startupFail.errors.length).toBeGreaterThan(0);
      expect(startupFail.pruned).toBe(0);
      expect(startupFail.pruneSkipped).toBeDefined();
    } finally {
      site.remove('/robots.txt');
      for (const p of ['/crawl/prune/start', '/crawl/prune/p1', '/crawl/prune/p2']) site.remove(p);
    }
  });
});
