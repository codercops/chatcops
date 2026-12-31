import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { Miniflare, Response as WorkerResponse } from 'miniflare';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

// Runs the handler in workerd, the runtime behind Cloudflare Workers. There, work
// a request started stops when that request ends, so nothing a later visitor
// needs can hang on it. The provider's code is a separate module here, as it is
// in a Vite or Astro build, so loading it is real asynchronous work.

const WORKER = `
import { chatcopsCloudflareHandler } from '@chatcops/server/cloudflare';
import { indexFileRetriever, retrieverKnowledge } from '@chatcops/core';
import { cloudflareStorage } from '@chatcops/store-cloudflare';
let handler;
export default {
  fetch(request, env, ctx) {
    handler ??= chatcopsCloudflareHandler({
      provider: { type: 'openai-compatible', baseURL: 'https://model.test/v1', apiKey: 'test', model: 'test' },
      systemPrompt: 'Be brief.',
      knowledge: [retrieverKnowledge(indexFileRetriever({ read: async () => (await fetch('https://files.test/index.json')).text() }))],
      allowedOrigins: ['*'],
      sessionSecrets: ['a secret that is long enough for the test'],
      storage: cloudflareStorage({ d1: env.DB }),
      budgets: false,
    });
    return handler(request, env, ctx);
  },
};`;

const SSE = [
  { choices: [{ index: 0, delta: { role: 'assistant', content: 'Hello.' }, finish_reason: null }] },
  { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
]
  .map((chunk) => `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 0, model: 'test', ...chunk })}\n\n`)
  .join('');

const INDEX = JSON.stringify({ version: 1, embedder: null, dimensions: 0, chunks: [{ id: 'a', text: 'Hi there', source: { id: 'a', url: 'https://shop.example/a' } }] });

let outdir: string;
let mf: Miniflare | undefined;
/** What the Worker asked the model, oldest first. */
let asked: string[] = [];
/** Called when the Worker asks the model something. */
let onAsked = () => {};

beforeAll(async () => {
  outdir = mkdtempSync(join(tmpdir(), 'chatcops-worker-'));
  await build({
    stdin: { contents: WORKER, resolveDir: resolve(__dirname, '../../..', 'website'), loader: 'js' },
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
  });
});
afterEach(async () => {
  await mf?.dispose();
  mf = undefined;
  asked = [];
  onAsked = () => {};
});
afterAll(() => rmSync(outdir, { recursive: true, force: true }));

/** A Worker that hasn't answered anything yet. */
async function freshWorker(): Promise<(init: RequestInit, path?: string) => Promise<Response>> {
  mf = new Miniflare({
    compatibilityDate: '2026-07-30',
    compatibilityFlags: ['nodejs_compat'],
    modules: readdirSync(outdir)
      .sort((a, b) => Number(b.startsWith('worker')) - Number(a.startsWith('worker')))
      .map((name) => ({ type: 'ESModule' as const, path: join(outdir, name), contents: readFileSync(join(outdir, name), 'utf8') })),
    modulesRoot: outdir,
    d1Databases: ['DB'],
    outboundService: async (request: { url: string; text(): Promise<string> }) => {
      if (request.url.startsWith('https://model.test/')) {
        asked.push(await request.text());
        onAsked();
        await new Promise((done) => setTimeout(done, 20));
        return new WorkerResponse(SSE, { headers: { 'content-type': 'text/event-stream' } });
      }
      await new Promise((done) => setTimeout(done, 100));
      return new WorkerResponse(INDEX);
    },
  });
  const url = await mf.ready;
  return (init, path = '') => fetch(new URL(`/chat${path}`, url), { signal: AbortSignal.timeout(5000), ...init });
}

const json = { 'content-type': 'application/json', origin: 'https://shop.example' };

async function chat(send: Awaited<ReturnType<typeof freshWorker>>, conversationId: string, message = 'Hi'): Promise<string> {
  const session = await send({ method: 'POST', headers: json, body: JSON.stringify({ conversationId }) }, '/session');
  const { token } = (await session.json()) as { token: string };
  const reply = await send({ method: 'POST', headers: { ...json, authorization: `Bearer ${token}` }, body: JSON.stringify({ protocol: 1, conversationId, message }) });
  return `${reply.status} ${await reply.text()}`;
}

describe('on Cloudflare Workers', () => {
  it('answers when the first request was a CORS preflight, which ends before setup is done', async () => {
    const send = await freshWorker();
    const preflight = await send({ method: 'OPTIONS', headers: { origin: json.origin, 'access-control-request-method': 'POST' } });
    expect(preflight.status).toBe(204);
    for (const reply of await Promise.all(['a', 'b', 'c'].map((id) => chat(send, id)))) {
      expect(reply).toMatch(/^200 /);
      expect(reply).toContain('Hello.');
    }
  });

  it.each([2, 60])('answers when the first visitor left after %i ms', async (ms) => {
    const send = await freshWorker();
    await chat((init, path) => send({ ...init, signal: AbortSignal.timeout(ms) }, path), 'gone').catch(() => {});
    expect(await chat(send, 'next')).toContain('Hello.');
  });

  it('asks the model for search words, also after a visitor left in the middle of that', async () => {
    const send = await freshWorker();
    const leave = new AbortController();
    onAsked = () => leave.abort();
    await chat((init, path) => send({ ...init, ...(path ? {} : { signal: leave.signal }) }, path), 'gone', 'Wo ist mein Paket geblieben?').catch(() => {});
    expect(leave.signal.aborted).toBe(true);

    const question = 'Wie bekomme ich mein Geld zurück?';
    expect(await chat(send, 'next', question)).toContain('Hello.');
    // What the visitor who left asked can still come in.
    const forNext = asked.filter((body) => body.includes(question));
    expect(forNext).toHaveLength(2);
    expect(forNext[0]).toContain('search words');
    expect(forNext[1]).toContain('Be brief.');
  });
});
