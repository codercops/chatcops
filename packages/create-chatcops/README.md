# create-chatcops

Sets up an AI chat that answers from your own site, with links to the pages each answer came from. One command, one API key, no database.

```bash
npx create-chatcops https://your-site.example
```

It reads up to 100 pages of your site, asks which model should answer and for your API key, writes a small Node.js project to `chatcops-bot` and opens a page to try the chat on. It needs Node.js 22.13 or later.

| Provider | How it finds pages |
|---|---|
| OpenAI, Gemini | By words and by meaning. The same key pays for both |
| Claude | By words, because Anthropic has no embeddings |
| Any service with an OpenAI-compatible API, such as OpenRouter or Ollama | By words |

When a question shares few words with your pages, or is in another language, a bot that searches by words asks its model for better ones first. That takes about a second. You can add an embedder later: the project's README says how.

## What you get

| File | What it's for |
|---|---|
| `chatcops.config.js` | The model, the instructions, the pages to read and the sites that can show the chat |
| `chatcops-index.json` | The text of your pages, which the bot searches |
| `server.js` | The server, on Express |
| `index.html` | The page to try the chat on, with the script tag for your site |
| `.env` | Your API key and the secret that signs sessions. Git ignores it |

`npm start` runs the bot and `npm run index` reads your site again. Only your site and your own computer can use the chat, and it stops at 1,000 replies a day until you change that in the config.

## Options

| Option | Default | What it does |
|---|---|---|
| `--provider <name>` | asks | `openai`, `gemini`, `claude` or `openai-compatible` |
| `--model <id>` | the provider's default in ChatCops | The model. Needed for `openai-compatible` |
| `--base-url <url>` | asks | The address of an `openai-compatible` service, such as `http://localhost:11434/v1` |
| `--dir <folder>` | `chatcops-bot` | Where to put the bot. The folder has to be new or empty |
| `--max-pages <n>` | 100 | Read at most this many pages |
| `--start`, `--no-start` | starts in a terminal | Start the bot when it's ready |
| `--no-open` | opens the browser | Don't open the page |

## Without a terminal

In a script, or run by a coding agent, nothing is asked. The key comes from `OPENAI_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY` or `LLM_API_KEY` (for `openai-compatible`), and the provider follows from it when only one of them is set:

```bash
OPENAI_API_KEY=... npx create-chatcops https://your-site.example
cd chatcops-bot
npm start
```

In PowerShell, set the key first with `$env:OPENAI_API_KEY="..."`.

There's no option for the key, because it would stay in your shell's history.

It ends with 0 when the bot is ready, 1 when the project is there but nothing on the site could be read, and 2 when it couldn't set it up.

Made for Next.js instead? Use [chatcops-starter](https://github.com/codercops/chatcops-starter).

The [documentation](https://chat.codercops.com) covers everything you can change.
