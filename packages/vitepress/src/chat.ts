import type { WidgetConfig } from '@chatcops/widget';
import type { HeadConfig } from 'vitepress';

/** What can be set for the chat: the widget's options that are plain data. */
export type ChatOptions = Omit<
  WidgetConfig,
  | 'apiUrl'
  | 'mode'
  | 'container'
  | 'nonce'
  | 'userToken'
  | 'onConsentRequest'
  | 'onOpen'
  | 'onClose'
  | 'onMessage'
  | 'onError'
  | 'onLeadCaptured'
  | 'onPreChatSubmit'
>;

const WIDGET = 'https://cdn.jsdelivr.net/npm/@chatcops/widget@1/dist/chatcops.min.js';

/** The colors of VitePress's own buttons, so the chat follows the site's. */
const COLORS = {
  accent: 'var(--vp-button-brand-bg, #3451b2)',
  'accent-contrast': 'var(--vp-button-brand-bg, #3451b2)',
  'accent-hover': 'var(--vp-button-brand-hover-bg, #3a5ccc)',
  'on-accent': 'var(--vp-button-brand-text, #ffffff)',
};

/** The script tags that put the chat on every page. They run in this order, after the page is read. */
export function chatTags({ theme, ...config }: ChatOptions & { apiUrl: string }, widgetUrl = WIDGET): HeadConfig[] {
  const own = theme?.accent ? {} : COLORS;
  const settings = JSON.stringify({ ...config, theme: { ...theme, tokens: { ...own, ...theme?.tokens } } });
  return [
    ['script', { src: widgetUrl, defer: '' }],
    // As text in a page, a "<" could end the script early.
    ['script', { type: 'module' }, `(${startChat})(${settings.replaceAll('<', '\\u003c')})`],
  ];
}

/**
 * Runs in the browser, as text, so it can't use anything outside it. Opens the
 * chat in the page's language, light or dark like the page, and follows both:
 * VitePress changes them without loading a page.
 */
export function startChat(config: WidgetConfig): void {
  const page = document.documentElement;
  let lang: string | undefined;
  let mode: 'light' | 'dark' | undefined;
  const follow = () => {
    const chat = (window as { ChatCops?: { init(config: WidgetConfig): void; update(changes: Pick<WidgetConfig, 'theme'>): void } }).ChatCops;
    // A content blocker can stop the widget.
    if (!chat) return;
    const before = mode;
    mode = page.classList.contains('dark') ? 'dark' : 'light';
    const theme = { mode, ...config.theme };
    if (lang !== page.lang) {
      lang = page.lang;
      chat.init({ locale: lang, ...config, theme });
    } else if (mode !== before) {
      chat.update({ theme });
    }
  };
  follow();
  new MutationObserver(follow).observe(page, { attributeFilter: ['class', 'lang'] });
}
