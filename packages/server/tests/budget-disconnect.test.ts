import { memoryStorage } from '@chatcops/core';
import type { AIProvider, ProviderEvent } from '@chatcops/core';
import { describe, expect, it, vi } from 'vitest';
import { chatcopsCloudflareHandler } from '../src/adapters/cloudflare.js';
import { chatcopsVercelHandler } from '../src/adapters/vercel.js';
import { createChatHandler } from '../src/handler.js';

// Streams one piece of text, then waits until the request is aborted. It never
// reports usage, like a real provider whose stream is cut off.
function stalls(): AIProvider {
  return {
    name: 'stalls',
    async *step({ signal }): AsyncGenerator<ProviderEvent> {
      yield { type: 'text-delta', delta: 'First words' };
      await new Promise((_, reject) => {
        if (signal?.aborted) return reject(signal.reason);
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        setTimeout(() => reject(new Error('never aborted')), 2_000).unref();
      });
    },
  };
}

const message = 'x'.repeat(3_500);
const post = (ip: string) =>
  new Request('https://bot.example/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
    body: JSON.stringify({ conversationId: crypto.randomUUID(), message, protocol: 1 }),
  });

const config = (budget: number) => ({
  allowAnonymous: true,
  provider: stalls(),
  systemPrompt: 'Test',
  storage: memoryStorage(),
  budgets: { perIpPerDay: { tokens: budget } },
  clientIp: (request: Request) => request.headers.get('cf-connecting-ip'),
});

/** Reads until the first words arrive, then leaves. */
async function leaveEarly(response: Response): Promise<string> {
  const reader = response.body!.getReader();
  let text = '';
  while (!text.includes('First words') && !text.includes('budget_exceeded')) {
    const { value, done } = await reader.read();
    if (done) break;
    text += new TextDecoder().decode(value);
  }
  await reader.cancel();
  return text;
}

describe('budgets when the visitor leaves mid-reply', () => {
  it.each([
    ['Vercel', chatcopsVercelHandler],
    ['Cloudflare', chatcopsCloudflareHandler],
  ])('%s: replies cut short use up the budget', async (_, adapter) => {
    const handler = adapter(config(2_000)) as (request: Request) => Promise<Response>;
    const seen: string[] = [];
    for (let i = 0; i < 3; i += 1) seen.push(await leaveEarly(await handler(post('203.0.113.7'))));
    expect(seen[0]).toContain('First words');
    expect(seen[2]).toContain('budget_exceeded');
  });

  it('counts a new address from the same IPv6 network as the same visitor', async () => {
    const handler = chatcopsVercelHandler(config(2_000));
    const seen: string[] = [];
    for (let i = 1; i <= 3; i += 1) seen.push(await leaveEarly(await handler(post(`2001:db8:0:1::${i}`))));
    expect(seen[2]).toContain('budget_exceeded');
    expect(await leaveEarly(await handler(post('2001:db8:0:2::1')))).toContain('First words');
  });

  it('ends the reply when the caller stops reading its parts', async () => {
    const storage = memoryStorage();
    const { startChat } = createChatHandler({ ...config(1_000_000), storage });
    const start = await startChat({ conversationId: 'c1', message }, '203.0.113.7');
    if (!start.ok) throw new Error('refused');
    for await (const part of start.parts) if (part.type === 'text-delta') break;
    const day = Math.floor(Date.now() / 86_400_000);
    await vi.waitFor(async () => {
      expect((await storage.counters!.get(`budget:ip:203.0.113.7:${day}:tokens`))?.value).toBeGreaterThan(1_000);
    });
  });
});
