# @chatcops/starlight

Adds an AI chat to a [Starlight](https://starlight.astro.build) site. It answers questions from your pages and links to the headings the answers came from.

The plugin does two things when your site is built. It puts the chat on every docs page, and it writes `chatcops-index.json`, the search index your bot answers from. Your pages are already there at that moment, so this needs no crawler, no API key and no database. For the 31 pages of the ChatCops docs, the index is 431 kB.

## Set it up

1. Add the plugin:

   ```bash
   npm install @chatcops/starlight
   ```

   ```js
   // astro.config.mjs
   import { defineConfig } from 'astro/config';
   import starlight from '@astrojs/starlight';
   import chatcops from '@chatcops/starlight';

   export default defineConfig({
     site: 'https://docs.example.com',
     integrations: [
       starlight({
         title: 'My docs',
         plugins: [chatcops()],
       }),
     ],
   });
   ```

   Links in the answers need the address of your docs, so `site` has to be set.

2. Publish your site. The index is now at `https://docs.example.com/chatcops-index.json`.

3. Start a bot that reads it. The [Cloudflare template](https://github.com/codercops/chatcops/tree/production/templates/cloudflare) asks for the address of your docs and one API key, from OpenAI, Anthropic or Google. It looks for a new index every 5 minutes, so the bot follows your docs without another deploy.

4. Give the plugin the bot's address, and publish again:

   ```js
   chatcops({ apiUrl: 'https://docs-bot.example.workers.dev/chat' })
   ```

If your site already runs on a server, the bot can be one of its own routes instead. [Set up a server](https://chat.codercops.com/server/setup/) has the code, and `apiUrl` is then the route, such as `/api/chat`.

It needs Starlight 0.34 or later, and Node.js 22.13 or later for the build.

## Options

| Option | Default | What it does |
|---|---|---|
| `apiUrl` | none | Your bot's address. Without it there's no chat on the site, and the index is still written |
| `exclude` | none | Pages to leave out of the index, by slug, such as `['reference/**']` |
| `widgetUrl` | jsDelivr | The address of the widget's script, to serve it from your own site |

The index has the same pages as Starlight's own search, so `pagefind: false` in a page's frontmatter leaves it out of both. The chat is still on that page. Pages that aren't translated yet are in the index once, in the language they're written in.

Everything in the index is text that's already public on your site.

The [widget's options](https://chat.codercops.com/widget/configuration/) go in the same place:

```ts
import starlight from '@astrojs/starlight';
import chatcops from '@chatcops/starlight';

starlight({
  title: 'Acme docs',
  plugins: [
    chatcops({
      apiUrl: 'https://docs-bot.example.workers.dev/chat',
      branding: { name: 'Acme docs' },
      welcomeMessage: 'Hi! Ask me anything about Acme.',
      suggestions: ['How do I install it?', 'Is there an API?'],
    }),
  ],
});
```

## What it follows

- Colors. The chat uses your theme's accent color, and turns light or dark with your site. `theme: { accent: '#00aa55' }` sets another color.
- Language. It opens in the language of the page, and the bot looks for answers in that language first. The chat's own text has 14 translations besides English, and is in English for other languages.
- Moving between pages. With Astro's `<ClientRouter />`, the chat stays open on the next page. Without it, each page is loaded anew and the chat starts closed, with the conversation still in it.

## While you work on your docs

The chat is also there in `astro dev`, and answers from the index of your published site. Your bot only takes questions from sites it knows, so add `http://localhost:4321` to its allowed sites. In the Cloudflare template that's `otherSites` in `src/settings.ts`.
