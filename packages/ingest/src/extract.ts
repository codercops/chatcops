import domino from '@mixmark-io/domino';
import { Readability, isProbablyReaderable } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';
import type { ExtractedDoc } from './types.js';

/**
 * Where text that a visitor never sees sits in a page. Prompt injection
 * usually hides in exactly these places, so they're removed before anything
 * is read.
 */
const INVISIBLE = [
  'script',
  'style',
  'noscript',
  'template',
  'iframe',
  'svg',
  'canvas',
  'object',
  'embed',
  '[hidden]',
  '[aria-hidden="true"]',
  '[style*="display:none"]',
  '[style*="display: none"]',
  '[style*="visibility:hidden"]',
  '[style*="visibility: hidden"]',
  // The language in the corner of a code block (VitePress).
  'div[class*="language-"] > .lang',
].join(',');

/** Page chrome, dropped when Readability can't find the article. */
const CHROME = 'nav, header, footer, aside, form, [role="navigation"], [role="banner"], [role="contentinfo"]';

const turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-' });
turndown.use(gfm);
// Images and link targets are noise for search; the link text stays.
turndown.addRule('no-images', { filter: 'img', replacement: () => '' });
turndown.addRule('link-text', { filter: 'a', replacement: (content) => content });
// The names of tabs, which are next to each other without a space.
turndown.addRule('labels', { filter: 'label', replacement: (content) => `${content} ` });

const HEADINGS = 'h1, h2, h3, h4, h5, h6';
/** Marks a heading while it's converted. A private character, so no text has it. */
const MARK = '\uf8f0';
const MARKED = new RegExp(`(?<!\\s)\\s*${MARK}(\\d+)${MARK}`, 'g');

const HEADINGS = 'h1, h2, h3, h4, h5, h6';
/** Marks a heading while it's converted. A private character, so no text has it. */
const MARK = '\uf8f0';
const MARKED = new RegExp(`(?<!\\s)\\s*${MARK}(\\d+)${MARK}`, 'g');

/**
 * Markdown from an HTML fragment, and its headings' ids by line. turndown gets
 * an element domino parsed, not a string: given a string, its browser build
 * (the one Workers bundles pick) parses with the page's `document`, and a
 * Worker has none. domino is the parser turndown's Node build uses anyway, so
 * the output is the same.
 */
function toMarkdown(html: string): Pick<ExtractedDoc, 'markdown' | 'anchors'> {
  const document = domino.createDocument(`<!doctype html><html><body>${html.replaceAll(MARK, '')}</body></html>`);
  const ids: string[] = [];
  for (const heading of document.querySelectorAll(HEADINGS)) {
    if (heading.id && heading.textContent?.trim()) heading.appendChild(document.createTextNode(`${MARK}${ids.push(heading.id) - 1}${MARK}`));
  }
  const anchors: Record<number, string> = {};
  const lines = tidy(turndown.turndown(document.body as unknown as HTMLElement)).split('\n');
  const markdown = lines
    .map((line, i) =>
      line.replace(MARKED, (_, id) => {
        if (line.startsWith('#')) anchors[i] = ids[id];
        return '';
      })
    )
    .join('\n');
  return { markdown, ...(ids.length ? { anchors } : {}) };
}

/**
 * The readable content of an HTML page as Markdown. Hidden elements and
 * comments go first. Then `selector`, when given, picks the content;
 * otherwise Readability does, falling back to `<main>`, `<article>` or the
 * body without its navigation, header, footer and sidebars.
 */
export function extractHtml(html: string, url: string, selector?: string): ExtractedDoc {
  const { document } = parseHTML(html);
  const lang = document.documentElement?.getAttribute('lang')?.trim() || undefined;
  const description = document.querySelector('meta[name="description"]')?.getAttribute('content')?.trim() || undefined;
  const pageTitle =
    document.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim() ||
    document.querySelector('title')?.textContent?.trim() ||
    undefined;

  for (const element of [...document.querySelectorAll(INVISIBLE)]) element.remove();
  removeComments(document);
  nameHeadings(document as unknown as Document);
  removeHeadingLinks(document as unknown as Document);
  // The page opens at its title, so that needs no link.
  document.querySelector('h1')?.removeAttribute('id');
  keepCodeLines(document as unknown as Document);

  let contentHtml: string | undefined;
  let title = pageTitle;
  if (selector) {
    contentHtml = document.querySelector(selector)?.outerHTML;
  }
  if (contentHtml === undefined && isProbablyReaderable(document as unknown as Document)) {
    const article = new Readability(document.cloneNode(true) as unknown as Document).parse();
    if (article?.content) {
      contentHtml = article.content;
      title = article.title?.trim() || title;
    }
  }
  if (contentHtml === undefined) {
    const root = document.querySelector('main') ?? document.querySelector('article') ?? document.body;
    for (const element of [...(root?.querySelectorAll(CHROME) ?? [])]) element.remove();
    contentHtml = root?.innerHTML ?? '';
  }

  return {
    url,
    ...(title ? { title } : {}),
    ...(lang ? { lang } : {}),
    ...(description ? { description } : {}),
    ...toMarkdown(contentHtml),
  };
}

/**
 * A Markdown or MDX file as a document: front matter gives the title and
 * description, and MDX `import`/`export` lines and component tags are
 * removed, keeping the text between tags.
 */
