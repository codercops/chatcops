# A chat for your docs, on Cloudflare

A [ChatCops](https://chat.codercops.com) bot that answers from your docs site, with links to the pages. It runs on Cloudflare Workers, and the free plan is enough for most docs.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/codercops/chatcops/tree/production/templates/cloudflare)

Cloudflare asks for two things:

- `SITE_URL`, the address of your docs, such as `https://docs.example.com`
- `API_KEY`, a key from OpenAI, Anthropic or Google

When it's deployed, open the bot's address. The page there says what's still missing, lets you try the chat and has the script tag for your site.

## The index

The bot answers from `chatcops-index.json` on your docs site. This command writes one from the pages that are online now:

```bash
npx @chatcops/cli ingest --crawl https://docs.example.com --out chatcops-index.json
```

Put it in the folder your site serves files from, usually `public`, and run the command again when your docs change, for example in CI.

The bot looks for a new file every 5 minutes. While your site is down, or the file is broken, it goes on with the last one that worked.

## Settings

`src/settings.ts` has the instructions, the model, the daily limits and how long conversations are kept. Cloudflare made a copy of this folder in your GitHub account, and deploys it again when you push to it.

Only your site and the bot's own page can use the chat. To try it while you work on your docs, add `http://localhost:5173`, or the address your docs run on, to `otherSites`.

## What it uses

| On Cloudflare | What for |
|---|---|
| A Worker and one Durable Object | The bot. The Durable Object keeps the index in memory and makes the secret that signs sessions |
| A D1 database | Conversations, deleted after 30 days, and the counts for the daily limits |

Answering a question costs what the service your key is from charges for it. The bot stops at 1,000 replies a day until you change that.

## Without the button

```bash
npx giget "gh:codercops/chatcops/templates/cloudflare#production" my-bot
cd my-bot
npm install
npx wrangler d1 create chatcops-bot
```

Put the `database_id` it prints and your `SITE_URL` in `wrangler.jsonc`, then:

```bash
npx wrangler secret put API_KEY
npm run deploy
```
