import { chatTags, type ChatOptions } from '@chatcops/widget/tags';
import type { HeadConfig } from 'vitepress';

/** The colors of VitePress's own buttons, so the chat follows the site's. */
const COLORS = {
  accent: 'var(--vp-button-brand-bg, #3451b2)',
  'accent-contrast': 'var(--vp-button-brand-bg, #3451b2)',
  'accent-hover': 'var(--vp-button-brand-hover-bg, #3a5ccc)',
  'on-accent': 'var(--vp-button-brand-text, #ffffff)',
};

/** The chat's scripts, as entries for VitePress's `head`. */
export function chatHead(chat: ChatOptions & { apiUrl: string }, widgetUrl?: string): HeadConfig[] {
  return chatTags(chat, { colors: COLORS, widgetUrl }).map(({ attrs, content }) => (content ? ['script', attrs, content] : ['script', attrs]));
}
