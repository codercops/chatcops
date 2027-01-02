import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLoader, localeUrlFor, panelUrlFor, type PanelModule } from '../src/loader/loader.js';
import { Widget, type WidgetConfig } from '../src/widget.js';

/** The panel chunk, as the loader would import it, with a way to hold or fail the load. */
function panel() {
  let release: (() => void) | undefined;
  let held = false;
  let fail: Error | undefined;
  const load = vi.fn(
    () =>
      new Promise<PanelModule>((resolvePanel, reject) => {
        const done = () => (fail ? reject(fail) : resolvePanel({ Widget }));
        if (held) release = done;
        else done();
      })
  );
  return {
    load,
    hold: () => (held = true),
    release: () => release?.(),
    failWith: (error: Error) => (fail = error),
    succeed: () => (fail = undefined),
  };
}

const host = () => document.querySelector('#chatcops-root') as HTMLElement | null;
const shadow = () => host()?.shadowRoot ?? null;
const launcherButton = () => shadow()?.querySelector('.cc-fab') as HTMLButtonElement | null;
const settle = () => new Promise((resolveTick) => setTimeout(resolveTick, 0));

beforeEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the script tag loader', () => {
  it.each([
    [{ dir: 'rtl' }, 'rtl'],
    [{ locale: 'ar-EG' }, 'rtl'],
    [{ locale: 'en-US' }, 'ltr'],
  ])('sets launcher direction for %j', (config, expected) => {
    const { load } = panel();
    const loader = createLoader(load);
    loader.init({ apiUrl: 'https://api.test/chat', ...config });
    expect(host()?.dir).toBe(expected);
    loader.destroy();
  });

  it('draws nothing with launcher: false, and loads the chat when the page opens it', async () => {
    vi.useFakeTimers();
    const { load } = panel();
    const loader = createLoader(load);
    loader.init({ apiUrl: 'https://api.test/chat', launcher: false, welcomeBubble: { text: 'Need help?', delay: 0 } });
    loader.update({ theme: { mode: 'dark' } });
    await vi.advanceTimersByTimeAsync(5000);
    expect(host()).toBeNull();
    expect(load).not.toHaveBeenCalled();

    loader.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledOnce();
    expect(shadow()?.querySelector('.cc-panel.cc-visible')).not.toBeNull();
    expect(launcherButton()).toBeNull();
    expect(host()?.dataset.ccMode).toBe('dark');
    loader.destroy();
  });

  it('shows a launcher without loading the chat, touching storage or the network', () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem');
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const fetch = vi.spyOn(globalThis, 'fetch');
    const { load } = panel();
    const loader = createLoader(load);

    loader.init({ apiUrl: 'https://api.test/chat', theme: { accent: '#16a34a', position: 'bottom-left' } });

    expect(launcherButton()).not.toBeNull();
    expect(launcherButton()?.getAttribute('aria-label')).toBe('Open chat');
    expect(launcherButton()?.classList.contains('cc-left')).toBe(true);
    expect(shadow()?.querySelector('style')?.hasAttribute('nonce')).toBe(false);
    expect(host()?.style.getPropertyValue('--cc-theme-accent')).toBe('#16a34a');
    expect(shadow()?.querySelector('.cc-panel')).toBeNull();
    expect(load).not.toHaveBeenCalled();
    expect(getItem).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    loader.destroy();
  });

  it('applies the configured nonce to launcher and panel styles', async () => {
    const { load } = panel();
    const loader = createLoader(load);
    loader.init({ apiUrl: 'https://api.test/chat', nonce: 'request-nonce' });

    expect(shadow()?.querySelector('style')?.nonce).toBe('request-nonce');
    loader.open();
    await settle();
    expect(shadow()?.querySelector('style')?.nonce).toBe('request-nonce');

    loader.destroy();
  });

  it('uses the script nonce for launcher and panel styles when manual init omits it', async () => {
    const script = document.createElement('script');
    script.nonce = 'script-nonce';
    Object.defineProperty(document, 'currentScript', { value: script, configurable: true });
    const { load } = panel();
    const loader = createLoader(load);
    Object.defineProperty(document, 'currentScript', { value: null, configurable: true });

    loader.init({ apiUrl: 'https://api.test/chat' });

    expect(shadow()?.querySelector('style')?.nonce).toBe('script-nonce');
    loader.open();
    await settle();
    expect(shadow()?.querySelector('style')?.nonce).toBe('script-nonce');
    loader.destroy();
  });

  it('prefers an explicit nonce over the script nonce', () => {
    const script = document.createElement('script');
    script.nonce = 'script-nonce';
    Object.defineProperty(document, 'currentScript', { value: script, configurable: true });
    const { load } = panel();
    const loader = createLoader(load);
    Object.defineProperty(document, 'currentScript', { value: null, configurable: true });

    loader.init({ apiUrl: 'https://api.test/chat', nonce: 'config-nonce' });

    expect(shadow()?.querySelector('style')?.nonce).toBe('config-nonce');
    loader.destroy();
  });

  it('does not add a nonce when the script has none', () => {
    const script = document.createElement('script');
    Object.defineProperty(document, 'currentScript', { value: script, configurable: true });
    const { load } = panel();
    const loader = createLoader(load);
    Object.defineProperty(document, 'currentScript', { value: null, configurable: true });

    loader.init({ apiUrl: 'https://api.test/chat' });

    expect(shadow()?.querySelector('style')?.hasAttribute('nonce')).toBe(false);
    loader.destroy();
  });

  it('starts loading the chat when the launcher is hovered or focused', () => {
    const { load } = panel();
    const loader = createLoader(load);
    loader.init({ apiUrl: 'https://api.test/chat' });

    launcherButton()?.dispatchEvent(new Event('pointerenter'));
    expect(load).toHaveBeenCalledTimes(1);
    // Still the launcher: prefetching doesn't swap anything in.
    expect(shadow()?.querySelector('.cc-panel')).toBeNull();
    loader.destroy();
  });

  it('asks the chat to prefetch what the config needs once it has loaded on hover', async () => {
    const prefetch = vi.fn();
    const load = vi.fn(() => Promise.resolve({ Widget, prefetch }));
    const loader = createLoader(load);
    const config = { apiUrl: 'https://api.test/chat', preChatForm: { enabled: true, fields: [] } };
    loader.init(config);

    launcherButton()?.dispatchEvent(new Event('focus'));
    await settle();
    expect(prefetch).toHaveBeenCalledWith(config);
    loader.destroy();
  });

  it('swaps in the chat on click and opens it, with handlers registered before', async () => {
    const { load } = panel();
    const loader = createLoader(load);
    const opened = vi.fn();
    loader.on('open', opened);
    loader.init({ apiUrl: 'https://api.test/chat', strings: { openChat: 'Chat with us' } });
    expect(launcherButton()?.getAttribute('aria-label')).toBe('Chat with us');

    launcherButton()?.click();
    await settle();

    expect(document.querySelectorAll('.chatcops-root')).toHaveLength(1);
    expect(shadow()?.querySelector('.cc-panel.cc-visible')).not.toBeNull();
    expect(opened).toHaveBeenCalledTimes(1);
    loader.destroy();
    expect(document.querySelector('.chatcops-root')).toBeNull();
  });

  it('opens on open() and loads the chat only once for several calls', async () => {
    const { load } = panel();
    const loader = createLoader(load);
    loader.init({ apiUrl: 'https://api.test/chat' });

    loader.open();
    loader.open();
    await settle();

    expect(load).toHaveBeenCalledTimes(1);
    expect(shadow()?.querySelector('.cc-panel.cc-visible')).not.toBeNull();
    loader.close();
    expect(shadow()?.querySelector('.cc-panel.cc-visible')).toBeNull();
    loader.destroy();
  });

  it('loads an inline chat right away', async () => {
    const container = document.createElement('div');
    container.id = 'inline-box';
    document.body.appendChild(container);
    const { load } = panel();
    const loader = createLoader(load);

    loader.init({ apiUrl: 'https://api.test/chat', mode: 'inline', container: '#inline-box' });
    await settle();

    expect(load).toHaveBeenCalledTimes(1);
    expect(container.querySelector('#chatcops-root')?.shadowRoot?.querySelector('.cc-panel.cc-inline')).not.toBeNull();
    loader.destroy();
  });

  it('runs autoOpen itself, and the chat it loads does not open again', async () => {
    vi.useFakeTimers();
    const { load } = panel();
    const loader = createLoader(load);
    const opened = vi.fn();
    loader.on('open', opened);
    loader.init({ apiUrl: 'https://api.test/chat', autoOpen: 500 });

    await vi.advanceTimersByTimeAsync(499);
    expect(load).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(opened).toHaveBeenCalledTimes(1);

    loader.close();
    await vi.advanceTimersByTimeAsync(5000);
    expect(opened).toHaveBeenCalledTimes(1);
    loader.destroy();
  });

  describe('a delay that setTimeout cannot hold', () => {
    const MAX = 2_147_483_647;
    const DAY = 86_400_000;

    it.each([3_000_000_000, Number.POSITIVE_INFINITY])('does not run autoOpen at once for %s, and waits for the longest delay there is', async (autoOpen) => {
      vi.useFakeTimers();
      const { load } = panel();
      const loader = createLoader(load);
      const opened = vi.fn();
      loader.on('open', opened);
      loader.init({ apiUrl: 'https://api.test/chat', autoOpen });

      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(DAY);
      expect(opened).not.toHaveBeenCalled();
      expect(load).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(MAX - DAY);
      expect(opened).toHaveBeenCalledTimes(1);
      loader.destroy();
    });

    it.each([Number.NaN, -1, -3000, Number.NEGATIVE_INFINITY, '500', null, false])('never runs autoOpen for %j', async (autoOpen) => {
      vi.useFakeTimers();
      const { load } = panel();
      const loader = createLoader(load);
      const opened = vi.fn();
      loader.on('open', opened);
      loader.init({ apiUrl: 'https://api.test/chat', autoOpen: autoOpen as never });

      await vi.advanceTimersByTimeAsync(MAX);
      expect(opened).not.toHaveBeenCalled();
      expect(load).not.toHaveBeenCalled();
      loader.destroy();
    });

    it('still runs autoOpen at once for true and for 0', async () => {
      vi.useFakeTimers();
      for (const autoOpen of [true, 0]) {
        const { load } = panel();
        const loader = createLoader(load);
        const opened = vi.fn();
        loader.on('open', opened);
        loader.init({ apiUrl: 'https://api.test/chat', autoOpen });
        await vi.advanceTimersByTimeAsync(0);
        expect(opened, String(autoOpen)).toHaveBeenCalledTimes(1);
        loader.destroy();
      }
    });

    it.each([Number.NaN, -1, -3000, Number.NEGATIVE_INFINITY, '2000', null])(
      'loads the chat for the bubble after the default 3000 ms when its delay is %j',
      async (delay) => {
        vi.useFakeTimers();
        const { load } = panel();
        const loader = createLoader(load);
        loader.init({ apiUrl: 'https://api.test/chat', welcomeBubble: { text: 'Need help?', delay: delay as never } });

        await vi.advanceTimersByTimeAsync(0);
        expect(load).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(2998);
        expect(load).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(2);
        expect(load).toHaveBeenCalledTimes(1);
        loader.destroy();
      },
    );

    it.each([3_000_000_000, Number.POSITIVE_INFINITY])('does not load the chat at once for a bubble delay of %s', async (delay) => {
      vi.useFakeTimers();
      const { load } = panel();
      const loader = createLoader(load);
      loader.init({ apiUrl: 'https://api.test/chat', welcomeBubble: { text: 'Need help?', delay } });

      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(DAY);
      expect(load).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(MAX - DAY);
      expect(load).toHaveBeenCalledTimes(1);
      loader.destroy();
    });
  });

  it('loads the chat when the welcome bubble is due, and shows the bubble then', async () => {
    vi.useFakeTimers();
    const { load } = panel();
    const loader = createLoader(load);
    loader.init({ apiUrl: 'https://api.test/chat', welcomeBubble: { text: 'Need help?', delay: 2000 } });

    await vi.advanceTimersByTimeAsync(1999);
    expect(load).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await vi.advanceTimersByTimeAsync(10);
    const bubble = shadow()?.querySelector('.cc-bubble');
    expect(bubble?.classList.contains('cc-visible')).toBe(true);
    expect(bubble?.querySelector('button.cc-bubble-trigger')?.textContent).toBe('Need help?');
    loader.destroy();
  });

  it('keeps the launcher and says so when the chat fails to load, then retries on the next click', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const chunk = panel();
    chunk.failWith(new Error('Failed to fetch dynamically imported module'));
    const loader = createLoader(chunk.load);
    loader.init({ apiUrl: 'https://api.test/chat' });

    launcherButton()?.click();
    await settle();

    expect(launcherButton()?.dataset.state).toBe('error');
    expect(launcherButton()?.getAttribute('aria-label')).toBe('Connection error. Please check your network.');
    expect(error).toHaveBeenCalledWith('[chatcops] The chat could not load:', 'Failed to fetch dynamically imported module');

    chunk.succeed();
    launcherButton()?.click();
    await settle();
    expect(shadow()?.querySelector('.cc-panel.cc-visible')).not.toBeNull();
    loader.destroy();
  });

  it('does nothing with a chat that finishes loading after destroy() or a new init()', async () => {
    const chunk = panel();
    chunk.hold();
    const loader = createLoader(chunk.load);
    loader.init({ apiUrl: 'https://api.test/chat', siteId: 'first' });
    loader.open();
    loader.destroy();
    chunk.release();
    await settle();
    expect(document.querySelector('.chatcops-root')).toBeNull();
  });

  it('removes handlers with off() or the function on() returns', async () => {
    const { load } = panel();
    const loader = createLoader(load);
    const kept = vi.fn();
    const removed = vi.fn();
    loader.on('open', kept);
    const unsubscribe = loader.on('open', removed);
    unsubscribe();
    loader.init({ apiUrl: 'https://api.test/chat' });
    loader.open();
    await settle();

    expect(kept).toHaveBeenCalledTimes(1);
    expect(removed).not.toHaveBeenCalled();
    loader.off('open', kept);
    loader.close();
    loader.open();
    expect(kept).toHaveBeenCalledTimes(1);
    loader.destroy();
  });
});

