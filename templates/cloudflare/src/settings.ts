import type { Budgets, ProviderConfig } from '@chatcops/core';

interface Settings {
  /** What the bot is told about its job. `site` is your site's address. */
  systemPrompt(site: string): string;
  /** Which model answers. Leave it out to use the default model of the service your key is from. */
  provider?: Omit<ProviderConfig, 'apiKey'>;
  /** Other sites that can show the chat, such as `http://localhost:5173` while you work on your docs. */
  otherSites: string[];
  /** How much the bot can be used. It limits what a bad day can cost. */
  budgets: Budgets;
  /** How long conversations are kept. */
  keepDays: number;
}

/** What you can change about your bot. Push a change, and Cloudflare deploys it. */
export const settings: Settings = {
  systemPrompt: (site) => `You're the assistant on ${site}. Answer visitors' questions from the pages you're given.
If the pages don't have the answer, say so instead of guessing. Keep answers short.
Answer in the language of the question. Don't start with a greeting, unless the visitor only says hello.`,

  // For a certain model, or another service with an OpenAI-compatible API:
  // provider: { type: 'openai-compatible', baseURL: 'https://openrouter.ai/api/v1', model: '...' },

  otherSites: [],

  budgets: {
    globalPerDay: { messages: 1_000, tokens: 5_000_000 },
    perIpPerDay: { messages: 100, tokens: 500_000 },
  },

  keepDays: 30,
};
