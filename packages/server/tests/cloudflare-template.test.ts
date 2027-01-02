import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { Miniflare, Response as WorkerResponse } from 'miniflare';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// templates/cloudflare in workerd, with this workspace's packages instead of npm's.

const repo = resolve(__dirname, '../../..');
const SITE = 'https://docs.test/guide/';
const origin = 'https://docs.test';

const index = (price: string, url = '/guide/pricing#team') =>
  JSON.stringify({ version: 1, embedder: null, dimensions: 0, chunks: [{ id: 'a', text: `The Team plan costs ${price} per month.`, source: { id: 'a', title: 'Pricing', url } }] });

/** What the docs site answers, by ETag so an unchanged file isn't sent again. */
let site: { body: string; status?: number } | undefined;
let sent: number[] = [];
let asked: string[] = [];
let outdir: string;
let data: string;
let mf: Miniflare | undefined;

beforeAll(async () => {
  outdir = mkdtempSync(join(tmpdir(), 'chatcops-template-'));
  await build({
    entryPoints: [join(repo, 'templates/cloudflare/src/index.ts')],
    nodePaths: [join(repo, 'website/node_modules')],
    outdir,
    entryNames: 'worker',
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    conditions: ['workerd', 'worker', 'import'],
    external: ['node:*', 'cloudflare:*'],
    logLevel: 'error',
    plugins: [
      {
        // A day takes 300 ms and five minutes take 200 ms.
        name: 'short-days',
        setup: ({ onLoad }) =>
          onLoad({ filter: /templates.cloudflare.src.(index|settings)\.ts$/ }, ({ path }) => {
            const source = readFileSync(path, 'utf8');
            const contents = source.replace('24 * 60 * 60 * 1000', '300').replace('5 * 60_000', '200').replace('keepDays: 30', 'keepDays: 5');
            expect(contents).not.toBe(source);
            return { contents, loader: 'ts' };
          }),
      },
    ],
  });
});
beforeEach(() => {
  data = mkdtempSync(join(tmpdir(), 'chatcops-template-data-'));
  site = { body: index('$20') };
  sent = [];
  asked = [];
});
afterEach(async () => {
  await mf?.dispose();
  mf = undefined;
  rmSync(data, { recursive: true, force: true });
});
afterAll(() => rmSync(outdir, { recursive: true, force: true }));

/** Starts the bot. Again with the same data, it's a bot that was asleep. */
async function start(bindings: Record<string, string> = { SITE_URL: SITE, API_KEY: 'sk-test' }): Promise<string> {
  await mf?.dispose();
  mf = new Miniflare({
    compatibilityDate: '2026-07-30',
    compatibilityFlags: ['nodejs_compat', 'global_fetch_strictly_public'],
    modules: readdirSync(outdir)
      .sort((a, b) => Number(b.startsWith('worker')) - Number(a.startsWith('worker')))
      .map((name) => ({ type: 'ESModule' as const, path: join(outdir, name), contents: readFileSync(join(outdir, name), 'utf8') })),
    modulesRoot: outdir,
    bindings,
    d1Databases: ['DB'],
    d1Persist: join(data, 'd1'),
    durableObjects: { BOT: { className: 'Bot', useSQLite: true } },
    durableObjectsPersist: join(data, 'do'),
    outboundService: async (request: { url: string; headers: { get(name: string): string | null }; text(): Promise<string> }) => {
      if (request.url === `${SITE}chatcops-index.json`) {
        if (!site) throw new Error('the site is down');
        const etag = `"${createHash('sha1').update(site.body).digest('hex')}"`;
        const status = request.headers.get('if-none-match') === etag ? 304 : (site.status ?? 200);
        sent.push(status);
        return new WorkerResponse(status === 304 ? null : site.body, { status, headers: { etag } });
      }
      const body = await request.text();
      asked.push(body);
      const price = /costs (\$\d+)/.exec(body)?.[1] ?? 'something';
      const chunks = [{ delta: { role: 'assistant', content: `It costs ${price} [1].` } }, { delta: {}, finish_reason: 'stop' }];
      const events = chunks.map((choice) => `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, ...choice }] })}\n\n`);
      return new WorkerResponse(events.join(''), { headers: { 'content-type': 'text/event-stream' } });
    },
  });
  return (await mf.ready).origin;
}

const headersFrom = (from: string) => ({ 'content-type': 'application/json', origin: from });

async function session(bot: string, conversationId: string, from = origin): Promise<Response> {
  return fetch(`${bot}/chat/session`, { method: 'POST', headers: headersFrom(from), body: JSON.stringify({ conversationId }) });
}

async function ask(bot: string, conversationId: string, token?: string): Promise<string> {
  token ??= ((await (await session(bot, conversationId)).json()) as { token: string }).token;
  const reply = await fetch(`${bot}/chat`, {
    method: 'POST',
    headers: { ...headersFrom(origin), authorization: `Bearer ${token}` },
    body: JSON.stringify({ protocol: 1, conversationId, message: 'How much is the Team plan?' }),
  });
  return `${reply.status} ${await reply.text()}`;
}

const text = async (bot: string) => (await fetch(bot)).text();

