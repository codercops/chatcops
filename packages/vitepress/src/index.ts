import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildIndexFile, globToRegExp } from '@chatcops/ingest';
import type { ChatOptions } from '@chatcops/widget/tags';
import type { SiteConfig, TransformContext } from 'vitepress';
import { chatHead } from './chat.js';

export type { ChatOptions } from '@chatcops/widget/tags';

export interface ChatCopsOptions extends ChatOptions {
  /**
   * The address of your bot, such as `https://docs-bot.example.workers.dev/chat`.
   * Without it there's no chat on the site, and the build still writes the index.
   */
  apiUrl?: string;
  /** The address of your docs, for links to their pages. Default: `sitemap.hostname` in your VitePress config. */
  siteUrl?: string;
  /**
   * Pages to leave out of the index, by file: `['api/reference/**']`. For a
   * single page, `chatcops: false` in its frontmatter does the same.
   */
  exclude?: string[];
  /** Where the widget's script is, to serve it yourself. Default: version 1 from the jsDelivr CDN. */
  widgetUrl?: string;
}

/** The part of a Vite plugin this uses, so it fits the Vite of every VitePress version. */
export interface ChatCopsPlugin {
  name: string;
  configResolved(config: unknown): void;
}

const INDEX = 'chatcops-index.json';

/**
 * Adds a chat to every page of a VitePress site, and writes the search index
 * its bot answers from, `chatcops-index.json`, when the site is built.
 *
 *     // .vitepress/config.ts
 *     export default defineConfig({
 *       vite: { plugins: [chatcops({ apiUrl: 'https://docs-bot.example.workers.dev/chat' })] },
 *     });
 */
export default function chatcops(options: ChatCopsOptions = {}): ChatCopsPlugin {
  const { siteUrl, exclude = [], widgetUrl, apiUrl, ...chat } = options;
  const excluded = exclude.map(globToRegExp);
  let current: SiteConfig | undefined;

  return {
    name: 'chatcops',
    configResolved(config) {
      const { command, vitepress } = config as { command: string; vitepress?: SiteConfig };
      if (!vitepress) throw new Error('[chatcops] @chatcops/vitepress only works in a VitePress site, in `vite.plugins` of .vitepress/config.');
      // A build resolves the config once for the browser and once for the server.
      if (vitepress === current) return;
      current = vitepress;

      if (apiUrl) vitepress.site.head = [...vitepress.site.head, ...chatHead({ ...chat, apiUrl }, widgetUrl)];
      if (command === 'build') writeIndex(vitepress, siteAddress(vitepress, siteUrl), (page) => excluded.some((glob) => glob.test(page)));
    },
  };
}

/** Collects every page as it's written, and writes the index after the last one. */
function writeIndex(vitepress: SiteConfig, site: URL, isExcluded: (page: string) => boolean): void {
  const pages: Array<{ url: string; html: string; selector: string }> = [];
  const { transformHtml, buildEnd } = vitepress;

  vitepress.transformHtml = (code, id, context) => {
    const { page, pageData } = context;
    if (page !== '404.md' && pageData.frontmatter.chatcops !== false && !isExcluded(page)) {
      pages.push({
        url: new URL(pagePath(page, vitepress.cleanUrls), site).href,
        html: pageHtml(context),
        // The home page's text is mostly outside .vp-doc. Other layouts have neither, and their text is found.
        selector: pageData.frontmatter.layout === 'home' ? '.VPHome' : '.vp-doc',
      });
    }
    return transformHtml?.(code, id, context);
  };

  vitepress.buildEnd = async (config) => {
    await buildEnd?.(config);
    const { file, stats } = await buildIndexFile({ sources: [{ type: 'pages', pages }] });
    const json = JSON.stringify(file);
    await writeFile(join(vitepress.outDir, INDEX), json);
    vitepress.logger.info(`[chatcops] ${stats.indexed} pages in ${INDEX} (${Math.ceil(json.length / 1000)} kB)`);
  };
}

/** The address pages are under: the site's domain, and `base`. */
function siteAddress({ sitemap, site }: SiteConfig, siteUrl = sitemap?.hostname): URL {
  const address = siteUrl && (/^https?:\/\//i.test(siteUrl) ? siteUrl : `https://${siteUrl}`);
  if (!address || !URL.canParse(address)) {
    throw new Error("[chatcops] The index needs your docs' address, for links to their pages. Set `siteUrl` in chatcops({ ... }), or `sitemap.hostname` in your VitePress config.");
  }
  return new URL(site.base, address);
}

/** `guide/index.md` is at `guide/`, and `guide/start.md` at `guide/start.html`, or `guide/start` with clean URLs. */
function pagePath(page: string, cleanUrls: boolean | undefined): string {
  return page.replace(/(^|\/)index\.md$/, '$1').replace(/\.md$/, cleanUrls ? '' : '.html');
}

/**
 * The page with its own title, since the one in VitePress's HTML also has the
 * site's name. The home page's name and text are next to each other without a space.
 */
function pageHtml({ siteData, pageData, description, content }: TransformContext): string {
  const title = pageData.title || siteData.title;
  return `<html lang="${attribute(siteData.lang)}"><head><title>${attribute(title)}</title><meta name="description" content="${attribute(description)}"></head><body>${content.replaceAll('<span class="text"', ' $&')}</body></html>`;
}

function attribute(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}