describe('translations in the loader', () => {
  const welcome = () => shadow()?.querySelector('.cc-message-assistant')?.textContent;

  it("loads the strings for the locale with the chat, and the site's own strings still win", async () => {
    const { load } = panel();
    const loadLocale = vi.fn(() => Promise.resolve({ default: { welcomeMessage: 'Wie kann ich helfen?', sendButton: 'Senden' } }));
    const loader = createLoader(load, loadLocale);
    loader.init({ apiUrl: 'https://api.test/chat', locale: 'de', strings: { sendButton: 'Los' } });
    expect(loadLocale).not.toHaveBeenCalled();

    loader.open();
    await settle();
    expect(loadLocale).toHaveBeenCalledWith('de');
    expect(welcome()).toContain('Wie kann ich helfen?');
    expect(shadow()?.querySelector('.cc-send-btn')?.getAttribute('aria-label')).toBe('Los');
    loader.destroy();
  });

  it('starts loading the strings on hover, once', async () => {
    const { load } = panel();
    const loadLocale = vi.fn(() => Promise.resolve({ default: { welcomeMessage: 'Bonjour' } }));
    const loader = createLoader(load, loadLocale);
    loader.init({ apiUrl: 'https://api.test/chat', locale: 'fr' });

    launcherButton()?.dispatchEvent(new Event('pointerenter'));
    expect(loadLocale).toHaveBeenCalledTimes(1);
    loader.open();
    await settle();
    expect(loadLocale).toHaveBeenCalledTimes(1);
    expect(welcome()).toContain('Bonjour');
    loader.destroy();
  });

  it('opens in English, with a warning, when the strings fail to load', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { load } = panel();
    const loader = createLoader(load, () => Promise.reject(new Error('404')));
    loader.init({ apiUrl: 'https://api.test/chat', locale: 'qq' });

    loader.open();
    await settle();
    expect(welcome()).toContain('How can I help you today?');
    expect(warn).toHaveBeenCalledWith('[chatcops] The "qq" strings could not load, so the chat is in English:', '404');
    loader.destroy();
  });

  it('ignores a file without a strings object', async () => {
    const { load } = panel();
    const loader = createLoader(load, () => Promise.resolve({ default: 'nope' as never }));
    loader.init({ apiUrl: 'https://api.test/chat', locale: 'xx' });
    loader.open();
    await settle();
    expect(welcome()).toContain('How can I help you today?');
    loader.destroy();
  });

  it('passes the loaded translation via strings when the welcome bubble is due', async () => {
    vi.useFakeTimers();
    let passedConfig: WidgetConfig | undefined;
    class SpiedWidget extends Widget {
      constructor(config: WidgetConfig) {
        super(config);
        passedConfig = config;
      }
    }
    const load = vi.fn(() => Promise.resolve({ Widget: SpiedWidget as unknown as typeof Widget }));
    const loadLocale = vi.fn(() => Promise.resolve({ default: { welcomeBubbleDefault: 'Brauchen Sie Hilfe?' } }));
    const loader = createLoader(load, loadLocale);
    loader.init({ apiUrl: 'https://api.test/chat', locale: 'de', welcomeBubble: {} });

    await vi.advanceTimersByTimeAsync(3000);
    expect(loadLocale).toHaveBeenCalledWith('de');
    expect(passedConfig?.strings).toEqual(expect.objectContaining({ welcomeBubbleDefault: 'Brauchen Sie Hilfe?' }));
    const bubble = shadow()?.querySelector('.cc-bubble');
    expect(bubble?.querySelector('.cc-bubble-trigger')?.textContent).toBe('Brauchen Sie Hilfe?');
    loader.destroy();
  });
});