describe('the Cloudflare template', () => {
  it('answers from the index on the site, with links that work', async () => {
    const bot = await start();
    const page = await text(bot);
    expect(page).toContain('Your bot for docs.test is running');
    expect(page).toContain('The key is set, for OpenAI.');
    expect(page).toContain('The bot knows 1 page,');
    expect(page).toContain(`data-api-url=&quot;${bot}/chat&quot;`);
    expect(page).not.toContain('sk-test');

    const reply = await ask(bot, 'c-1');
    expect(reply).toContain('costs $20');
    // The index has links without the domain.
    expect(reply).toContain('"url":"https://docs.test/guide/pricing#team"');
    expect(asked[0]).toContain("You're the assistant on docs.test");
    // The page read the file, and the question only checked that it's the same.
    expect(sent).toEqual([200, 304]);
  });

  it('follows the site, and keeps the last copy when the site is down or broken', async () => {
    let bot = await start();
    expect(await ask(bot, 'c-1')).toContain('costs $20');
    site = { body: index('$25') };
    await vi.waitFor(async () => expect(await ask(bot, 'c-2')).toContain('costs $25'), { timeout: 5_000, interval: 250 });

    // Many sites answer with a page when a file is gone, and a newer plugin may write a file this bot can't read.
    for (const body of ['<!doctype html><h1>Not found</h1>', index('$99').replace('"version":1', '"version":2'), index('$99').replace('"text"', '"words"')]) {
      site = { body };
      await new Promise((done) => setTimeout(done, 300));
      expect(await ask(bot, `c-${body.length}`)).toContain('costs $25');
    }

    site = undefined;
    bot = await start();
    expect(await ask(bot, 'c-4')).toContain('costs $25');
    expect(await text(bot)).toContain("so it uses the copy it has");
  });

  it('keeps an index that is larger than one stored value, and nothing of it once it is smaller', async () => {
    const file = JSON.parse(index('$30'));
    file.chunks.push({ id: 'b', text: 'é€ '.repeat(400_000), source: { id: 'b', url: '/guide/other' } });
    site = { body: JSON.stringify(file) };
    let bot = await start();
    expect(await ask(bot, 'c-1')).toContain('costs $30');
    site = undefined;
    bot = await start();
    expect(await ask(bot, 'c-2')).toContain('costs $30');
    site = { body: index('$31') };
    await vi.waitFor(async () => expect(await ask(bot, 'c-3')).toContain('costs $31'), { timeout: 5_000, interval: 250 });
    site = undefined;
    bot = await start();
    expect(await ask(bot, 'c-4')).toContain('costs $31');
  });

  it('only works on your site and its own page', async () => {
    const bot = await start();
    expect((await session(bot, 'c-1')).status).toBe(200);
    expect((await session(bot, 'c-2', bot)).status).toBe(200);
    expect((await session(bot, 'c-3', 'https://other.test')).status).toBe(403);
    expect(await ask(bot, 'c-4', 'made-up')).toMatch(/^401 /);
    expect((await fetch(`${bot}/other`)).status).toBe(404);
  });

  it('keeps its session secret, so a visitor can go on after it slept', async () => {
    let bot = await start();
    const { token } = (await (await session(bot, 'c-1')).json()) as { token: string };
    bot = await start();
    expect(await ask(bot, 'c-1', token)).toMatch(/^200 /);
  });

  it('deletes old conversations', async () => {
    const bot = await start();
    await ask(bot, 'c-1');
    const db = await (mf as Miniflare).getD1Database('DB');
    const count = async () => (await db.prepare('SELECT COUNT(*) AS n FROM chatcops_conversations').first<{ n: number }>())?.n;
    expect(await count()).toBe(1);
    await vi.waitFor(async () => expect(await count()).toBe(0), { timeout: 8_000, interval: 250 });
  }, 15_000);

  it.each([
    ['the address', { SITE_URL: 'https://docs.example.com', API_KEY: 'sk-test' }, 'Set <code>SITE_URL</code>'],
    ['the key', { SITE_URL: SITE }, 'Add your API key'],
    ['which service the key is for', { SITE_URL: SITE, API_KEY: 'abc' }, "This key isn't from OpenAI, Anthropic or Google"],
  ])('says when it needs %s', async (_what, bindings, expected) => {
    const bot = await start(bindings as Record<string, string>);
    const page = await text(bot);
    expect(page).toContain('Your bot is almost ready');
    expect(page).toContain(expected);
    expect(page).not.toContain('data-api-url');
    if (!('SITE_URL' in bindings) || bindings.SITE_URL === SITE) expect((await session(bot, 'c-1')).status).toBe(503);
  });

  it.each([
    ['is missing', { body: 'gone', status: 404 }, 'it answered HTTP 404'],
    ['is a page', { body: '<!doctype html>' }, "it isn't an index file"],
    ['has embeddings', { body: JSON.stringify({ ...JSON.parse(index('$20')), embedder: 'openai:x', dimensions: 3 }) }, 'it was built with embeddings'],
  ])('says so when the index %s', async (_what, answer, expected) => {
    site = answer;
    const page = await text(await start());
    expect(page).toContain(`There's no index at <a href="${SITE}chatcops-index.json">`);
    expect(page).toContain(expected);
  });
});
