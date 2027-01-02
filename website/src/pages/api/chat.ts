import type { APIRoute } from 'astro';
import { getSecret } from 'astro:env/server';
import { env } from 'cloudflare:workers';
import { chatcopsCloudflareHandler } from '@chatcops/server/cloudflare';
import { cloudflareStorage, type D1Database } from '@chatcops/store-cloudflare';
import { docsBotFaq, docsBotSystemPrompt } from '../../lib/docs-bot';
import { docsKnowledge } from '../../lib/docs-index';

export const prerender = false;

// Built on the first request rather than at import: the API key is a Worker
// secret that only exists inside a request.
//
// With the CHATCOPS_DB binding (wrangler.jsonc), conversations, limits and
// turn locks live in D1 and hold across every isolate; without it, in memory.
// With the CHATCOPS_SESSION_SECRET secret, the chat needs session tokens.
let chat: ReturnType<typeof chatcopsCloudflareHandler> | undefined;
function getChat() {
  if (chat) return chat;
  const apiKey = getSecret('OPENAI_API_KEY') ?? '';
  const created = chatcopsCloudflareHandler({
    provider: { type: 'openai', apiKey },
    systemPrompt: docsBotSystemPrompt,
    // The docs pages, so answers cite the page they come from, then the FAQ.
    knowledge: [docsKnowledge(readDocsIndex, apiKey), docsBotFaq],
    allowedOrigins: [
      'https://chat.codercops.com',
      ...(import.meta.env.DEV ? ['http://localhost:4321'] : []),
    ],
    // Cloudflare sets this header. Only local dev trusts the forwarded fallback.
    clientIp: (request) =>
      request.headers.get('cf-connecting-ip') ??
      (import.meta.env.DEV ? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() : undefined),
    rateLimit: { maxRequests: 10, windowMs: 60_000 },
    // A docs answer is about 2,000 tokens in and 500 out (see the recordings
    // in evals/__cassettes__). The daily cap allows roughly 2,000 answers
    // across all visitors before the chat says it's out for the day (it
    // resets at midnight UTC). The per-IP cap of about 100 answers is far
    // more than one reader needs, and it keeps one script from using up the
    // day for everyone, which the 2M-token default per IP would allow.
    // Replies are capped too: they're counted when they start, whatever
    // happens to them after.
    budgets: {
      globalPerDay: { tokens: 5_000_000, messages: 2_000 },
      perIpPerDay: { tokens: 250_000, messages: 100 },
    },
    ...storageOptions(),
  });
  // Without its key the bot can't answer, so that one isn't kept: the next
  // request looks for the key again.
  if (apiKey) chat = created;
  return created;
}

/** The docs index (public/docs-index.json), from the Worker's static assets. */
async function readDocsIndex(): Promise<string> {
  const assets = (env as { ASSETS: { fetch(request: Request): Promise<Response> } }).ASSETS;
  const response = await assets.fetch(new Request('https://assets.local/docs-index.json'));
  if (!response.ok) throw new Error(`The docs index is missing (HTTP ${response.status}).`);
  return response.text();
}

/** How long a chat is kept after its last message. */
const KEEP_CHATS_MS = 30 * 24 * 60 * 60 * 1000;

// Nothing deletes old chats on its own, so each Worker instance does it with
// its first request of the day, after the response.
let purgedOn = '';
async function deleteOldChats(): Promise<void> {
  const db = (env as { CHATCOPS_DB?: D1Database }).CHATCOPS_DB;
  const today = new Date().toISOString().slice(0, 10);
  if (!db || purgedOn === today) return;
  purgedOn = today;
  try {
    await cloudflareStorage({ d1: db }).conversations.purge?.(Date.now() - KEEP_CHATS_MS);
  } catch (error) {
    purgedOn = '';
    console.warn('Could not delete old chats:', error);
  }
}

function storageOptions() {
  const db = (env as { CHATCOPS_DB?: D1Database }).CHATCOPS_DB;
  const sessionSecret = getSecret('CHATCOPS_SESSION_SECRET');
  return {
    ...(db ? { storage: cloudflareStorage({ d1: db }) } : {}),
    ...(sessionSecret ? { sessionSecrets: [sessionSecret] } : {}),
    // Widgets cached from before 0.6 don't send tokens, and without the
    // secret there are none to send.
    allowAnonymous: true,
  };
}

export const POST: APIRoute = ({ request, locals }) => {
  locals.cfContext.waitUntil(deleteOldChats());
  return getChat()(request, undefined, locals.cfContext);
};

export const OPTIONS: APIRoute = ({ request, locals }) => getChat()(request, undefined, locals.cfContext);
