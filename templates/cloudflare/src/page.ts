import type { SiteIndex } from './site-index';

const WIDGET = 'https://cdn.jsdelivr.net/npm/@chatcops/widget@1/dist/chatcops.min.js';
const DOCS = 'https://chat.codercops.com';
const NAMES: Record<string, string> = { openai: 'OpenAI', claude: 'Claude', gemini: 'Gemini' };

interface PageOptions {
  site: URL | undefined;
  /** The bot's own address. */
  bot: string;
  hasKey: boolean;
  provider: string | undefined;
  index: SiteIndex | undefined;
}

/** The bot's own page: what's set up, what's missing, a chat to try and the tag for your site. */
export function page({ site, bot, hasKey, provider, index }: PageOptions): Response {
  const placeholder = site?.hostname === 'docs.example.com';
  const { pages, problem } = index?.status ?? { pages: 0 };
  const steps = [
    site && !placeholder
      ? done(`Your site is ${link(site.href)}. Only that site and this page can use the bot.`)
      : missing('Set <code>SITE_URL</code> to the address of your docs, in this Worker\'s settings on Cloudflare or in <code>wrangler.jsonc</code>.'),
    provider
      ? done(`The key is set, for ${html(NAMES[provider] ?? 'your own service')}.`)
      : hasKey
        ? missing("This key isn't from OpenAI, Anthropic or Google. Say which service it's for with <code>provider</code> in <code>src/settings.ts</code>.")
        : missing("Add your API key as the secret <code>API_KEY</code>, in this Worker's settings on Cloudflare."),
    ...(site && index && !placeholder
      ? [
          pages
            ? done(
                `The bot knows ${pages} page${pages === 1 ? '' : 's'}, and looks for a new index every 5 minutes.${problem ? ` The last try didn't work (${html(problem)}), so it uses the copy it has.` : ''}`
              )
            : missing(
                `There's no index at ${link(index.url.href)} yet: ${html(problem ?? 'not read yet')}. Build one into your site with <code>npx @chatcops/cli ingest --crawl ${html(site.href)} --out chatcops-index.json</code>. ${link(`${DOCS}/getting-started/index-your-site/`, 'How it works')}`
              ),
        ]
      : []),
  ];
  const ready = !!site && !placeholder && !!provider && pages > 0;
  const tag = `<script\n  src="${WIDGET}"\n  data-api-url="${bot}/chat"></script>`;
  const body = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <link rel="icon" href="data:," />
    <title>${ready ? `Your bot for ${html(site.host)}` : 'Set up your bot'}</title>
    <style>
      :root { color-scheme: light dark; }
      /* On the left, since the chat opens on the right. */
      body { max-width: 38rem; margin: 12vh 0 12vh max(1.5rem, 50vw - 34rem); padding-right: 1.5rem; font: 1rem/1.6 system-ui, sans-serif; }
      h1 { font-size: 1.6rem; line-height: 1.25; }
      li { margin-bottom: 1rem; overflow-wrap: anywhere; }
      pre { overflow-x: auto; padding: 1rem; border: 1px solid #8884; border-radius: 0.5rem; font-size: 0.85rem; }
    </style>
  </head>
  <body>
    <h1>${ready ? `Your bot for ${html(site.host)} is running` : 'Your bot is almost ready'}</h1>
    <ul>${steps.map((step) => `\n      <li>${step}</li>`).join('')}
    </ul>
    ${
      ready
        ? `<p>Ask it something your docs answer. To put it on your site, add this tag to your pages:</p>
    <pre><code>${html(tag)}</code></pre>
    <script src="${WIDGET}" data-api-url="/chat" data-welcome-message="Hi! Ask me anything about ${html(site.host)}." data-auto-open="true"></script>`
        : '<p>Reload this page when that\'s done.</p>'
    }
  </body>
</html>
`;
  return new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

const done = (text: string) => `<b>Done.</b> ${text}`;
const missing = (text: string) => `<b>To do.</b> ${text}`;
const link = (href: string, text = href) => `<a href="${html(href)}">${html(text)}</a>`;

function html(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
}