describe('localeUrlFor', () => {
  const panelUrl = 'https://cdn.jsdelivr.net/npm/@chatcops/widget@0.7.0/dist/chatcops.panel.js?v=0.7.0';
  it.each([
    ['de', 'https://cdn.jsdelivr.net/npm/@chatcops/widget@0.7.0/dist/locales/de.js?v=0.7.0'],
    ['pt-BR', 'https://cdn.jsdelivr.net/npm/@chatcops/widget@0.7.0/dist/locales/pt.js?v=0.7.0'],
    ['zh_Hant', 'https://cdn.jsdelivr.net/npm/@chatcops/widget@0.7.0/dist/locales/zh.js?v=0.7.0'],
    ['FIL', 'https://cdn.jsdelivr.net/npm/@chatcops/widget@0.7.0/dist/locales/fil.js?v=0.7.0'],
  ])('%s', (locale, url) => {
    expect(localeUrlFor(panelUrl, locale)).toBe(url);
  });

  it.each(['en', 'en-GB', '', '../x', 'toolongcode'])('has no file for %j', (locale) => {
    expect(localeUrlFor(panelUrl, locale)).toBeUndefined();
  });
});

describe('panelUrlFor', () => {
  it.each([
    ['https://cdn.jsdelivr.net/npm/@chatcops/widget/dist/chatcops.min.js', 'https://cdn.jsdelivr.net/npm/@chatcops/widget/dist/chatcops.panel.js?v=0.7.0'],
    ['https://cdn.jsdelivr.net/npm/@chatcops/widget@0.7.0/dist/chatcops.min.js', 'https://cdn.jsdelivr.net/npm/@chatcops/widget@0.7.0/dist/chatcops.panel.js?v=0.7.0'],
    // The bare package URL a CDN serves the main file from.
    ['https://cdn.jsdelivr.net/npm/@chatcops/widget', 'https://cdn.jsdelivr.net/npm/@chatcops/widget/dist/chatcops.panel.js?v=0.7.0'],
    ['https://cdn.jsdelivr.net/npm/@chatcops/widget@0.7/', 'https://cdn.jsdelivr.net/npm/@chatcops/widget@0.7/dist/chatcops.panel.js?v=0.7.0'],
    ['https://unpkg.com/@chatcops/widget@0.7.0', 'https://unpkg.com/@chatcops/widget@0.7.0/dist/chatcops.panel.js?v=0.7.0'],
    // Self-hosted, renamed, with a cache-busting query.
    ['https://acme.test/assets/chat.js?v=3', 'https://acme.test/assets/chatcops.panel.js?v=0.7.0'],
  ])('%s', (loader, panelUrl) => {
    expect(panelUrlFor(loader, '0.7.0')).toBe(panelUrl);
  });
});

