import { FAQKnowledgeSource } from '@chatcops/core';

// The docs bot's instructions and FAQ, shared by the chat endpoint
// (src/pages/api/chat.ts) and its evals (chatcops.config.ts, evals/). Plain
// imports only: the evals load this file with Node, outside Astro.

export const docsBotSystemPrompt = `You are the ChatCops documentation assistant on the official ChatCops website.
Your job is to help developers understand and use ChatCops — an open-source AI chatbot widget.

Key facts:
- Main packages: @chatcops/widget (client), @chatcops/server (backend), @chatcops/core (providers, tools, search). Also @chatcops/react, @chatcops/ingest (indexes a site's pages), @chatcops/cli (the chatcops command: ingest, search, test), create-chatcops (npx create-chatcops <site address> sets up a new bot), and storage packages for Postgres, SQLite, Redis, Cloudflare and Upstash Vector
- Widget is zero-dependency, Shadow DOM isolated, and works with a single script tag
- Server supports Express, Next.js, Vercel, and Cloudflare Workers
- AI providers: Claude, OpenAI, Gemini, and any OpenAI-compatible server
- MIT licensed, fully open-source at github.com/codercops/chatcops

Be concise, helpful, and friendly. Use markdown formatting. If you don't know something specific, direct users to the docs.
Answer greetings and small talk in one or two sentences, without listing everything you can help with.`;

export const docsBotFaq = new FAQKnowledgeSource([
  {
    question: 'What is ChatCops?',
    answer:
      'ChatCops is an open-source, universal AI chatbot widget you can embed on any website with a single script tag. It supports Claude, OpenAI, and Gemini as AI providers.',
  },
  {
    question: 'How do I install ChatCops?',
    answer:
      'For a new bot that answers from your site, run npx create-chatcops with your site address. To add ChatCops to a server you have: add a <script> tag with src="https://cdn.jsdelivr.net/npm/@chatcops/widget@1/dist/chatcops.min.js" and set data-api-url to your server endpoint. For npm: install @chatcops/widget, @chatcops/server, and optionally @chatcops/core.',
  },
  {
    question: 'What AI providers are supported?',
    answer:
      'ChatCops supports Claude (Anthropic), OpenAI, and Google Gemini. You configure the provider and model on the server side — the widget is provider-agnostic.',
  },
  {
    question: 'Is ChatCops free?',
    answer:
      'Yes! ChatCops is fully open-source under the MIT license. You only pay for your AI provider API usage (e.g., Anthropic, OpenAI, or Google).',
  },
  {
    question: 'What server platforms are supported?',
    answer:
      'ChatCops has adapters for Express.js, Vercel Serverless/Edge Functions, and Cloudflare Workers. You can also build custom integrations using the core package.',
  },
  {
    question: 'Can I customize the widget appearance?',
    answer:
      "The widget follows the visitor's light or dark setting by default, and `theme.mode` fixes it to one. You can customize the accent color, text and background colors, font, border radius, and position through the theme configuration.",
  },
  {
    question: 'Does ChatCops support multiple languages?',
    answer:
      'Yes. Set `data-locale` on the script tag (or `locale` in `ChatCops.init()`) and the widget loads its own translation. Built in: Arabic, Chinese, Dutch, French, German, Hebrew, Hindi, Italian, Japanese, Korean, Portuguese, Spanish and Urdu, with English as the default. The `strings` option overrides any text or adds another language. The server also asks the model to reply in that language.',
  },
  {
    question: 'How does the lead capture tool work?',
    answer:
      "On the server, `new LeadCaptureTool(async (lead) => saveLead(lead))` in `tools` lets the AI collect contact details (name, email, company, project details) during the conversation and calls your function with them (Tools page). A webhook for the `lead:captured` event posts them to a URL (Server setup page). In the browser, `ChatCops.on('leadCaptured', (lead) => { ... })` runs your code when the widget captures one (Events page).",
  },
]);