export function extractMarkdown(source: string, url: string): ExtractedDoc {
  let body = source.replace(/^\uFEFF/, '');
  const frontMatter: Record<string, string> = {};
  const front = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(body);
  if (front) {
    for (const line of front[1].split(/\r?\n/)) {
      const field = /^(\w+):(.*)$/.exec(line);
      if (field) frontMatter[field[1]] = field[2].trim().replace(/^(['"])(.*)\1$/, '$2');
    }
    body = body.slice(front[0].length);
  }
  body = withoutMdx(body);
  const heading = /^#[^\S\r\n](.*\S)/m.exec(body)?.[1]?.trim();
  const title = frontMatter.title || heading;
  return {
    url,
    ...(title ? { title } : {}),
    ...(frontMatter.description ? { description: frontMatter.description } : {}),
    ...(frontMatter.lang ? { lang: frontMatter.lang } : {}),
    markdown: tidy(body),
  };
}

// An inline code span (matched first, so it's kept) or the start of an MDX component tag.
const CODE_SPAN_OR_TAG = /(?<![`\\])(`+)(?!`).*?(?<!`)\1(?!`)|<\/?[A-Z]/g;

/** A line without its component tags. Each tag runs to the next `>`. */
function withoutTags(line: string): string {
  const pattern = new RegExp(CODE_SPAN_OR_TAG);
  let out = '';
  let from = 0;
  let match = pattern.exec(line);
  while (match) {
    if (!match[0].startsWith('`')) {
      const close = line.indexOf('>', pattern.lastIndex);
      // Nothing after this point can be a whole tag.
      if (close === -1) break;
      out += line.slice(from, match.index);
      from = close + 1;
      pattern.lastIndex = from;
    }
    match = pattern.exec(line);
  }
  return out + line.slice(from);
}

/** MDX syntax that isn't content, outside code fences and inline code. */
function withoutMdx(markdown: string): string {
  const out: string[] = [];
  let inFence = false;
  for (const line of markdown.split('\n')) {
    const fence = /^\s*(```|~~~)/.test(line);
    if (inFence || fence) {
      out.push(line);
      if (fence) inFence = !inFence;
      continue;
    }
    if (/^\s*(import|export)\s/.test(line)) continue;
    out.push(withoutTags(line));
  }
  return out.join('\n');
}

function removeComments(document: { createTreeWalker?: unknown; querySelectorAll: (s: string) => Iterable<unknown> }): void {
  const all = [document, ...(document.querySelectorAll('*') as Iterable<{ childNodes: ArrayLike<{ nodeType: number; remove(): void }> }>)];
  for (const node of all as Array<{ childNodes?: ArrayLike<{ nodeType: number; remove(): void }> }>) {
    for (const child of [...Array.from(node.childNodes ?? [])]) {
      if (child.nodeType === 8) child.remove();
    }
  }
}

/**
 * Gives a heading without an id the one a link to it uses: on an `<a id>` in
 * the heading, or on the section it starts.
 */
function nameHeadings(document: Document): void {
  for (const heading of document.querySelectorAll(HEADINGS)) {
    if (heading.id) continue;
    const section = heading.closest('section[id]');
    const id = heading.querySelector('a[id]')?.id || (section?.querySelector(HEADINGS) === heading ? section.id : '');
    if (id) heading.id = id;
  }
}

/**
 * Docs sites put a link to a heading in it or next to it, with text such as
 * "#" or "Section titled Pricing". That would end up in the heading. A link
 * that is the whole heading stays.
 */
function removeHeadingLinks(document: Document): void {
  for (const heading of [...document.querySelectorAll(HEADINGS)]) {
    for (const link of [...heading.querySelectorAll('a[href^="#"]')]) {
      const rest = (heading.textContent ?? '').replace(link.textContent ?? '', '');
      if (/[\p{L}\p{N}]/u.test(rest)) link.remove();
    }
    if (!heading.id) continue;
    for (const next of [heading.previousElementSibling, heading.nextElementSibling]) {
      if (next?.localName === 'a' && [`#${heading.id}`, `#${encodeURIComponent(heading.id)}`].includes(next.getAttribute('href') ?? '')) next.remove();
    }
  }
}

const CODE_LINE = new Set(['div', 'p', 'li', 'tr']);

/**
 * Highlighters such as Expressive Code (Starlight) and Prism (Docusaurus) put
 * each line of a code block in its own element, with no line break between
 * them. As plain text the lines would run together, so the breaks are added.
 */
function keepCodeLines(document: Document): void {
  for (const pre of [...document.querySelectorAll('pre')]) {
    if (!pre.querySelector('div, p, li, tr, br')) continue;
    let text = '';
    const endLine = () => {
      if (text && !text.endsWith('\n')) text += '\n';
    };
    const read = (node: Node) => {
      if (node.nodeType === 3) text += node.textContent ?? '';
      if (node.nodeType !== 1) return;
      const name = (node as Element).localName;
      if (name === 'br') text += '\n';
      const line = CODE_LINE.has(name);
      if (line) endLine();
      for (const child of [...node.childNodes]) read(child);
      if (line) endLine();
    };
    read(pre);
    (pre.querySelector('code') ?? pre).textContent = text;
  }
}

/** At most one blank line in a row, no trailing spaces. */
function tidy(markdown: string): string {
  return markdown
    .replace(/(?<![ \t])[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
