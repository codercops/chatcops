import type { WidgetTokens } from './theme.js';
import type { WidgetConfig } from './widget.js';

/** What a site generator's plugin can set for the chat: the options that are plain data. */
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

export interface ChatTagsOptions {
  /** The site's own colors, for when the options set no accent. */
  colors: WidgetTokens;
  /** Where the widget's script is. Default: version 1 from the jsDelivr CDN. */
  widgetUrl?: string;
}

/** A `<script>` for the page's head. */
export interface ScriptTag {
  attrs: Record<string, string>;
  content?: string;
}

const WIDGET = 'https://cdn.jsdelivr.net/npm/@chatcops/widget@1/dist/chatcops.min.js';

/**
 * The scripts that put the chat on every page of a site, for the plugins of
 * site generators. They run in this order, after the page is read. The chat is
 * in the page's language, light or dark like the page, and follows both.
 */
export function chatTags({ theme, ...config }: ChatOptions & { apiUrl: string }, { colors, widgetUrl = WIDGET }: ChatTagsOptions): ScriptTag[] {
  const settings = JSON.stringify({ ...config, theme: { ...theme, tokens: { ...(theme?.accent ? {} : colors), ...theme?.tokens } } });
  return [
    { attrs: { src: widgetUrl, defer: '' } },
    // As text in a page, a "<" could end the script early.
    { attrs: { type: 'module' }, content: `(${startChat})(${settings.replaceAll('<', '\\u003c')})` },
  ];
}

/**
 * Runs in the browser, as text, so it can't use anything outside it. Dark is
 * `data-theme="dark"` (Starlight, Docusaurus) or the class `dark` (VitePress).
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
    mode = (page.dataset.theme ?? page.className).split(' ').includes('dark') ? 'dark' : 'light';
    const theme = { mode, ...config.theme };
    if (lang !== page.lang) {
      lang = page.lang;
      chat.init({ locale: lang, ...config, theme });
    } else if (mode !== before) {
      chat.update({ theme });
    }
  };
  follow();
  new MutationObserver(follow).observe(page, { attributeFilter: ['class', 'data-theme', 'lang'] });
}
