import { describe, expect, it } from 'vitest';
import { runTurn } from '../../src/agent/run-turn.js';
import { createBudgetGuard } from '../../src/limits/budget.js';
import type { WirePart } from '../../src/protocol/v1.js';
import type { AIProvider, ProviderEvent } from '../../src/providers/types.js';
import type { CounterStore } from '../../src/storage/types.js';
import { memoryStorage } from '../../src/storage/memory.js';
import { scriptedProvider, textStep, toolStep } from '../../src/testing/provider.js';
import type { ChatMessage, TokenUsage } from '../../src/types.js';

// Every way a reply can end has to be charged. A visitor who leaves before the
// provider reports usage still cost money.

const context = { conversationId: 'c1', ip: '1.2.3.4' };
const TOKENS = 'budget:c:c1:tokens';
const question: ChatMessage = { id: 'u1', role: 'user', content: 'x'.repeat(3_500), timestamp: 0 };
const base = { messages: [question], systemPrompt: 's'.repeat(700), conversationId: 'c1' };
// 3,500 characters are about 1,000 tokens, and 700 about 200.
const INPUT = 1_200;

function setup(limits = { perConversation: { tokens: 1_000_000 } }) {
  const counters = memoryStorage().counters as CounterStore;
  const guard = createBudgetGuard(counters, limits);
  return { counters, guard, used: async () => (await counters.get(TOKENS))?.value ?? 0 };
}

/** Streams some text, then waits until it's aborted, and never reports usage. */
function stalls(text: string): AIProvider {
  return {
    name: 'stalls',
    async *step({ signal }): AsyncGenerator<ProviderEvent> {
      yield { type: 'text-delta', delta: text };
      signal?.throwIfAborted();
      await new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true }));
    },
  };
}

async function drain(turn: AsyncGenerator<WirePart, unknown>, onPart?: (part: WirePart) => void) {
  for (let next = await turn.next(); !next.done; next = await turn.next()) onPart?.(next.value);
}

describe('charging a reply that ends early', () => {
  it('charges the input and what was written when the visitor leaves mid-reply', async () => {
    const { guard, used } = setup();
    const controller = new AbortController();
    const turn = runTurn({ ...base, provider: stalls('y'.repeat(350)), signal: controller.signal, budget: { guard, context } });
    await drain(turn, (part) => part.type === 'text-delta' && controller.abort());
    expect(await used()).toBeGreaterThanOrEqual(INPUT + 100);
    expect(await used()).toBeLessThan(INPUT + 150);
  });

  it('charges it when the caller stops reading instead of aborting', async () => {
    const { guard, used } = setup();
    const turn = runTurn({ ...base, provider: stalls('y'.repeat(350)), budget: { guard, context } });
    for await (const part of turn) if (part.type === 'text-delta') break;
    expect(await used()).toBeGreaterThanOrEqual(INPUT + 100);
  });

  it('charges the input when the visitor leaves before the first word', async () => {
    const { guard, used } = setup();
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 10);
    await drain(runTurn({ ...base, provider: scriptedProvider(['hang']), signal: controller.signal, budget: { guard, context } }));
    expect(await used()).toBeGreaterThanOrEqual(INPUT);
  });

  it('stops the next reply once replies cut short have used the budget', async () => {
    const { guard } = setup({ perConversation: { tokens: 2_000 } });
    for (let i = 0; i < 2; i += 1) {
      const turn = runTurn({ ...base, provider: stalls('hi'), budget: { guard, context } });
      for await (const part of turn) if (part.type === 'text-delta') break;
    }
    const provider = scriptedProvider([textStep('never')]);
    const parts: WirePart[] = [];
    await drain(runTurn({ ...base, provider, budget: { guard, context } }), (part) => parts.push(part));
    expect(provider.calls).toHaveLength(0);
    expect(parts).toContainEqual({ type: 'error', code: 'budget_exceeded', retryable: false, scope: 'conversation' });
  });

  it('counts requests that are still running, so a burst cannot all pass', async () => {
    const { guard } = setup({ perConversation: { tokens: 2_000 } });
    const running = [0, 1].map(async () => {
      const turn = runTurn({ ...base, provider: stalls('hi'), budget: { guard, context } });
      while ((await turn.next()).value?.type !== 'text-delta');
      return turn;
    });
    const turns = await Promise.all(running);
    await expect(guard.before(context, 1)).rejects.toMatchObject({ scope: 'conversation' });
    await Promise.all(turns.map((turn) => turn.return(undefined as never)));
  });

  it('charges the dollar cap for a reply cut short', async () => {
    const counters = memoryStorage().counters as CounterStore;
    const price = (usage: TokenUsage) => (usage.inputTokens * 1 + usage.outputTokens * 5) / 1_000_000;
    const guard = createBudgetGuard(counters, { globalPerDay: { usd: 0.001 }, price });
    const turn = runTurn({ ...base, provider: stalls('hi'), budget: { guard, context } });
    for await (const part of turn) if (part.type === 'text-delta') break;
    await expect(guard.before({ conversationId: 'someone-else' }, 1)).rejects.toMatchObject({ scope: 'global' });
  });
});

describe('charging a reply that finishes', () => {
  it('ends on exactly what the provider reported, above or below the estimate', async () => {
    for (const usage of [{ inputTokens: 40, outputTokens: 2 }, { inputTokens: 9_000, outputTokens: 500 }]) {
      const { guard, used } = setup();
      await drain(runTurn({ ...base, provider: scriptedProvider([textStep('ok', { usage })]), budget: { guard, context } }));
      expect(await used()).toBe(usage.inputTokens + usage.outputTokens);
    }
  });

  it('charges every step of a reply that uses tools', async () => {
    const { guard, used } = setup();
    const provider = scriptedProvider([
      toolStep([{ name: 'missing' }], { usage: { inputTokens: 100, outputTokens: 10 } }),
      textStep('done', { usage: { inputTokens: 200, outputTokens: 20 } }),
    ]);
    await drain(runTurn({ ...base, provider, budget: { guard, context } }));
    expect(await used()).toBe(330);
  });

  it('charges an estimate when the server reports no usage', async () => {
    const { guard, used } = setup();
    const provider = scriptedProvider([textStep('y'.repeat(350), { usage: { inputTokens: 0, outputTokens: 0 } })]);
    await drain(runTurn({ ...base, provider, budget: { guard, context } }));
    expect(await used()).toBeGreaterThanOrEqual(INPUT + 100);
  });

  it('gives the estimate back when the provider refuses the request', async () => {
    const { guard, used } = setup();
    const provider = scriptedProvider([new Error('429 Too Many Requests')]);
    await drain(runTurn({ ...base, provider, budget: { guard, context } }));
    expect(await used()).toBe(0);
  });

  it('settles on the day it started, not the day it ended', async () => {
    let now = Date.UTC(2026, 11, 30, 23, 59, 59);
    const counters = memoryStorage().counters as CounterStore;
    const guard = createBudgetGuard(counters, { globalPerDay: { tokens: 1_000_000 } }, { now: () => now });
    const { settle } = await guard.before(context, 1, { inputTokens: 5_000, outputTokens: 0 });
    const day = Math.floor(now / 86_400_000);
    now += 2_000;
    await settle?.({ inputTokens: 100, outputTokens: 10 });
    await settle?.({ inputTokens: 100, outputTokens: 10 });
    expect((await counters.get(`budget:g:${day}:tokens`))?.value).toBe(110);
    expect(await counters.get(`budget:g:${day + 1}:tokens`)).toBeNull();
  });
});