describe('the built loader (dist/chatcops.min.js)', () => {
  it('sets window.ChatCops and shows the launcher from the script tag alone', () => {
    const code = readFileSync(resolve(__dirname, '../dist/chatcops.min.js'), 'utf-8');
    const script = document.createElement('script');
    script.dataset.apiUrl = 'https://api.test/chat';
    // Not added to the page, so nothing tries to fetch it; currentScript is all the loader reads.
    script.src = 'https://cdn.test/npm/@chatcops/widget/dist/chatcops.min.js';
    Object.defineProperty(document, 'readyState', { value: 'complete', configurable: true });
    Object.defineProperty(document, 'currentScript', { value: script, configurable: true });

    window.eval(code);

    const api = (window as unknown as { ChatCops: Record<string, unknown> }).ChatCops;
    for (const method of ['init', 'open', 'close', 'destroy', 'on', 'off']) expect(typeof api[method]).toBe('function');
    expect(launcherButton()).not.toBeNull();
    // The panel URL carries this package's version, for caches (see panelUrlFor).
    const { version } = JSON.parse(readFileSync(resolve(__dirname, '../package.json'), 'utf-8')) as { version: string };
    expect(code).toContain('chatcops.panel.js');
    expect(code).toContain(`"${version}"`);
    (api.destroy as () => void)();
    Object.defineProperty(document, 'currentScript', { value: null, configurable: true });
  });
});
