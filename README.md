# ChatCops

[![CI](https://github.com/codercops/chatcops/actions/workflows/ci.yml/badge.svg)](https://github.com/codercops/chatcops/actions/workflows/ci.yml)
[![npm @chatcops/widget](https://img.shields.io/npm/v/@chatcops/widget?label=widget)](https://www.npmjs.com/package/@chatcops/widget)
[![npm @chatcops/core](https://img.shields.io/npm/v/@chatcops/core?label=core)](https://www.npmjs.com/package/@chatcops/core)
[![npm @chatcops/server](https://img.shields.io/npm/v/@chatcops/server?label=server)](https://www.npmjs.com/package/@chatcops/server)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

An open source AI chat widget that answers visitors from your own pages, with links to them. Put one `<script>` tag on your site and run a small server with your own API key, on Node, Next.js, Vercel or Cloudflare Workers.

Try it on the [docs site](https://chat.codercops.com): the assistant there answers from the docs and links the page each answer came from.

## Quick Start

```bash
npx create-chatcops https://your-site.example
```

It reads your site, asks for one API key (OpenAI, Gemini, Claude or any OpenAI-compatible service) and opens a page with a chat that answers from your pages. No database needed. The bot is a small Node.js project you can run on any host.

Using Next.js? [chatcops-starter](https://github.com/codercops/chatcops-starter) is a site with the widget and the server already set up. Deploy it to Vercel or Netlify in one click, or use it as a GitHub template.

## Add it to a server you have

### 1. Add the widget to your site

```html
<script
  src="https://cdn.jsdelivr.net/npm/@chatcops/widget@1/dist/chatcops.min.js"
  data-api-url="https://your-api.com/chat"
  data-accent="#6366f1">
</script>
```

### 2. Set up the server

```bash
npm install @chatcops/server express
```

```typescript
import express from 'express';
import { chatcopsMiddleware } from '@chatcops/server';

const app = express();
app.use(express.json());

app.use('/chat', chatcopsMiddleware({
  provider: {
    type: 'claude',
    apiKey: process.env.ANTHROPIC_API_KEY!,
  },
  systemPrompt: 'You are a helpful assistant for our website.',
  sessionSecrets: [process.env.CHATCOPS_SESSION_SECRET!], // openssl rand -base64 32
}));

app.listen(3001);
```

That's a working chat. Next, let it [answer from your own pages](https://chat.codercops.com/getting-started/index-your-site/).

## What it does

- Answers from your site. `chatcops ingest` reads your sitemap, follows your links or takes a folder of Markdown, and the replies link to the pages they came from. See [Index your site](https://chat.codercops.com/getting-started/index-your-site/).
- Works with Claude, OpenAI, Gemini and any OpenAI-compatible server, such as OpenRouter or Ollama. You switch in the config.
- Stays small on your pages. The script tag loads a launcher under 5 kB gzipped, and the chat loads when someone opens it. It has no dependencies, and a Shadow DOM keeps your styles and the widget's apart.
- Can be tested before launch. `chatcops test` asks your bot the questions in a YAML file and checks the answers, the sources and the tools it used, on your machine or in CI. See [Test before launch](https://chat.codercops.com/getting-started/test-before-launch/).
- Has limits on by default: session tokens, a request limit, and budgets for replies and tokens. Allowed origins, a daily total and Cloudflare Turnstile are one option each. See [Security](https://chat.codercops.com/server/security/).
- Captures leads with a built-in tool, a pre-chat form and signed webhooks.
- Speaks 14 languages, including right to left ones, and replies in the visitor's language.
- Tells visitors they're talking to an AI, works with a keyboard and a screen reader, and can wait for cookie consent.

## Packages

| Package | What it's for |
|---------|-------------|
| [`create-chatcops`](./packages/create-chatcops) | Sets up a bot for your site with one command |
| [`@chatcops/widget`](./packages/widget) | The chat widget, as a script tag or an ES module |
| [`@chatcops/server`](./packages/server) | The server, with adapters for Express, Next.js, Vercel and Cloudflare Workers |
| [`@chatcops/core`](./packages/core) | AI providers, tools, search and limits |
| [`@chatcops/react`](./packages/react) | A `<ChatCops>` component and a `useChatCops()` hook |
| [`@chatcops/cli`](./packages/cli) | The `chatcops` command: `ingest`, `search` and `test` |
| [`@chatcops/ingest`](./packages/ingest) | Turns a site into a search index |
| [`@chatcops/store-postgres`](./packages/store-postgres) | Conversations, limits and vectors in Postgres |
| [`@chatcops/store-sqlite`](./packages/store-sqlite) | The same in one SQLite file, for a single server |
| [`@chatcops/store-cloudflare`](./packages/store-cloudflare) | D1, KV, Durable Objects and Vectorize |
| [`@chatcops/store-redis`](./packages/store-redis) | Redis and Upstash Redis |
| [`@chatcops/store-upstash-vector`](./packages/store-upstash-vector) | Search with Upstash Vector |

## Architecture

```
Host Website                    Server
┌──────────────┐     SSE      ┌──────────────┐
│ <script>     │ ──────────>  │ Handler      │
│ Shadow DOM   │ <──────────  │ ├─ Provider   │
│ Chat Widget  │   streaming  │ ├─ Knowledge  │
└──────────────┘              │ ├─ Tools      │
                              │ └─ Analytics  │
                              └──────────────┘
```

## Widget Configuration

```typescript
import ChatCops from '@chatcops/widget';

ChatCops.init({
  apiUrl: 'https://your-api.com/chat',
  theme: {
    accent: '#E07A5F',
    position: 'bottom-right',
  },
  branding: {
    name: 'Support Bot',
    subtitle: 'Online',
  },
  welcomeMessage: 'Hi! How can I help you today?',
  welcomeBubble: {
    text: 'Need help? Chat with us!',
    delay: 3000,
  },
  locale: 'en',
  persistence: 'local', // the default; 'session' keeps it for the tab, 'none' saves nothing
  onMessage: (msg) => console.log('New message:', msg),
});
```

## Server Adapters

### Vercel

```typescript
import { chatcopsVercelHandler } from '@chatcops/server/vercel';

export default chatcopsVercelHandler({
  provider: { type: 'claude', apiKey: process.env.ANTHROPIC_API_KEY! },
  systemPrompt: 'You are a helpful assistant.',
  sessionSecrets: [process.env.CHATCOPS_SESSION_SECRET!],
});
```

Add `api/chat/session.ts` with `export { default } from '../chat';` so the widget can get its session token there.

### Cloudflare Workers

```typescript
import { chatcopsCloudflareHandler } from '@chatcops/server/cloudflare';

let handler: ReturnType<typeof chatcopsCloudflareHandler> | undefined;
function getHandler(env: Env) {
  handler ??= chatcopsCloudflareHandler({
    provider: { type: 'openai', apiKey: env.OPENAI_API_KEY },
    systemPrompt: 'You are a helpful assistant.',
    sessionSecrets: [env.CHATCOPS_SESSION_SECRET],
  });
  return handler;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return getHandler(env)(request);
  },
};
```

## Development

```bash
pnpm install
pnpm -r build
pnpm test
```

See [CONTRIBUTING.md](./CONTRIBUTING.md) for details.

## Using ChatCops?

If you run it on a site, [open an issue](https://github.com/codercops/chatcops/issues/new) with the address and we'll list it here. It helps other people decide, and it tells us what to fix first.

## Community

Questions, or want to chat with other contributors? Join the [CODERCOPS Discord](https://discord.gg/mpGdJyjaRQ).

## Links

- [Documentation](https://chat.codercops.com)
- [Next.js starter](https://github.com/codercops/chatcops-starter)
- [Contributing Guide](./CONTRIBUTING.md)
- [Report a Bug](https://github.com/codercops/chatcops/issues/new)
- [CoderCops](https://codercops.com)

## Contributors

<a href="https://github.com/codercops/chatcops/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=codercops/chatcops" />
</a>

## Maintainers and funding

ChatCops is maintained by CODERCOPS together with contributors who have Triage access. [GOVERNANCE.md](https://github.com/codercops/.github/blob/main/GOVERNANCE.md) lists who they are and how to become one. The project is free and MIT licensed, and CODERCOPS doesn't sell it or a hosted version of it. If it's useful to you, you can [sponsor the maintainers](https://github.com/sponsors/codercops). The money pays for review time and hosting.

## License

MIT
