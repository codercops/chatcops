import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { StarlightPlugin } from '@astrojs/starlight/types';
import { buildIndexFile, globToRegExp } from '@chatcops/ingest';
import { chatTags, type ChatOptions } from '@chatcops/widget/tags';

export type { ChatOptions } from '@chatcops/widget/tags';

export interface ChatCopsOptions extends ChatOptions {
  /**
   * The address of your bot, such as `https://docs-bot.example.workers.dev/chat`.
   * Without it there's no chat on the site, and the build still writes the index.
   */
  apiUrl?: string;
  /**
   * Pages to leave out of the index, by slug: `['reference/**']`. Pages with
   * `pagefind: false` in their frontmatter aren't in it either.
   */
  exclude?: string[];
  /** Where the widget's script is, to serve it yourself. Default: version 1 from the jsDelivr CDN. */
  widgetUrl?: string;
}

const NAME = '@chatcops/starlight';
const INDEX = 'chatcops-index.json';

/** The colors of Starlight's main buttons, so the chat follows the site's. */
const COLORS = {
  accent: 'var(--sl-color-text-accent)',
  'accent-contrast': 'var(--sl-color-text-accent)',
  'accent-hover': 'color-mix(in srgb, var(--sl-color-text-accent) 85%, var(--sl-color-white))',
  'on-accent': 'var(--sl-color-black)',
};

/**
 * Adds a chat to every page of a Starlight site, and writes the search index
 * its bot answers from, `chatcops-index.json`, when the site is built.
 *
 *     // astro.config.mjs
 *     starlight({
 *       plugins: [chatcops({ apiUrl: 'https://docs-bot.example.workers.dev/chat' })],
 *     })
 */
export default function chatcops(options: ChatCopsOptions = {}): StarlightPlugin {
  const { apiUrl, exclude = [], widgetUrl, ...chat } = options;
  const excluded = exclude.map(globToRegExp);

  return {
    name: NAME,
    hooks: {
      'config:setup'({ config, updateConfig, addIntegration }) {
        if (apiUrl) {
          const tags = [...chatTags({ ...chat, apiUrl }, { colors: COLORS, widgetUrl }), { attrs: { type: 'module' }, content: `(${keepChat})()` }];
          updateConfig({
            head: [
              ...(config.head ?? []),
              // Astro leaves out an attribute without a value, unless it's true.
              ...tags.map(({ attrs, content }) => ({ tag: 'script' as const, attrs: { ...attrs, ...('defer' in attrs ? { defer: true } : {}) }, content })),
            ],
          });
        }
        addIntegration({
          name: NAME,
          hooks: {
            'astro:build:done': async ({ dir, logger }) => {
              const folder = fileURLToPath(dir);
              const pages = await docsPages(folder, (slug) => excluded.some((glob) => glob.test(slug)));
              const { file, stats } = await buildIndexFile({ sources: [{ type: 'pages', pages }] });
              const json = JSON.stringify(file);
              await writeFile(join(folder, INDEX), json);
              logger.info(`${stats.indexed} pages in ${INDEX} (${Math.ceil(json.length / 1000)} kB)`);
            },
          },
        });
      },
    },
  };
}

/** The docs pages Starlight's own search has too: not the 404 page, or the site's other pages. */
async function docsPages(folder: string, isExcluded: (slug: string) => boolean) {
  const files = (await readdir(folder, { recursive: true })).map((file) => file.replaceAll('\\', '/')).filter((file) => file.endsWith('.html'));
  const pages: Array<{ url: string; html: string; selector: string }> = [];
  for (const file of files.sort()) {
    const html = await readFile(join(folder, file), 'utf8');
    const main = tag(html, 'main', 'data-pagefind-body');
    if (!main || isExcluded(file.replace(/(^|\/)index\.html$|\.html$/, ''))) continue;
    // A page that isn't translated yet is there in the site's first language, which has it already.
    if (attribute(main, 'lang') !== attribute(tag(html, 'html'), 'lang')) continue;
    const url = attribute(tag(html, 'link', 'rel="canonical"'), 'href');
    if (!url) throw new Error(`The chat's index needs your docs' address, for links to their pages. Set \`site\` in your Astro config. (No canonical link in ${file}.)`);
    // Everything on a page with a hero, and only the text of the others, without what's around it.
    pages.push({ url, html, selector: tag(html, 'div', 'class="hero') ? 'main' : '.sl-markdown-content' });
  }
  return pages;
}

/** The first `<name ...>` in a page that has `text` in it. */
function tag(html: string, name: string, text = ''): string {
  return html.match(new RegExp(`<${name}\\b[^>]*>`, 'g'))?.find((found) => found.includes(text)) ?? '';
}

function attribute(tag: string, name: string): string | undefined {
  return new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1].replaceAll('&amp;', '&');
}

/**
 * Runs in the browser, as text. Astro's page transitions put a new page in
 * place of the old one, and the chat moves along, with its conversation.
 */
function keepChat(): void {
  document.addEventListener('astro:before-swap', (event) => {
    const chat = document.querySelector('body > .chatcops-root');
    if (chat) (event as Event & { newDocument: Document }).newDocument.body.append(chat);
  });
}
