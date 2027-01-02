import { indexFileRetriever, memoryStorage, retrieverKnowledge, toIndexFile, type AIProvider, type Logger, type ProviderEvent, type ProviderStepParams } from '@chatcops/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatCopsServerConfig } from '../src/config.js';
import { createChatHandler } from '../src/handler.js';

const url = 'https://example.test/refunds';
const file = toIndexFile([
  { id: 'refunds', text: 'Refunds go back to your card within 14 days.', vector: new Float32Array(0), source: { id: url, url, title: 'Refund policy' }, metadata: { locale: 'en' } },
]);
const GERMAN = 'Wie bekomme ich mein Geld zurück?';

type Behavior = (params: ProviderStepParams) => AsyncGenerator<ProviderEvent>;

const says = (text: string, usage = { inputTokens: 100, outputTokens: 10 }): Behavior =>
  async function* () {
    yield { type: 'text-delta', delta: text };
    yield { type: 'finish', reason: 'stop', usage, parts: [{ type: 'text', text }] };
  };

/** A provider that writes search words one way and replies another. */
function bot(words: Behavior, reply: Behavior = says('You get it back within 14 days [1].', { inputTokens: 1_000, outputTokens: 100 })) {
  const wordCalls: ProviderStepParams[] = [];
  const replies: ProviderStepParams[] = [];
  const provider: AIProvider = {
    name: 'test',
    step(params) {
      const forWords = params.systemPrompt.includes('search words');
      (forWords ? wordCalls : replies).push(params);
      return (forWords ? words : reply)(params);
    },
  };
  return { provider, wordCalls, replies };
}

const logger = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }) satisfies Logger;

function serve(provider: AIProvider, config: Partial<ChatCopsServerConfig> = {}) {
  const log = logger();
  const handler = createChatHandler({
    allowAnonymous: true,
    provider,
    systemPrompt: 'Be brief.',
    knowledge: [retrieverKnowledge(indexFileRetriever({ read: async () => file }))],
    exposeUsage: true,
    logger: log,
    ...config,
  });
  let n = 0;
  const say = async (message: string, options: { conversationId?: string; signal?: AbortSignal } = {}) => {
    const start = await handler.startChat({ conversationId: options.conversationId ?? `c${++n}`, message, protocol: 1 }, '203.0.113.7', { signal: options.signal });
    if (!start.ok) throw new Error('refused');
    const parts = [];
    for await (const part of start.parts) parts.push(part);
    return parts;
  };
  return { say, log };
}

afterEach(() => void vi.useRealTimers());

