import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatTags, startChat } from '../src/tags.js';
import type { WidgetConfig } from '../src/widget.js';

const page = document.documentElement;
const widget = { init: vi.fn(), update: vi.fn() };
const colors = { accent: 'var(--site-accent)' };
const config: WidgetConfig = { apiUrl: 'https://bot.acme.test/chat', theme: { tokens: { accent: 'red' } } };

beforeEach(() => {
  page.lang = 'en-US';
  page.className = '';
  delete page.dataset.theme;
  Object.assign(window, { ChatCops: widget });
});
afterEach(() => vi.clearAllMocks());

/** MutationObserver tells about a change a moment later. */
const changed = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('the chat on a page', () => {
  it("opens in the page's language and mode, and follows both", async () => {
    startChat(config);
    expect(widget.init).toHaveBeenCalledExactlyOnceWith({ ...config, locale: 'en-US', theme: { mode: 'light', tokens: { accent: 'red' } } });

    page.classList.add('dark');
    await changed();
    expect(widget.update).toHaveBeenCalledExactlyOnceWith({ theme: { mode: 'dark', tokens: { accent: 'red' } } });

    // Sites put other classes there too.
    page.classList.add('mac');
    await changed();
    expect(widget.update).toHaveBeenCalledOnce();

    page.lang = 'uk';
    await changed();
    expect(widget.init).toHaveBeenCalledTimes(2);
    expect(widget.init).toHaveBeenLastCalledWith(expect.objectContaining({ locale: 'uk', theme: { mode: 'dark', tokens: { accent: 'red' } } }));
  });

  it('reads the mode from data-theme when the site has one', async () => {
    page.dataset.theme = 'dark';
    startChat(config);
    expect(widget.init).toHaveBeenCalledWith(expect.objectContaining({ theme: { mode: 'dark', tokens: { accent: 'red' } } }));
    page.dataset.theme = 'light';
    await changed();
    expect(widget.update).toHaveBeenCalledExactlyOnceWith({ theme: { mode: 'light', tokens: { accent: 'red' } } });
  });

  it("keeps the site's own language and mode", () => {
    page.classList.add('dark');
    startChat({ ...config, locale: 'de', theme: { mode: 'light' } });
    expect(widget.init).toHaveBeenCalledWith(expect.objectContaining({ locale: 'de', theme: { mode: 'light' } }));
  });

  it("doesn't fail when something blocked the widget", () => {
    Object.assign(window, { ChatCops: undefined });
    expect(() => startChat(config)).not.toThrow();
  });

  it('works as text in a page', () => {
    const { content } = chatTags({ apiUrl: '/chat', suggestions: ['<b>'] }, { colors })[1];
    expect(content).not.toContain('<b>');
    new Function(content as string)();
    expect(widget.init).toHaveBeenCalledWith(expect.objectContaining({ apiUrl: '/chat', suggestions: ['<b>'] }));
  });
});

describe('chatTags', () => {
  const themeOf = (tags: ReturnType<typeof chatTags>) => {
    new Function(tags[1].content as string)();
    return widget.init.mock.lastCall?.[0].theme;
  };

  it("uses the site's colors, unless you choose an accent", () => {
    expect(themeOf(chatTags({ apiUrl: '/chat' }, { colors })).tokens).toEqual(colors);
    expect(themeOf(chatTags({ apiUrl: '/chat', theme: { accent: '#00aa55' } }, { colors }))).toEqual({ mode: 'light', accent: '#00aa55', tokens: {} });
  });

  it('can load the widget from your own site', () => {
    expect(chatTags({ apiUrl: '/chat' }, { colors, widgetUrl: '/chatcops/chatcops.min.js' })[0]).toEqual({ attrs: { src: '/chatcops/chatcops.min.js', defer: '' } });
  });
});
