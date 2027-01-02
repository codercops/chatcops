import { DurableObject } from 'cloudflare:workers';
import { indexFileRetriever, retrieverKnowledge, type ProviderConfig } from '@chatcops/core';
import { chatcopsCloudflareHandler } from '@chatcops/server/cloudflare';
import { cloudflareStorage } from '@chatcops/store-cloudflare';
import { page } from './page';
import { settings } from './settings';
import { SiteIndex } from './site-index';

interface Env {
  SITE_URL: string;
  API_KEY?: string;
  DB: D1Database;
  BOT: DurableObjectNamespace<Bot>;
}

type Chat = ReturnType<typeof chatcopsCloudflareHandler>;

const DAY_MS = 24 * 60 * 60 * 1000;

export default {
  fetch: (request, env) => env.BOT.get(env.BOT.idFromName('bot')).fetch(request),
} satisfies ExportedHandler<Env>;

/**
 * The bot. There's one of it for all visitors, so the index is loaded once and
 * stays in memory. On the Workers Free plan it also gets 30 seconds of CPU time
 * per request, where a Worker alone gets 10 ms, less than loading an index takes.
 */
export class Bot extends DurableObject<Env> {
  private readonly site = siteAddress(this.env.SITE_URL);
  private readonly index = this.site && new SiteIndex(this.site, this.ctx.storage);
  private readonly storage = cloudflareStorage({ d1: this.env.DB });
  private readonly provider = providerFor(this.env.API_KEY?.trim());
  private readonly knowledge =
    this.index && retrieverKnowledge(indexFileRetriever({ read: () => (this.index as SiteIndex).read(), refreshMs: 5 * 60_000 }), { topK: 5 });
  private readonly chats = new Map<string, Chat>();
  private sessionSecret = '';

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      // Signs the visitors' sessions. Made once, and never leaves this object.
      this.sessionSecret = (await ctx.storage.get<string>('sessionSecret')) ?? '';
      if (!this.sessionSecret) {
        this.sessionSecret = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
        await ctx.storage.put('sessionSecret', this.sessionSecret);
      }
      if ((await ctx.storage.getAlarm()) === null) await ctx.storage.setAlarm(Date.now() + DAY_MS);
    });
  }

  async fetch(request: Request): Promise<Response> {
    const { pathname, origin } = new URL(request.url);
    if (pathname === '/chat' || pathname.startsWith('/chat/')) {
      const chat = this.chatFor(origin);
      return chat ? chat(request, undefined, this.ctx) : new Response("The bot isn't set up yet. Its own page says what's missing.", { status: 503 });
    }
    if (pathname !== '/') return new Response('Not found', { status: 404 });
    await this.readForPage();
    return page({ site: this.site, bot: origin, hasKey: !!this.env.API_KEY?.trim(), provider: this.provider?.type, index: this.index });
  }

  /** Once a day: deletes old conversations. */
  async alarm(): Promise<void> {
    await this.ctx.storage.setAlarm(Date.now() + DAY_MS);
    await this.storage.conversations.purge?.(Date.now() - settings.keepDays * DAY_MS);
  }

  /** The chat, for the address this bot is reached at. Undefined while the site or the key is missing. */
  private chatFor(origin: string): Chat | undefined {
    if (!this.site || !this.knowledge || !this.provider) return undefined;
    let chat = this.chats.get(origin);
    if (!chat) {
      chat = chatcopsCloudflareHandler({
        provider: this.provider,
        systemPrompt: settings.systemPrompt(this.site.host),
        knowledge: [this.knowledge],
        // Your site, and the bot's own page to try it on.
        allowedOrigins: [this.site.origin, origin, ...settings.otherSites],
        sessionSecrets: [this.sessionSecret],
        storage: this.storage,
        rateLimit: { maxRequests: 10, windowMs: 60_000 },
        budgets: settings.budgets,
      });
      this.chats.set(origin, chat);
    }
    return chat;
  }

  private lastLook = 0;
  /** Looks for the index when the bot's page is opened, at most every 10 seconds. */
  private async readForPage(): Promise<void> {
    if (!this.index || Date.now() - this.lastLook < 10_000) return;
    this.lastLook = Date.now();
    await this.index.read().catch(() => {});
  }
}

/** Your site's address, ending in a slash. Undefined when it isn't one. */
function siteAddress(text: string): URL | undefined {
  const address = /^https?:\/\//i.test(text.trim()) ? text.trim() : `https://${text.trim()}`;
  if (!URL.canParse(address)) return undefined;
  const url = new URL(address);
  return new URL(`${url.pathname.replace(/\/*$/, '')}/`, url.origin);
}

/** The service a key is from, by how the key starts. */
function providerFor(apiKey: string | undefined): ProviderConfig | undefined {
  if (settings.provider) return { ...settings.provider, apiKey } as ProviderConfig;
  if (!apiKey) return undefined;
  if (apiKey.startsWith('sk-ant-')) return { type: 'claude', apiKey };
  if (/^(AIza|AQ\.)/.test(apiKey)) return { type: 'gemini', apiKey };
  // OpenRouter's keys start with sk-or-, and it needs a model in settings.ts.
  if (apiKey.startsWith('sk-') && !apiKey.startsWith('sk-or-')) return { type: 'openai', apiKey };
  return undefined;
}
