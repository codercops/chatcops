# @chatcops/vitepress

Adds an AI chat to a VitePress site. It answers questions from your pages and links to the headings the answers came from.

The plugin does two things when your site is built. It puts the chat on every page, and it writes `chatcops-index.json`, the search index your bot answers from. VitePress already has every page at that moment, so this needs no crawler, no API key and no database. On the VitePress docs, 282 pages in 8 languages, the index is 2.8 MB.

## Set it up

1. Add the plugin:

   ```bash
   npm install -D @chatcops/vitepress
   ```

   ```ts
   // .vitepress/config.ts
   import chatcops from '@chatcops/vitepress';
   import { defineConfig } from 'vitepress';

   export default defineConfig({
     sitemap: { hostname: 'https://docs.example.com' },
     vite: {
       plugins: [chatcops()],
     },
   });
   ```

   Links in the answers need the address of your docs. The plugin takes it from `sitemap.hostname`, or from its own `siteUrl` option.

2. Publish your site. The index is now at `https://docs.example.com/chatcops-index.json`.

3. Start a bot that reads it. The [Cloudflare template](https://github.com/codercops/chatcops/tree/production/templates/cloudflare) asks for the address of your docs and one API key, from OpenAI, Anthropic or Google. It looks for a new index every 5 minutes, so the bot follows your docs without another deploy.

4. Give the plugin the bot's address, and publish again:

   ```ts
   chatcops({ apiUrl: 'https://docs-bot.example.workers.dev/chat' })
   ```

It needs Node.js 22.13 or later for the build, and works with VitePress 1 and the 2.0 alpha.

## Options

| Option | Default | What it does |
|---|---|---|
| `apiUrl` | none | Your bot's address. Without it there's no chat on the site, and the index is still written |
| `siteUrl` | `sitemap.hostname` | The address of your docs. `base` is added for you |
| `exclude` | none | Pages to leave out of the index, by file, such as `['api/reference/**']` |
| `widgetUrl` | jsDelivr | The address of the widget's script, to serve it from your own site |

To leave out one page, set `chatcops: false` in its frontmatter. The chat is still on it.

Everything in the index is text that's already public on your site.

The [widget's options](https://chat.codercops.com/widget/configuration/) go in the same place:

```ts
import chatcops from '@chatcops/vitepress';
import { defineConfig } from 'vitepress';

export default defineConfig({
  vite: {
    plugins: [
      chatcops({
        apiUrl: 'https://docs-bot.example.workers.dev/chat',
        branding: { name: 'Acme docs' },
        welcomeMessage: 'Hi! Ask me anything about Acme.',
        suggestions: ['How do I install it?', 'Does it work with Vue?'],
      }),
    ],
  },
});
```

## What it follows

- Colors. The chat uses your site's button color, and turns light or dark with your site. `theme: { accent: '#00aa55' }` sets another color.
- Language. It opens in the language of the page, and the bot looks for answers in that language first. The chat's own text has 14 translations besides English, and is in English for other languages.
- Moving between pages. The chat stays open when a visitor opens another page of your docs.

## While you work on your docs

The chat is also there in `vitepress dev`, and answers from the index of your published site. Your bot only takes questions from sites it knows, so add `http://localhost:5173` to its allowed sites. In the Cloudflare template that's `otherSites` in `src/settings.ts`.