describe('search words in a reply', () => {
  it('finds and cites a page for a question in another language, on one model', async () => {
    const { provider, wordCalls, replies } = bot(says('refund money back card'));
    const parts = await serve(provider).say(GERMAN);
    expect(parts).toContainEqual(expect.objectContaining({ type: 'source', url }));
    expect(replies[0].systemContext).toContain('Refunds go back to your card');
    // The question goes by itself: not the conversation, the bot's instructions or its tools.
    expect(wordCalls).toHaveLength(1);
    expect(wordCalls[0].messages.map((message) => message.content)).toEqual([GERMAN]);
    expect(wordCalls[0].systemPrompt).not.toContain('Be brief.');
    expect(wordCalls[0].tools).toBeUndefined();
    // And nobody sees the words.
    expect(JSON.stringify(parts)).not.toContain('refund money back card');
    // What they used is part of what the reply used.
    expect(parts.at(-1)).toMatchObject({ type: 'finish', reason: 'stop', usage: { inputTokens: 1_100, outputTokens: 110 } });
  });

  it('makes no extra request for a question the pages answer in its own words', async () => {
    const { provider, wordCalls } = bot(says('unused'));
    await serve(provider).say('When is a refund back on my card?');
    expect(wordCalls).toHaveLength(0);
  });

  it('charges the tokens to the budgets', async () => {
    const { provider } = bot(says('refund', { inputTokens: 300, outputTokens: 100 }));
    const storage = memoryStorage();
    await serve(provider, { storage, budgets: { globalPerDay: { tokens: 100_000 } } }).say(GERMAN);
    const day = Math.floor(Date.now() / 86_400_000);
    expect((await storage.counters?.get(`budget:g:${day}:tokens`))?.value).toBe(1_500);
  });

  it("counts as no reply, and isn't made once the replies are used up", async () => {
    const { provider, wordCalls, replies } = bot(says('refund'));
    const { say } = serve(provider, { budgets: { globalPerDay: { messages: 2 } } });
    for (let i = 0; i < 2; i++) expect((await say(GERMAN)).at(-1)).toMatchObject({ reason: 'stop' });
    for (let i = 0; i < 3; i++) expect(await say(GERMAN)).toContainEqual(expect.objectContaining({ type: 'error', code: 'budget_exceeded', scope: 'global' }));
    expect(replies).toHaveLength(2);
    expect(wordCalls).toHaveLength(2);
  });

  it("isn't made once the tokens are used up", async () => {
    const { provider, wordCalls } = bot(says('refund', { inputTokens: 5_000, outputTokens: 0 }));
    const { say } = serve(provider, { budgets: { globalPerDay: { tokens: 5_000 } } });
    await say(GERMAN);
    await say(GERMAN);
    expect(wordCalls).toHaveLength(1);
  });

  it('replies anyway when the model refuses or fails, and charges nothing for it', async () => {
    const { provider, replies } = bot(async function* () {
      throw new Error('overloaded');
    });
    const storage = memoryStorage();
    const { say, log } = serve(provider, { storage, budgets: { globalPerDay: { tokens: 100_000 } } });
    const parts = await say(GERMAN);
    expect(parts.at(-1)).toMatchObject({ reason: 'stop', usage: { inputTokens: 1_000, outputTokens: 100 } });
    expect(replies).toHaveLength(1);
    expect(log.warn).toHaveBeenCalledWith('model_question_failed', expect.stringContaining("couldn't suggest search words"), expect.anything());
    const day = Math.floor(Date.now() / 86_400_000);
    expect((await storage.counters?.get(`budget:g:${day}:tokens`))?.value).toBe(1_100);
  });

  it('stops waiting after four seconds, and charges what was sent', async () => {
    const waiting: Behavior = async function* ({ signal }) {
      yield { type: 'reasoning-delta', delta: 'hmm' };
      await new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true }));
    };
    const { provider } = bot(waiting);
    const { say, log } = serve(provider);
    const began = Date.now();
    const parts = await say(GERMAN);
    expect(Date.now() - began).toBeGreaterThan(3_900);
    expect(Date.now() - began).toBeLessThan(6_000);
    expect(log.warn).toHaveBeenCalledWith('model_question_failed', expect.stringContaining('more than 4 seconds'), expect.anything());
    const finish = parts.at(-1);
    expect(finish).toMatchObject({ reason: 'stop' });
    expect(finish?.type === 'finish' && finish.usage && finish.usage.inputTokens).toBeGreaterThan(1_000);
  }, 10_000);

  it('stops at once when the visitor leaves', async () => {
    const leave = new AbortController();
    const { provider, replies } = bot(async function* ({ signal }) {
      setTimeout(() => leave.abort(), 20);
      await new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true }));
    });
    const { say, log } = serve(provider);
    const began = Date.now();
    const parts = await say(GERMAN, { signal: leave.signal });
    expect(Date.now() - began).toBeLessThan(1_000);
    expect(parts.at(-1)).toMatchObject({ type: 'finish', reason: 'aborted' });
    expect(replies).toHaveLength(0);
    expect(log.warn).not.toHaveBeenCalledWith('model_question_failed', expect.anything(), expect.anything());
  });

  it('works without budgets, and for a provider that can only chat', async () => {
    const { provider, wordCalls } = bot(says('refund'));
    await serve(provider, { budgets: false }).say(GERMAN);
    expect(wordCalls).toHaveLength(1);

    const chat = vi.fn(async function* () {
      yield 'Hello';
    });
    expect((await serve({ name: 'old', chat }).say(GERMAN)).at(-1)).toMatchObject({ reason: 'stop' });
    expect(chat).toHaveBeenCalledOnce();
  });
});
