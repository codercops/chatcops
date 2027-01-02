import { PROVIDERS, type ProviderType } from './providers.js';

export const INDEX_FILE = 'chatcops-index.json';

export interface ProjectOptions {
  /** The npm package name. */
  name: string;
  /** Where the site is, after its redirects. */
  site: URL;
  maxPages: number;
  provider: ProviderType;
  /** Missing for the provider's default. */
  model?: string;
  /** For openai-compatible. */
  baseURL?: string;
  /** Missing for a service that needs none, such as Ollama. */
  key?: string;
  sessionSecret: string;
  port: number;
  /** npm version ranges, by package. */
  versions: Record<'@chatcops/core' | '@chatcops/server' | '@chatcops/cli' | 'express', string>;
}

/** Every file of a new bot, by name. The key and the session secret are in `.env` and nowhere else. */
export function projectFiles(options: ProjectOptions): Record<string, string> {
  return {
    'package.json': packageJson(options),
    'chatcops.config.js': config(options),
    'server.js': SERVER,
    'index.html': page(options.site),
    '.env': env(options, true),
    '.env.example': env(options, false),
    '.gitignore': 'node_modules\n.env\n',
    'README.md': readme(options),
  };
}

function packageJson({ name, versions }: ProjectOptions): string {
  const pkg = {
    name,
    private: true,
    type: 'module',
    scripts: {
      start: 'node server.js',
      index: `chatcops ingest --out ${INDEX_FILE}`,
      search: `chatcops search --file ${INDEX_FILE}`,
    },
    dependencies: {
      '@chatcops/core': versions['@chatcops/core'],
      '@chatcops/server': versions['@chatcops/server'],
      express: versions.express,
    },
    devDependencies: { '@chatcops/cli': versions['@chatcops/cli'] },
    engines: { node: '>=22.13' },
  };
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

function config({ site, maxPages, provider, model, baseURL }: ProjectOptions): string {
  const { embedder, env } = PROVIDERS[provider];
  const key = `process.env.${env[0]}`;
  const providerLines = [
    `type: ${js(provider)},`,
    `apiKey: ${key},`,
    ...(baseURL ? [`baseURL: ${js(baseURL)},`] : []),
    ...(model ? [`model: ${js(model)},`] : []),
  ];
  return `// Your bot's settings. server.js runs it, and \`npm run index\` reads your site with them.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { ${[...(embedder ? [embedder] : []), 'indexFileRetriever', 'retrieverKnowledge'].join(', ')} } from '@chatcops/core';

// On a host there's no .env file: set the variables there.
const envFile = new URL('.env', import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);

const indexFile = new URL('${INDEX_FILE}', import.meta.url);
${
  embedder
    ? `// Lets the bot find pages by meaning as well as by words. Run \`npm run index\` after changing it.
const embedder = ${embedder}({ apiKey: ${key} });`
    : `// Pages are found by their words. When a question uses others, the model suggests better ones.
// README.md says how to search by meaning too.`
}

/** @type {import('@chatcops/cli').ChatCopsCliConfig} */
export default {${embedder ? '\n  embedder,' : ''}
  ingest: {
    sources: [{ type: 'crawl', url: ${js(site.href)}, maxPages: ${maxPages} }],
  },
  server: {
    provider: {
      ${providerLines.join('\n      ')}
    },
    systemPrompt: \`You're the assistant on ${site.host}. Answer visitors' questions from the pages you're given.
If the pages don't have the answer, say so instead of guessing. Keep answers short.
Answer in the language of the question. Don't start with a greeting, unless the visitor only says hello.\`,
    knowledge: [
      // Reads the file again after a minute, so a new index needs no restart.
      retrieverKnowledge(indexFileRetriever({ read: () => readFile(indexFile, 'utf8'), ${embedder ? 'embedder, ' : ''}refreshMs: 60_000 })),
    ],
    // The sites that can show the chat. Add yours if it's also on another address.
    allowedOrigins: [${js(site.origin)}, \`http://localhost:\${process.env.PORT ?? 3001}\`],
    sessionSecrets: [process.env.CHATCOPS_SESSION_SECRET],
    // At most this many replies a day, all visitors together. It limits what a bad day can cost.
    budgets: { globalPerDay: { messages: 1000 } },
  },
};
`;
}

const SERVER = `import { fileURLToPath } from 'node:url';
import { chatcopsMiddleware } from '@chatcops/server';
import express from 'express';
import config from './chatcops.config.js';

const app = express();
// How many proxies are in front of this server, so each visitor gets their own limits.
// Most hosts have one. On your own computer there are none.
app.set('trust proxy', Number(process.env.TRUST_PROXY ?? 0));
app.use(express.json());

app.use('/chat', chatcopsMiddleware(config.server));
app.get('/', (_request, response) => response.sendFile(fileURLToPath(new URL('index.html', import.meta.url))));

const port = Number(process.env.PORT ?? 3001);
// .env keeps the server on this computer. Without LISTEN_HOST it's reachable from outside, as a host needs.
app.listen(port, process.env.LISTEN_HOST, (error) => {
  if (error) {
    console.error(error.code === 'EADDRINUSE' ? \`Port \${port} is in use. Change PORT in .env.\` : error.message);
    process.exit(1);
  }
  console.log(\`Your bot is running at http://localhost:\${port}\`);
});
`;

function env({ provider, key, sessionSecret, port }: ProjectOptions, filled: boolean): string {
  const name = PROVIDERS[provider].env[0];
  return `${filled ? '# Keep this file private. .gitignore leaves it out of git.' : '# Set these on your host. On your own computer they go in .env.'}
${name}=${filled ? (key ?? '') : ''}
# Signs the visitors' sessions. Make another with: openssl rand -base64 32
CHATCOPS_SESSION_SECRET=${filled ? sessionSecret : ''}
${
  filled
    ? `PORT=${port}
# Only this computer can open the bot. Leave it out on a host.
LISTEN_HOST=localhost`
    : `# How many proxies are in front of the server. Most hosts have one.
TRUST_PROXY=1`
}
`;
}

const WIDGET = 'https://cdn.jsdelivr.net/npm/@chatcops/widget@1/dist/chatcops.min.js';

function page(site: URL): string {
  const host = html(site.host);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <link rel="icon" href="data:," />
    <title>Your ChatCops bot for ${host}</title>
    <style>
      :root { color-scheme: light dark; }
      /* On the left, since the chat opens on the right. */
      body { max-width: 38rem; margin: 12vh 0 12vh max(1.5rem, 50vw - 34rem); padding-right: 1.5rem; font: 1rem/1.6 system-ui, sans-serif; }
      h1 { font-size: 1.6rem; line-height: 1.25; }
      li { margin-bottom: 1rem; }
      pre { overflow-x: auto; padding: 1rem; border: 1px solid #8884; border-radius: 0.5rem; font-size: 0.85rem; }
    </style>
  </head>
  <body>
    <h1>Your bot for ${host} is running</h1>
    <p>Ask it something your site answers. The reply links to the pages it came from.</p>
    <ol>
      <li>Change what it says and which sites can use it in <code>chatcops.config.js</code>, then restart it.</li>
      <li>When your site changes, run <code>npm run index</code>.</li>
      <li>
        To put it on your site, run this folder on a Node.js host (README.md has the settings) and add this tag to your pages:
        <pre><code id="tag"></code></pre>
      </li>
    </ol>
    <script>
      const local = ['localhost', '127.0.0.1'].includes(location.hostname);
      const bot = local ? 'https://your-bot.example' : location.origin;
      document.getElementById('tag').textContent =
        '<script\\n  src="${WIDGET}"\\n  data-api-url="' + bot + '/chat"><\\/script>';
    </script>
    <script
      src="${WIDGET}"
      data-api-url="/chat"
      data-welcome-message="Hi! Ask me anything about ${host}."
      data-auto-open="true"></script>
  </body>
</html>
`;
}

function readme({ site, maxPages, provider }: ProjectOptions): string {
  const { embedder, env } = PROVIDERS[provider];
  return `# A chat that answers from ${site.host}

Made with [ChatCops](https://chat.codercops.com).

\`\`\`bash
npm start                                  # the bot, with a page to try it on
npm run index                              # read the site again
npm run search -- "how do I get started?"  # what the bot finds for a question
\`\`\`

- \`chatcops.config.js\` has the settings: the model, the instructions, the pages to read and the sites that can show the chat.
- \`${INDEX_FILE}\` holds the text of your pages, which the bot searches. Commit it, so the bot has it where it runs.
- \`.env\` has your API key. Git ignores it.

## Read more or other pages

\`npm run index\` follows the links on your site, up to ${maxPages} pages. Raise \`maxPages\` for more. A sitemap or a folder of Markdown files works too, and you can leave pages out: see [Index your site](https://chat.codercops.com/getting-started/index-your-site/).

It ends with an error when a link is broken or the page limit is reached, so you notice in CI. The file is written anyway.
${
  embedder
    ? ''
    : `
## Search by meaning too

This bot finds pages by their words. When a question uses other words, or another language, the model first suggests better ones, which takes about a second. With an OpenAI or Gemini key the bot can also search by meaning, without that wait. Add the key to \`.env\` and an embedder to \`chatcops.config.js\`, once in the config itself and once in \`indexFileRetriever\`, then run \`npm run index\`. See [Embedders](https://chat.codercops.com/core/knowledge-base/).
`
}
## Put it on your site

1. Run this folder on any host that runs Node.js 22.13 or later, with \`npm start\`.
2. Set \`${env[0]}\` and \`CHATCOPS_SESSION_SECRET\` there, and \`TRUST_PROXY=1\` if the host has a proxy in front, as most do. Without it all visitors share one limit. Most hosts set \`PORT\` themselves. Leave out \`LISTEN_HOST\`.
3. Add the script tag to your site, with your bot's address:

   \`\`\`html
   <script
     src="${WIDGET}"
     data-api-url="https://your-bot.example/chat"></script>
   \`\`\`

Only the sites in \`allowedOrigins\` can show the chat. To try it on the bot's own page there, add that address too.

Conversations are kept in memory, so a restart forgets them. To keep them, add a [storage package](https://chat.codercops.com/server/storage/).
`;
}

/** A value as a single-quoted JavaScript string. */
function js(value: string): string {
  return `'${JSON.stringify(value).slice(1, -1).replaceAll('\\"', '"').replaceAll("'", "\\'")}'`;
}

function html(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
}
