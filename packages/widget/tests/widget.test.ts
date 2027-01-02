import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Widget, type WidgetEventType } from '../src/widget.js';
import { mockChatStream } from './helpers/stream.js';
import { ConversationStorage } from '../src/storage.js';

type WidgetInternals = {
  client: {
    sendMessage: ReturnType<typeof vi.fn>;
  };
  shadow: ShadowRoot;
  messages: Array<{
    id: string;
    role: 'user' | 'assistant';
    content: string;
    status?: 'streaming' | 'complete' | 'error';
    errorType?: 'rate_limit' | 'network' | 'provider_error' | 'timeout';
  }>;
  saveHistory(): void;
  isStreaming: boolean;
  userData?: Record<string, string>;
  showChatView(): void;
  handleSend(text: string): Promise<void>;
  handleRetry(messageId: string): Promise<void>;
  handleRegenerate(messageId: string): Promise<void>;
  handlePreChatSubmit(data: Record<string, string>): void;
};

function getInternals(widget: Widget): WidgetInternals {
  return widget as unknown as WidgetInternals;
}

describe('Widget', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    document.documentElement.removeAttribute('style');
    localStorage.clear();
    sessionStorage.clear();
  });

  it('opens from your own button with launcher: false, and gives it the focus back', () => {
    document.body.innerHTML = '<button id="ask">Ask AI</button><button id="other">Other</button>';
    const [ask, other] = [...document.querySelectorAll('button')];
    const widget = new Widget({ apiUrl: 'https://api.test/chat', launcher: false, welcomeBubble: { delay: 0 } });
    widget.init();
    const { shadow } = getInternals(widget);
    expect(shadow.querySelector('.cc-fab, .cc-bubble')).toBeNull();

    ask.focus();
    widget.open();
    // Already open: the button is still where the visitor came from.
    widget.open();
    shadow.querySelector<HTMLElement>('.cc-header-close')?.click();
    expect(document.activeElement).toBe(ask);

    // The visitor moved on to something else on the page, so the focus stays there.
    widget.open();
    other.focus();
    widget.close();
    expect(document.activeElement).toBe(other);
    widget.destroy();
  });

  it('shows the AI disclosure first by default, with its text and link from the config', () => {
    const note = () => getInternals(widget).shadow.querySelector('.cc-messages')?.firstElementChild;
    let widget = new Widget({ apiUrl: 'https://api.test/chat' });
    widget.init();
    expect(note()?.getAttribute('role')).toBe('note');
    expect(note()?.textContent).toBe("You're chatting with an AI assistant. It can make mistakes.");
    widget.destroy();

    widget = new Widget({ apiUrl: 'https://api.test/chat', disclosure: { text: 'Acme Bot is an AI.', learnMoreUrl: 'https://acme.test/ai' } });
    widget.init();
    expect(note()?.textContent).toBe('Acme Bot is an AI. Learn more');
    widget.destroy();
  });

  it('leaves the disclosure out with disclosure: false, and says who is responsible then', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const widget = new Widget({ apiUrl: 'https://api.test/chat', disclosure: false });
    widget.init();
    expect(getInternals(widget).shadow.querySelector('.cc-disclosure')).toBeNull();
    expect(info).toHaveBeenCalledWith(expect.stringContaining('Article 50'));
    widget.destroy();
    info.mockRestore();
  });

  it('sets locale-derived direction and language on the host', () => {
    const widget = new Widget({ apiUrl: 'https://api.test/chat', locale: 'ar' });
    widget.init();

    const host = document.querySelector('.chatcops-root');
    expect(host?.getAttribute('dir')).toBe('rtl');
    expect(host?.getAttribute('lang')).toBe('ar');

    widget.destroy();
  });

  it('keeps an explicit direction over the locale in inline mode', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const widget = new Widget({ apiUrl: 'https://api.test/chat', locale: 'he', dir: 'ltr', mode: 'inline', container });
    widget.init();

    expect(container.querySelector('.chatcops-root')?.getAttribute('dir')).toBe('ltr');
    expect(container.querySelector('.chatcops-root')?.getAttribute('lang')).toBe('he');

    widget.destroy();
  });

  it('reports malformed inline container selectors with a ChatCops error', () => {
    const widget = new Widget({
      apiUrl: 'https://api.test/chat',
      mode: 'inline',
      container: '[',
      siteId: 'invalid-container-selector',
    });

    expect(() => widget.init()).toThrowError('ChatCops: invalid container selector: [');
  });

  it('keeps the existing error when an inline container selector has no match', () => {
    const widget = new Widget({
      apiUrl: 'https://api.test/chat',
      mode: 'inline',
      container: '#missing-container',
      siteId: 'missing-container-selector',
    });

    expect(() => widget.init()).toThrowError('ChatCops: container element not found: #missing-container');
  });

  it('resolves a valid inline container selector', () => {
    const container = document.createElement('div');
    container.id = 'inline-container';
    document.body.appendChild(container);
    const widget = new Widget({ apiUrl: 'https://api.test/chat', mode: 'inline', container: '#inline-container' });

    widget.init();

    expect(container.querySelector('.chatcops-root')).not.toBeNull();
    widget.destroy();
  });

  afterEach(() => {
    document.documentElement.removeAttribute('style');
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('maxMessages', () => {
    const makeMessages = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        id: `message-${index}`,
        role: index % 2 === 0 ? 'user' as const : 'assistant' as const,
        content: `Message ${index}`,
      }));

    it('defaults to saving the latest 50 transcript messages', () => {
      const widget = new Widget({ apiUrl: '/chat', persistence: 'local' });
      widget.init();
      getInternals(widget).messages = makeMessages(55);

      getInternals(widget).saveHistory();

      const saved = JSON.parse(localStorage.getItem('chatcops_conversation') ?? '{}');
      expect(saved.messages).toHaveLength(50);
      expect(saved.messages[0].id).toBe('message-5');
      widget.destroy();
    });

    it('saves only the latest messages for a positive safe-integer limit', () => {
      const widget = new Widget({ apiUrl: '/chat', persistence: 'local', maxMessages: 2 });
      widget.init();
      getInternals(widget).messages = makeMessages(5);

      getInternals(widget).saveHistory();

      const saved = JSON.parse(localStorage.getItem('chatcops_conversation') ?? '{}');
      expect(saved.messages.map((message: { id: string }) => message.id)).toEqual(['message-3', 'message-4']);
      widget.destroy();
    });

    it('saves no transcript messages at zero while keeping in-memory chat messages', () => {
      const widget = new Widget({ apiUrl: '/chat', persistence: 'local', maxMessages: 0 });
      widget.init();
      getInternals(widget).messages = makeMessages(3);

      getInternals(widget).saveHistory();

      const saved = JSON.parse(localStorage.getItem('chatcops_conversation') ?? '{}');
      expect(saved.messages).toEqual([]);
      expect(getInternals(widget).messages).toHaveLength(3);
      widget.destroy();
    });

    it.each([-1, -50, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
      'falls back to 50 for invalid maxMessages value %s',
      (maxMessages) => {
        const widget = new Widget({ apiUrl: '/chat', persistence: 'local', maxMessages });
        widget.init();
        getInternals(widget).messages = makeMessages(55);

        getInternals(widget).saveHistory();

        const saved = JSON.parse(localStorage.getItem('chatcops_conversation') ?? '{}');
        expect(saved.messages).toHaveLength(50);
        expect(saved.messages[0].id).toBe('message-5');
        widget.destroy();
      }
    );
  });

  it('moves to the conversation id the server gives with a session token, and saves history under it', async () => {
    const reply = [
      'data: {"type":"start","protocol":1,"conversationId":"server-id","messageId":"m1"}',
      'data: {"type":"text-delta","id":"t1","delta":"Hello"}',
      'data: {"type":"finish","reason":"stop"}',
      'data: [DONE]',
      '',
    ].join('\n\n');
    const fetch = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('{"error":{"code":"session_required"}}', { status: 401 }))
      .mockResolvedValueOnce(new Response('{"token":"tok","conversationId":"server-id","expiresAt":0}', { status: 200 }))
      .mockResolvedValueOnce(new Response(reply, { status: 200 }))
      .mockResolvedValueOnce(new Response(reply, { status: 200 }));
    const widget = new Widget({ apiUrl: 'https://api.test/chat' });
    widget.init();

    await getInternals(widget).handleSend('Hi');
    await getInternals(widget).handleSend('Again');

    expect(JSON.parse(String(fetch.mock.calls[3][1]?.body)).conversationId).toBe('server-id');
    expect(JSON.parse(localStorage.getItem('chatcops_conversation') ?? '{}').id).toBe('server-id');
    widget.destroy();
  });

  it('does not open after destroy when auto-open is delayed', () => {
    vi.useFakeTimers();
    const onOpen = vi.fn();
    const widget = new Widget({ apiUrl: 'https://api.test/chat', autoOpen: 100, onOpen });
    widget.init();
    widget.destroy();
    vi.advanceTimersByTime(100);
    expect(onOpen).not.toHaveBeenCalled();
  });

  describe('auto-open and the bubble delay', () => {
    const MAX = 2_147_483_647;
    const DAY = 86_400_000;
    const start = (config: Record<string, unknown>) => {
      const onOpen = vi.fn();
      const widget = new Widget({ apiUrl: 'https://api.test/chat', onOpen, ...config });
      widget.init();
      return { widget, onOpen };
    };
    const bubbleOf = (widget: Widget) => getInternals(widget).shadow.querySelector('.cc-bubble') as HTMLElement;

    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('opens at once for true and for 0, and after a valid delay', () => {
      for (const [autoOpen, at] of [[true, 0], [0, 0], [1000, 1000], [DAY, DAY], [MAX, MAX]] as const) {
        const { widget, onOpen } = start({ autoOpen });
        if (at > 0) {
          vi.advanceTimersByTime(at - 1);
          expect(onOpen, String(autoOpen)).not.toHaveBeenCalled();
        }
        vi.advanceTimersByTime(at === 0 ? 0 : 1);
        expect(onOpen, String(autoOpen)).toHaveBeenCalledTimes(1);
        widget.destroy();
      }
    });

    it.each([3_000_000_000, Number.MAX_SAFE_INTEGER, Number.POSITIVE_INFINITY])(
      'does not open at once for an autoOpen delay of %s, which is past what setTimeout holds',
      (autoOpen) => {
        const { widget, onOpen } = start({ autoOpen });
        vi.advanceTimersByTime(0);
        vi.advanceTimersByTime(DAY);
        expect(onOpen).not.toHaveBeenCalled();
        // It waits for the longest delay there is.
        vi.advanceTimersByTime(MAX - DAY);
        expect(onOpen).toHaveBeenCalledTimes(1);
        widget.destroy();
      },
    );

    it.each([Number.NaN, -1, -3000, Number.NEGATIVE_INFINITY, '500', null, false])('never auto-opens for autoOpen %j', (autoOpen) => {
      const { widget, onOpen } = start({ autoOpen });
      vi.advanceTimersByTime(MAX);
      expect(onOpen).not.toHaveBeenCalled();
      widget.destroy();
    });

    it('shows the bubble after a valid delay, and at once for 0', () => {
      for (const delay of [0, 1500]) {
        // The bubble shows once per browser, so each one starts clean.
        localStorage.clear();
        const { widget } = start({ welcomeBubble: { text: 'Hi', delay } });
        if (delay) {
          vi.advanceTimersByTime(delay - 1);
          expect(bubbleOf(widget).classList.contains('cc-visible'), String(delay)).toBe(false);
        }
        vi.advanceTimersByTime(delay ? 1 : 0);
        expect(bubbleOf(widget).classList.contains('cc-visible'), String(delay)).toBe(true);
        widget.destroy();
      }
    });

    it.each([Number.NaN, -1, -3000, Number.NEGATIVE_INFINITY, '2000', null])(
      'uses the default of 3000 ms when the bubble delay is %j',
      (delay) => {
        const { widget } = start({ welcomeBubble: { text: 'Hi', delay } });
        vi.advanceTimersByTime(0);
        expect(bubbleOf(widget).classList.contains('cc-visible')).toBe(false);
        vi.advanceTimersByTime(2998);
        expect(bubbleOf(widget).classList.contains('cc-visible')).toBe(false);
        vi.advanceTimersByTime(2);
        expect(bubbleOf(widget).classList.contains('cc-visible')).toBe(true);
        widget.destroy();
      },
    );

    it.each([3_000_000_000, Number.POSITIVE_INFINITY])('does not show the bubble at once for a delay of %s', (delay) => {
      const { widget } = start({ welcomeBubble: { text: 'Hi', delay } });
      vi.advanceTimersByTime(0);
      vi.advanceTimersByTime(DAY);
      expect(bubbleOf(widget).classList.contains('cc-visible')).toBe(false);
      vi.advanceTimersByTime(MAX - DAY);
      expect(bubbleOf(widget).classList.contains('cc-visible')).toBe(true);
      widget.destroy();
    });

    it('shows the default text when welcomeBubble text is omitted, including translated strings', () => {
      const { widget } = start({ welcomeBubble: {} });
      vi.advanceTimersByTime(3001);
      const bubble = bubbleOf(widget);
      expect(bubble.classList.contains('cc-visible')).toBe(true);
      expect(bubble.querySelector('.cc-bubble-trigger')?.textContent).toBe('Need help? Chat with us!');
      widget.destroy();

      localStorage.clear();
      const translated = start({
        welcomeBubble: {},
        strings: { welcomeBubbleDefault: 'Brauchen Sie Hilfe? Schreiben Sie uns!' },
      });
      vi.advanceTimersByTime(3001);
      const translatedBubble = bubbleOf(translated.widget);
      expect(translatedBubble.classList.contains('cc-visible')).toBe(true);
      expect(translatedBubble.querySelector('.cc-bubble-trigger')?.textContent).toBe(
        'Brauchen Sie Hilfe? Schreiben Sie uns!'
      );
      translated.widget.destroy();

      localStorage.clear();
      const delayed = start({ welcomeBubble: { delay: 5000 } });
      vi.advanceTimersByTime(4999);
      expect(bubbleOf(delayed.widget).classList.contains('cc-visible')).toBe(false);
      vi.advanceTimersByTime(2);
      expect(bubbleOf(delayed.widget).classList.contains('cc-visible')).toBe(true);
      expect(bubbleOf(delayed.widget).querySelector('.cc-bubble-trigger')?.textContent).toBe('Need help? Chat with us!');
      delayed.widget.destroy();
    });
  });

  it.each(['bottom-right', 'bottom-left'] as const)(
    'restores the %s launcher state after closing from the panel header',
    (position) => {
      const onOpen = vi.fn();
      const onClose = vi.fn();
      const widget = new Widget({
        apiUrl: 'https://api.test/chat',
        theme: { position },
        onOpen,
        onClose,
      });
      widget.init();

      const root = getInternals(widget).shadow;
      const launcher = root.querySelector('.cc-fab') as HTMLButtonElement;
      const panel = root.querySelector('.cc-panel') as HTMLElement;
      const headerClose = root.querySelector('.cc-header-close') as HTMLButtonElement;

      launcher.click();
      expect(launcher.classList.contains('cc-open')).toBe(true);
      expect(panel.classList.contains('cc-visible')).toBe(true);

      headerClose.click();
      expect(launcher.classList.contains('cc-open')).toBe(false);
      expect(launcher.getAttribute('aria-label')).toBe('Open chat');
      expect(panel.classList.contains('cc-visible')).toBe(false);
      expect(onClose).toHaveBeenCalledOnce();

      launcher.click();
      expect(launcher.classList.contains('cc-open')).toBe(true);
      expect(panel.classList.contains('cc-visible')).toBe(true);
      expect(onOpen).toHaveBeenCalledTimes(2);
      widget.destroy();
    }
  );

  it('closes the popup on Escape and moves focus back to the FAB', () => {
    const widget = new Widget({ apiUrl: 'https://api.test/chat' });
    widget.init();

    const root = getInternals(widget).shadow;
    const launcher = root.querySelector('.cc-fab') as HTMLButtonElement;
    launcher.click();
    const textarea = root.querySelector('.cc-panel textarea') as HTMLElement;
    expect(root.activeElement).toBe(textarea);

    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(root.querySelector('.cc-panel')?.classList.contains('cc-visible')).toBe(false);
    expect(launcher.getAttribute('aria-expanded')).toBe('false');
    expect(root.activeElement).toBe(launcher);

    widget.destroy();
  });

  it('keeps the welcome bubble inert and hidden from screen readers until it shows', () => {
    vi.useFakeTimers();
    const widget = new Widget({ apiUrl: 'https://api.test/chat', welcomeBubble: { text: 'Hi there', delay: 1000 } });
    widget.init();

    const bubble = getInternals(widget).shadow.querySelector('.cc-bubble') as HTMLElement;
    expect(bubble.hasAttribute('inert')).toBe(true);
    expect(bubble.getAttribute('aria-hidden')).toBe('true');

    vi.advanceTimersByTime(1000);
    expect(bubble.hasAttribute('inert')).toBe(false);
    expect(bubble.hasAttribute('aria-hidden')).toBe(false);

    widget.open();
    expect(bubble.hasAttribute('inert')).toBe(true);
    expect(bubble.getAttribute('aria-hidden')).toBe('true');

    widget.destroy();
  });

  it('opens from the welcome text button, but only dismisses from the close button', () => {
    vi.useFakeTimers();
    const onOpen = vi.fn();
    const widget = new Widget({
      apiUrl: 'https://api.test/chat',
      welcomeBubble: { text: 'Need help?', delay: 1000, showOnce: false },
      onOpen,
    });
    widget.init();

    const root = getInternals(widget).shadow;
    const bubble = root.querySelector('.cc-bubble') as HTMLElement;
    const trigger = bubble.querySelector('.cc-bubble-trigger') as HTMLButtonElement;
    const close = bubble.querySelector('.cc-bubble-close') as HTMLButtonElement;
    expect(trigger.tagName).toBe('BUTTON');
    expect(trigger.type).toBe('button');
    expect(trigger.textContent).toBe('Need help?');
    expect(trigger.parentElement).toBe(bubble);
    expect(close.parentElement).toBe(bubble);
    expect(bubble.hasAttribute('inert')).toBe(true);

    vi.advanceTimersByTime(1000);
    expect(bubble.classList.contains('cc-visible')).toBe(true);
    expect(bubble.hasAttribute('inert')).toBe(false);
    bubble.click();
    expect(onOpen).not.toHaveBeenCalled();
    close.click();
    expect(onOpen).not.toHaveBeenCalled();
    expect(bubble.hasAttribute('inert')).toBe(true);
    widget.destroy();

    const second = new Widget({
      apiUrl: 'https://api.test/chat',
      welcomeBubble: { text: 'Need help?', delay: 1000, showOnce: false },
      onOpen,
    });
    second.init();
    vi.advanceTimersByTime(1000);
    const secondBubble = getInternals(second).shadow.querySelector('.cc-bubble') as HTMLElement;
    (secondBubble.querySelector('.cc-bubble-trigger') as HTMLButtonElement).click();
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(secondBubble.hasAttribute('inert')).toBe(true);
    expect(getInternals(second).shadow.querySelector('.cc-panel')?.classList.contains('cc-visible')).toBe(true);
    second.destroy();
  });

  it('shows configured suggestions in a labelled group in a new conversation', () => {
    const widget = new Widget({
      apiUrl: 'https://api.test/chat',
      suggestions: ['Compare plans', 'Book a demo'],
      strings: { suggestionsLabel: 'Popular questions' },
    });
    widget.init();
    widget.open();

    const root = getInternals(widget).shadow;
    const group = root.querySelector('.cc-suggestions');
    expect(group?.getAttribute('role')).toBe('group');
    expect(group?.getAttribute('aria-label')).toBe('Popular questions');
    expect(Array.from(group?.querySelectorAll('button') ?? []).map((button) => button.textContent))
      .toEqual(['Compare plans', 'Book a demo']);
    widget.destroy();
  });

  it('sends a selected suggestion and removes the suggestion row', () => {
    const widget = new Widget({ apiUrl: 'https://api.test/chat', suggestions: ['Compare plans'] });
    widget.init();
    widget.open();
    getInternals(widget).client.sendMessage = vi.fn().mockImplementation(async function* () {
      yield { done: true };
    });

    const root = getInternals(widget).shadow;
    (root.querySelector('.cc-suggestion') as HTMLButtonElement).click();
    expect(root.querySelector('.cc-suggestions')).toBeNull();
    expect(getInternals(widget).messages.some((message) => message.role === 'user' && message.content === 'Compare plans')).toBe(true);
    widget.destroy();
  });

  it('does not show suggestions for restored conversations with user messages or while the pre-chat form is open', async () => {
    localStorage.setItem('chatcops_conversation', JSON.stringify({
      id: 'restored',
      messages: [{ id: 'saved-user', role: 'user', content: 'Hi', timestamp: Date.now() }],
      updatedAt: Date.now(),
    }));
    const restoredWidget = new Widget({ apiUrl: '/chat', suggestions: ['Book a demo'] });
    restoredWidget.init();
    restoredWidget.open();
    expect(getInternals(restoredWidget).shadow.querySelector('.cc-suggestions')).toBeNull();
    restoredWidget.destroy();

    localStorage.clear();
    const preChatWidget = new Widget({
      apiUrl: '/chat',
      suggestions: ['Book a demo'],
      preChatForm: { enabled: true, fields: [{ name: 'email', label: 'Email', type: 'email' }] },
    });
    preChatWidget.init();
    preChatWidget.open();
    await vi.dynamicImportSettled();
    expect(getInternals(preChatWidget).shadow.querySelector('.cc-prechat')).not.toBeNull();
    expect(getInternals(preChatWidget).shadow.querySelector('.cc-suggestions')).toBeNull();
    preChatWidget.destroy();
  });

  it('shows suggestions after restoring a pre-chat-completed conversation with no messages', () => {
    new ConversationStorage().save({
      id: 'pre-chat-completed',
      messages: [],
      preChatDone: true,
      updatedAt: Date.now(),
    });
    const widget = new Widget({
      apiUrl: '/chat',
      suggestions: ['Book a demo'],
      preChatForm: { enabled: true, fields: [{ name: 'email', label: 'Email', type: 'email' }] },
    });
    widget.init();
    widget.open();

    expect(getInternals(widget).shadow.querySelector('.cc-suggestions')).not.toBeNull();
    widget.destroy();
  });

  it('hides suggestions when the visitor sends their first message', async () => {
    const widget = new Widget({ apiUrl: '/chat', suggestions: ['Book a demo'] });
    widget.init();
    widget.open();
    getInternals(widget).client.sendMessage = vi.fn().mockImplementation(async function* () {
      yield { done: true };
    });

    const root = getInternals(widget).shadow;
    expect(root.querySelector('.cc-suggestions')).not.toBeNull();
    await getInternals(widget).handleSend('Hello');
    expect(root.querySelector('.cc-suggestions')).toBeNull();
    widget.destroy();
  });

  it('strings: { closeButton } overrides the close aria-label on both the panel header and the FAB', () => {
    const widget = new Widget({
      apiUrl: 'https://api.test/chat',
      strings: { closeButton: 'Cerrar' },
    });
    widget.init();

    const root = getInternals(widget).shadow;
    const headerClose = root.querySelector('.cc-header-close') as HTMLButtonElement;
    const launcher = root.querySelector('.cc-fab') as HTMLButtonElement;

    expect(headerClose.getAttribute('aria-label')).toBe('Cerrar');

    launcher.click();
    expect(launcher.getAttribute('aria-label')).toBe('Cerrar');

    widget.destroy();
  });

  it('greeting: no name → shows site welcomeMessage as-is', () => {
    const widget = new Widget({
      apiUrl: 'https://api.test/chat',
      welcomeMessage: 'Welcome to Acme support.',
    });
    widget.init();

    getInternals(widget).showChatView();

    const welcome = getInternals(widget).messages.find((m) => m.id === 'welcome');
    expect(welcome?.content).toBe('Welcome to Acme support.');

    widget.destroy();
  });

  it('greeting: name + default locale → uses locale welcomeMessage', () => {
    const widget = new Widget({ apiUrl: 'https://api.test/chat' });
    widget.init();

    const internals = getInternals(widget);
    internals.messages.length = 0;
    internals.userData = { name: 'Alex' };
    internals.showChatView();

    const welcome = internals.messages.find((m) => m.id === 'welcome');
    expect(welcome?.content).toBe('Hi Alex! How can I help you today?');

    widget.destroy();
  });

  it('greeting: name + custom site welcomeMessage → site message is preserved', () => {
    const widget = new Widget({
      apiUrl: 'https://api.test/chat',
      welcomeMessage: 'Welcome to Acme support.',
    });
    widget.init();

    const internals = getInternals(widget);
    internals.messages.length = 0;
    internals.userData = { name: 'Alex' };
    internals.showChatView();

    const welcome = internals.messages.find((m) => m.id === 'welcome');
    expect(welcome?.content).toBe('Hi Alex! Welcome to Acme support.');

    widget.destroy();
  });

  it('greeting: dollar-sign patterns in name are not expanded by String.replace', () => {
    const widget = new Widget({ apiUrl: 'https://api.test/chat' });
    widget.init();

    const internals = getInternals(widget);
    internals.messages.length = 0;
    internals.userData = { name: 'A$&B' };
    internals.showChatView();

    const welcome = internals.messages.find((m) => m.id === 'welcome');
    expect(welcome?.content).toBe('Hi A$&B! How can I help you today?');

    widget.destroy();
  });

  it('fires the leadCaptured callback and event when the stream includes lead data', async () => {
    const onLeadCaptured = vi.fn();
    const widget = new Widget({
      apiUrl: 'https://api.test/chat',
      onLeadCaptured,
    });
    widget.init();

    const eventHandler = vi.fn();
    widget.on('leadCaptured', eventHandler);

    const sendMessage = vi.fn(async function* () {
      yield { leadCaptured: true, leadData: { email: 'lead@example.com' } };
      yield { content: 'Thanks, we will follow up soon.' };
      yield { done: true };
    });

    getInternals(widget).client.sendMessage = sendMessage;

    await getInternals(widget).handleSend('Hello');

    expect(onLeadCaptured).toHaveBeenCalledWith({ email: 'lead@example.com' });
    expect(eventHandler).toHaveBeenCalledWith({ email: 'lead@example.com' });
  });

  it('retries a failed message with the same user message id and replaces the error bubble', async () => {
    const widget = new Widget({
      apiUrl: 'https://api.test/chat',
    });
    widget.init();

    const sendMessage = vi.fn()
      .mockImplementationOnce(async function* () {
        yield { error: 'provider_error' };
      })
      .mockImplementationOnce(async function* () {
        yield { content: 'Recovered response' };
        yield { done: true };
      });

    getInternals(widget).client.sendMessage = sendMessage;

    await getInternals(widget).handleSend('Retry me');

    const firstUserMessage = getInternals(widget).messages.find((message) => message.role === 'user');
    const errorMessage = getInternals(widget).messages.find((message) => message.status === 'error');

    expect(firstUserMessage).toBeTruthy();
    expect(errorMessage).toBeTruthy();
    expect(getInternals(widget).shadow.querySelector('.cc-message-retry')).toBeTruthy();

    await getInternals(widget).handleRetry(errorMessage!.id);

    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(sendMessage.mock.calls[0]?.[0]).toMatchObject({
      message: 'Retry me',
      messageId: firstUserMessage?.id,
    });
    expect(sendMessage.mock.calls[1]?.[0]).toMatchObject({
      message: 'Retry me',
      messageId: firstUserMessage?.id,
    });

    expect(getInternals(widget).messages.some((message) => message.id === errorMessage!.id)).toBe(false);
    expect(getInternals(widget).messages.at(-1)).toMatchObject({
      role: 'assistant',
      content: 'Recovered response',
      status: 'complete',
    });
  });

  it('marks streamed assistant replies as ai generated, but not user or welcome messages', async () => {
    const widget = new Widget({ apiUrl: 'https://api.test/chat' });
    widget.init();
    getInternals(widget).showChatView();
    let streamingBubble: HTMLElement | null = null;
    getInternals(widget).client.sendMessage = vi.fn().mockImplementationOnce(async function* () {
      yield { content: 'Hel' };
      streamingBubble = getInternals(widget).shadow.querySelector('.cc-message-assistant[data-status="streaming"]');
      yield { content: 'lo' };
      yield { done: true };
    });

    await getInternals(widget).handleSend('Hi');

    const shadow = getInternals(widget).shadow;
    expect(streamingBubble?.dataset.aiGenerated).toBe('true');
    expect((shadow.querySelector('.cc-message-user') as HTMLElement).dataset.aiGenerated).toBeUndefined();
    const assistant = Array.from(shadow.querySelectorAll<HTMLElement>('.cc-message-assistant'));
    const welcome = assistant.find((el) => el.dataset.id === 'welcome');
    expect(welcome).toBeDefined();
    expect(welcome?.dataset.aiGenerated).toBeUndefined();
    expect(assistant.at(-1)?.dataset.aiGenerated).toBe('true');
  });

  it('announces a streamed reply once after completion, including repeated identical replies', async () => {
    const widget = new Widget({ apiUrl: 'https://api.test/chat' });
    widget.init();
    const shadow = getInternals(widget).shadow;
    const log = shadow.querySelector('.cc-messages') as HTMLElement;
    const announcement = shadow.querySelector('.cc-reply-announcement') as HTMLElement;
    const during: Array<[string | null, string | null]> = [];
    getInternals(widget).client.sendMessage = vi.fn().mockImplementation(async function* () {
      yield { content: '**Hello**' };
      during.push([log.getAttribute('aria-live'), announcement.textContent]);
      yield { content: ' world' };
      during.push([log.getAttribute('aria-live'), announcement.textContent]);
      yield { done: true };
    });

    await getInternals(widget).handleSend('Hi');
    expect(during).toEqual([['off', ''], ['off', '']]);
    expect(announcement.textContent).toBe('Hello world');
    expect(log.getAttribute('aria-live')).toBe('polite');

    await getInternals(widget).handleSend('Again');
    expect(during).toEqual([['off', ''], ['off', ''], ['off', ''], ['off', '']]);
    expect(announcement.textContent).toBe('Hello world');
    widget.destroy();
  });

  it.each([
    ['empty error', [{ error: 'provider_error' }], 'Something went wrong. Please try again.'],
    ['partial error', [{ content: 'Partial reply' }, { error: 'provider_error' }], 'Partial reply Something went wrong. Please try again.'],
    ['cut-off reply', [{ content: 'Partial reply' }, { error: 'cut_off' }], 'Partial reply The reply was cut off.'],
  ])('announces the %s once and restores the message log', async (_case, chunks, expected) => {
    const widget = new Widget({ apiUrl: 'https://api.test/chat' });
    widget.init();
    const shadow = getInternals(widget).shadow;
    const log = shadow.querySelector('.cc-messages') as HTMLElement;
    const announcement = shadow.querySelector('.cc-reply-announcement') as HTMLElement;
    getInternals(widget).client.sendMessage = vi.fn().mockImplementationOnce(async function* () {
      for (const chunk of chunks) {
        yield chunk;
        expect(log.getAttribute('aria-live')).toBe('off');
        expect(announcement.textContent).toBe('');
      }
    });

    await getInternals(widget).handleSend('Hi');
    expect(announcement.textContent).toBe(expected);
    expect(log.getAttribute('aria-live')).toBe('polite');
    widget.destroy();
  });

  it('announces a caught stream failure after partial content', async () => {
    const widget = new Widget({ apiUrl: 'https://api.test/chat' });
    widget.init();
    getInternals(widget).client.sendMessage = vi.fn().mockImplementationOnce(async function* () {
      yield { content: 'Partial reply' };
      throw new Error('network failed');
    });

    await getInternals(widget).handleSend('Hi');
    const shadow = getInternals(widget).shadow;
    expect(shadow.querySelector('.cc-reply-announcement')?.textContent).toBe('Partial reply Something went wrong. Please try again.');
    expect(shadow.querySelector('.cc-messages')?.getAttribute('aria-live')).toBe('polite');
    widget.destroy();
  });

  it('keeps the ai generated mark on failed, retried and regenerated replies', async () => {
    const widget = new Widget({ apiUrl: 'https://api.test/chat' });
    widget.init();
    getInternals(widget).client.sendMessage = vi.fn()
      .mockImplementationOnce(async function* () {
        yield { error: 'provider_error' };
      })
      .mockImplementationOnce(async function* () {
        yield { content: 'Recovered' };
        yield { done: true };
      })
      .mockImplementationOnce(async function* () {
        yield { content: 'Again' };
        yield { done: true };
      });
    const lastBubble = () => {
      const bubble = Array.from(getInternals(widget).shadow.querySelectorAll<HTMLElement>('.cc-message-assistant')).at(-1);
      if (!bubble) throw new Error('no assistant bubble');
      return bubble;
    };
    const lastMessageId = () => {
      const id = getInternals(widget).messages.at(-1)?.id;
      if (!id) throw new Error('no message');
      return id;
    };

    await getInternals(widget).handleSend('Hi');
    expect(lastBubble().dataset.status).toBe('error');
    expect(lastBubble().dataset.aiGenerated).toBe('true');

    await getInternals(widget).handleRetry(lastMessageId());
    expect(lastBubble().textContent).toContain('Recovered');
    expect(lastBubble().dataset.aiGenerated).toBe('true');

    await getInternals(widget).handleRegenerate(lastMessageId());
    expect(lastBubble().textContent).toContain('Again');
    expect(lastBubble().dataset.aiGenerated).toBe('true');
  });

  it.each([
    [{ error: 'rate_limit', retryAfterMs: 41_200 }, 'rate_limit', 'Too many messages. Please try again in 42 seconds.'],
    [{ error: 'rate_limit' }, 'rate_limit', 'Too many messages. Please wait a moment.'],
    [{ error: 'budget' }, 'budget', 'This chat has reached its limit.'],
    [{ error: 'budget_daily' }, 'budget_daily', 'The assistant has reached its limit for today. Please try again later.'],
    [{ error: 'unavailable' }, 'unavailable', 'The assistant is unavailable right now. Please try again later.'],
    [{ error: 'cut_off' }, 'cut_off', 'The reply was cut off.'],
    [{ error: 'HTTP 502' }, 'provider_error', 'Something went wrong. Please try again.'],
  ])('shows %o as %s with its own message', async (chunk, errorType, text) => {
    const widget = new Widget({ apiUrl: 'https://api.test/chat' });
    widget.init();
    getInternals(widget).client.sendMessage = vi.fn().mockImplementationOnce(async function* () {
      yield chunk;
    });

    await getInternals(widget).handleSend('Hi');

    expect(getInternals(widget).messages.at(-1)).toMatchObject({ status: 'error', errorType, content: text });
    widget.destroy();
  });

  it('takes the limit messages from strings', async () => {
    const widget = new Widget({ apiUrl: 'https://api.test/chat', strings: { errorRateLimitWait: 'Warte {seconds} Sekunden.' } });
    widget.init();
    getInternals(widget).client.sendMessage = vi.fn().mockImplementationOnce(async function* () {
      yield { error: 'rate_limit', retryAfterMs: 3000 };
    });
    await getInternals(widget).handleSend('Hi');
    expect(getInternals(widget).messages.at(-1)?.content).toBe('Warte 3 Sekunden.');
    widget.destroy();
  });

  it('keeps streamed text when an error arrives partway through and shows the error under it', async () => {
    const widget = new Widget({ apiUrl: 'https://api.test/chat' });
    widget.init();
    getInternals(widget).client.sendMessage = vi.fn().mockImplementationOnce(async function* () {
      yield { content: 'Here is the first half' };
      yield { content: ' of the answer' };
      yield { error: 'provider_error' };
    });

    await getInternals(widget).handleSend('Tell me everything');

    const failed = getInternals(widget).messages.at(-1)!;
    expect(failed).toMatchObject({ role: 'assistant', status: 'error', content: 'Here is the first half of the answer' });
    const bubbles = getInternals(widget).shadow.querySelectorAll('.cc-message-assistant');
    const bubble = bubbles[bubbles.length - 1];
    expect(bubble.querySelector('.cc-message-content')?.textContent).toContain('Here is the first half of the answer');
    expect(bubble.querySelector('.cc-message-error-note')?.textContent).toBeTruthy();
    expect(bubble.querySelector('.cc-message-retry')).toBeTruthy();
  });

  it('shows the error as the content when nothing streamed before it', async () => {
    const widget = new Widget({ apiUrl: 'https://api.test/chat' });
    widget.init();
    getInternals(widget).client.sendMessage = vi.fn().mockImplementationOnce(async function* () {
      yield { error: 'provider_error' };
    });

    await getInternals(widget).handleSend('Hi');

    const bubbles = getInternals(widget).shadow.querySelectorAll('.cc-message-assistant');
    const bubble = bubbles[bubbles.length - 1];
    expect(bubble.querySelector('.cc-message-content')?.textContent?.trim()).toBeTruthy();
    expect(bubble.querySelector('.cc-message-error-note')).toBeNull();
  });

  it('does not duplicate the bubble when the stream throws after some text', async () => {
    const widget = new Widget({ apiUrl: 'https://api.test/chat' });
    widget.init();
    getInternals(widget).client.sendMessage = vi.fn().mockImplementationOnce(async function* () {
      yield { content: 'Partial' };
      throw new Error('socket closed');
    });

    await getInternals(widget).handleSend('Hi');

    const ids = Array.from(getInternals(widget).shadow.querySelectorAll('.cc-message-assistant'))
      .map((el) => (el as HTMLElement).dataset.id);
    expect(new Set(ids).size).toBe(ids.length);
    const last = getInternals(widget).messages.at(-1)!;
    expect(last).toMatchObject({ status: 'error', content: 'Partial', errorType: 'network' });
  });

  it('regenerates the last assistant response and sends the regenerate flag', async () => {
    const widget = new Widget({
      apiUrl: 'https://api.test/chat',
    });
    widget.init();

    const sendMessage = vi.fn()
      .mockImplementationOnce(async function* () {
        yield { content: 'First response' };
        yield { done: true };
      })
      .mockImplementationOnce(async function* () {
        yield { content: 'Second response' };
        yield { done: true };
      });

    getInternals(widget).client.sendMessage = sendMessage;

    await getInternals(widget).handleSend('Regenerate me');

    const userMessage = getInternals(widget).messages.find((message) => message.role === 'user');
    const assistantMessage = getInternals(widget).messages.at(-1);

    expect(assistantMessage).toMatchObject({
      role: 'assistant',
      content: 'First response',
      status: 'complete',
    });
    expect(getInternals(widget).shadow.querySelector('.cc-message-regenerate')).toBeTruthy();

    await getInternals(widget).handleRegenerate(assistantMessage!.id);

    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(sendMessage.mock.calls[1]?.[0]).toMatchObject({
      message: 'Regenerate me',
      messageId: userMessage?.id,
      regenerate: true,
    });
    expect(getInternals(widget).messages.some((message) => message.id === assistantMessage!.id)).toBe(false);
    expect(getInternals(widget).messages.at(-1)).toMatchObject({
      role: 'assistant',
      content: 'Second response',
      status: 'complete',
    });
  });

  it("keeps the server's id for a v1 reply and regenerates it by that id", async () => {
    const widget = new Widget({ apiUrl: 'https://api.test/chat' });
    widget.init();
    const sendMessage = vi.fn()
      .mockImplementationOnce(async function* () {
        yield { messageId: 'srv-1' };
        yield { content: 'First' };
        yield { done: true };
      })
      .mockImplementationOnce(async function* () {
        yield { messageId: 'srv-2' };
        yield { content: 'Second' };
        yield { done: true };
      });
    getInternals(widget).client.sendMessage = sendMessage;

    await getInternals(widget).handleSend('Hi');
    const reply = getInternals(widget).messages.at(-1);
    expect(reply?.id).toBe('srv-1');
    expect(getInternals(widget).shadow.querySelector('[data-id="srv-1"]')).toBeTruthy();

    await getInternals(widget).handleRegenerate('srv-1');
    expect(sendMessage.mock.calls[1]?.[0]).toMatchObject({ regenerate: { assistantMessageId: 'srv-1' } });
    expect(getInternals(widget).messages.at(-1)).toMatchObject({ id: 'srv-2', content: 'Second' });
  });

  it('blocks retry and regenerate while streaming is active', async () => {
    const widget = new Widget({
      apiUrl: 'https://api.test/chat',
    });
    widget.init();
    widget.open();

    const sendMessage = vi.fn();
    getInternals(widget).client.sendMessage = sendMessage;

    getInternals(widget).messages.push(
      { id: 'user-1', role: 'user', content: 'Hello' },
      { id: 'assistant-1', role: 'assistant', content: 'Answer', status: 'complete' },
      { id: 'assistant-err', role: 'assistant', content: 'Failed', status: 'error', errorType: 'provider_error' }
    );

    getInternals(widget).isStreaming = true;

    await getInternals(widget).handleRetry('assistant-err');
    await getInternals(widget).handleRegenerate('assistant-1');

    expect(sendMessage).not.toHaveBeenCalled();
    expect(getInternals(widget).messages).toHaveLength(4);
  });

  it('keeps saved history and skips late callbacks when destroyed mid-stream', async () => {
    const onMessage = vi.fn();
    const onError = vi.fn();
    const widget = new Widget({
      apiUrl: 'https://api.test/chat',
      onMessage,
      onError,
    });
    widget.init();

    let releaseStream!: () => void;
    const streamGate = new Promise<void>((resolve) => {
      releaseStream = resolve;
    });

    const sendMessage = vi.fn()
      .mockImplementationOnce(async function* () {
        yield { content: 'First reply' };
        yield { done: true };
      })
      .mockImplementationOnce(async function* () {
        yield { content: 'Partial reply' };
        await streamGate;
        yield { content: ' and a late tail' };
        yield { done: true };
      });

    getInternals(widget).client.sendMessage = sendMessage;

    await getInternals(widget).handleSend('First question');
    expect(onMessage).toHaveBeenCalledTimes(2);

    const secondReply = getInternals(widget).handleSend('Second question');

    const messageEvent = vi.fn();
    const errorEvent = vi.fn();
    widget.on('message', messageEvent);
    widget.on('error', errorEvent);

    await vi.waitFor(() => {
      expect(getInternals(widget).shadow.textContent).toContain('Partial reply');
    });

    const secondCallOptions = sendMessage.mock.calls[1]?.[1] as { signal?: AbortSignal };
    const secondSignal = secondCallOptions?.signal;
    const signalAbortedBeforeDestroy = secondSignal?.aborted;
    const callsAtDestroy = onMessage.mock.calls.length;

    widget.destroy();

    releaseStream();
    await secondReply;

    expect(onMessage).toHaveBeenCalledTimes(callsAtDestroy);
    expect(onMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ content: expect.stringContaining('late tail') })
    );
    expect(messageEvent).not.toHaveBeenCalled();
    expect(errorEvent).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();

    const raw = localStorage.getItem('chatcops_conversation');
    expect(raw).toBeTruthy();
    const stored = JSON.parse(raw!);
    expect(stored.messages).toHaveLength(2);
    expect(stored.messages[0]).toMatchObject({ role: 'user', content: 'First question' });
    expect(stored.messages[1]).toMatchObject({ role: 'assistant', content: 'First reply' });
    expect(raw).not.toContain('Second question');
    expect(raw).not.toContain('late tail');

    expect(secondSignal).toBeInstanceOf(AbortSignal);
    expect(signalAbortedBeforeDestroy).toBe(false);
    expect(secondSignal?.aborted).toBe(true);
  });

  it('restores pre-chat userData and greets by name across widget recreation', async () => {
    const config = {
      apiUrl: 'https://api.test/chat',
      preChatForm: {
        enabled: true,
        fields: [{ name: 'name', label: 'Name', type: 'text' as const, required: true }],
      },
    };

    const widget1 = new Widget(config);
    widget1.init();
    widget1.open();

    getInternals(widget1).handlePreChatSubmit({ name: 'Jordan' });

    const welcome1 = getInternals(widget1).messages.find((m) => m.id === 'welcome');
    expect(welcome1?.content).toBe('Hi Jordan! How can I help you today?');

    widget1.destroy();

    const widget2 = new Widget(config);
    widget2.init();
    widget2.open();
    await vi.dynamicImportSettled();

    expect(getInternals(widget2).shadow.querySelector('.cc-prechat')).toBeNull();
    const welcome2 = getInternals(widget2).messages.find((m) => m.id === 'welcome');
    expect(welcome2?.content).toBe('Hi Jordan! How can I help you today?');

    const sendMessage = vi.fn().mockImplementation(async function* () {
      yield { content: 'Echo' };
      yield { done: true };
    });
    getInternals(widget2).client.sendMessage = sendMessage;

    await getInternals(widget2).handleSend('Hello after recreation');
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage.mock.calls[0]?.[0]).toMatchObject({
      message: 'Hello after recreation',
      userData: { name: 'Jordan' },
    });

    widget2.destroy();
  });

  it('stops sending userData once a v1 server has answered, since it keeps the answers', async () => {
    const widget = new Widget({
      apiUrl: 'https://api.test/chat',
      preChatForm: { enabled: true, fields: [{ name: 'name', label: 'Name', type: 'text' as const }] },
    });
    widget.init();
    getInternals(widget).handlePreChatSubmit({ name: 'Taylor' });
    const sendMessage = vi.fn().mockImplementation(async function* () {
      yield { messageId: crypto.randomUUID() };
      yield { content: 'Echo' };
      yield { done: true };
    });
    getInternals(widget).client.sendMessage = sendMessage;

    await getInternals(widget).handleSend('First');
    await getInternals(widget).handleSend('Second');
    expect(sendMessage.mock.calls[0]?.[0]).toMatchObject({ userData: { name: 'Taylor' } });
    expect(sendMessage.mock.calls[1]?.[0]).not.toHaveProperty('userData');
  });

  it('sends userData with every request to a 0.5 server, which needs it each time', async () => {
    const widget = new Widget({
      apiUrl: 'https://api.test/chat',
      preChatForm: {
        enabled: true,
        fields: [{ name: 'name', label: 'Name', type: 'text' as const }],
      },
    });
    widget.init();

    getInternals(widget).handlePreChatSubmit({ name: 'Taylor', email: 'taylor@example.com' });

    const sendMessage = vi.fn().mockImplementation(async function* () {
      yield { content: 'Echo' };
      yield { done: true };
    });
    getInternals(widget).client.sendMessage = sendMessage;

    await getInternals(widget).handleSend('First query');
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage.mock.calls[0]?.[0]).toMatchObject({
      message: 'First query',
      userData: { name: 'Taylor', email: 'taylor@example.com' },
    });

    await getInternals(widget).handleSend('Second query');
    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(sendMessage.mock.calls[1]?.[0]).toMatchObject({
      message: 'Second query',
      userData: { name: 'Taylor', email: 'taylor@example.com' },
    });

    const assistantMessage = getInternals(widget).messages.at(-1);
    expect(assistantMessage?.role).toBe('assistant');
    await getInternals(widget).handleRegenerate(assistantMessage!.id);
    expect(sendMessage).toHaveBeenCalledTimes(3);
    expect(sendMessage.mock.calls[2]?.[0]).toMatchObject({
      message: 'Second query',
      regenerate: true,
      userData: { name: 'Taylor', email: 'taylor@example.com' },
    });

    widget.destroy();
  });

  it('does not store or send form answers when preChatForm is disabled', async () => {
    new ConversationStorage().save({ id: 'c1', messages: [], userData: { name: 'IgnoredUser' }, preChatDone: true, updatedAt: Date.now() });

    const widget = new Widget({
      apiUrl: 'https://api.test/chat',
      preChatForm: {
        enabled: false,
        fields: [{ name: 'name', label: 'Name', type: 'text' as const }],
      },
    });
    widget.init();
    widget.open();
    await vi.dynamicImportSettled();

    expect(getInternals(widget).shadow.querySelector('.cc-prechat')).toBeNull();
    const welcome = getInternals(widget).messages.find((m) => m.id === 'welcome');
    expect(welcome?.content).toBe('How can I help you today?');
    expect(welcome?.content).not.toContain('IgnoredUser');

    const sendMessage = vi.fn().mockImplementation(async function* () {
      yield { content: 'Echo' };
      yield { done: true };
    });
    getInternals(widget).client.sendMessage = sendMessage;

    await getInternals(widget).handleSend('Test without preChat');
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage.mock.calls[0]?.[0].userData).toBeUndefined();

    widget.destroy();
  });

  it('handles storage failures gracefully during init and pre-chat submit', () => {
    const getItemSpy = vi.spyOn(sessionStorage, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });

    const widget1 = new Widget({
      apiUrl: 'https://api.test/chat',
      preChatForm: {
        enabled: true,
        fields: [{ name: 'name', label: 'Name', type: 'text' as const }],
      },
    });
    expect(() => widget1.init()).not.toThrow();
    widget1.destroy();

    getItemSpy.mockRestore();

    const widget2 = new Widget({
      apiUrl: 'https://api.test/chat',
      preChatForm: {
        enabled: true,
        fields: [{ name: 'name', label: 'Name', type: 'text' as const }],
      },
    });
    widget2.init();

    const setItemSpy = vi.spyOn(sessionStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceeded');
    });
    expect(() => getInternals(widget2).handlePreChatSubmit({ name: 'Morgan' })).not.toThrow();
    const welcome = getInternals(widget2).messages.find((m) => m.id === 'welcome');
    expect(welcome?.content).toBe('Hi Morgan! How can I help you today?');

    widget2.destroy();
    setItemSpy.mockRestore();
  });

  it('does not throw during init when {} is stored and shows the welcome message', () => {
    localStorage.setItem('chatcops_conversation', '{}');
    const widget = new Widget({ apiUrl: 'https://api.test/chat' });

    expect(() => widget.init()).not.toThrow();
    // A popup reads its saved conversation when it's opened, not before.
    expect(localStorage.getItem('chatcops_conversation')).toBe('{}');
    widget.open();

    const internals = getInternals(widget);
    const welcome = internals.messages.find((m) => m.id === 'welcome');
    expect(welcome).toBeDefined();
    expect(welcome?.content).toBe('How can I help you today?');
    expect(internals.shadow.querySelector('.cc-message-assistant')?.textContent).toContain('How can I help you today?');
    expect(localStorage.getItem('chatcops_conversation')).toBeNull();

    widget.destroy();
  });

  it('sends a chat request when pre-chat form is submitted with a message, and sends nothing when message is empty', async () => {
    // 1. Leaving message empty sends nothing
    const widgetEmpty = new Widget({
      apiUrl: 'https://api.test/chat',
      preChatForm: {
        enabled: true,
        fields: [
          { name: 'name', label: 'Name', type: 'text' as const },
          { name: 'message', label: 'Message', type: 'textarea' as const },
        ],
      },
    });
    widgetEmpty.init();
    widgetEmpty.open();

    const sendEmpty = vi.fn().mockImplementation(async function* () {
      yield { content: 'Echo' };
      yield { done: true };
    });
    getInternals(widgetEmpty).client.sendMessage = sendEmpty;

    getInternals(widgetEmpty).handlePreChatSubmit({ name: 'Jordan', message: '' });
    expect(sendEmpty).not.toHaveBeenCalled();
    widgetEmpty.destroy();

    // Also verify when message field is omitted entirely
    const widgetOmitted = new Widget({
      apiUrl: 'https://api.test/chat',
      preChatForm: {
        enabled: true,
        fields: [{ name: 'name', label: 'Name', type: 'text' as const }],
      },
    });
    widgetOmitted.init();
    widgetOmitted.open();

    const sendOmitted = vi.fn().mockImplementation(async function* () {
      yield { content: 'Echo' };
      yield { done: true };
    });
    getInternals(widgetOmitted).client.sendMessage = sendOmitted;

    getInternals(widgetOmitted).handlePreChatSubmit({ name: 'Jordan' });
    expect(sendOmitted).not.toHaveBeenCalled();
    widgetOmitted.destroy();

    // 2. Submitting with a message sends a chat request containing that text
    const onPreChatSubmit = vi.fn();
    const preChatSubmitEvent = vi.fn();
    const widgetWithMessage = new Widget({
      apiUrl: 'https://api.test/chat',
      preChatForm: {
        enabled: true,
        fields: [
          { name: 'name', label: 'Name', type: 'text' as const },
          { name: 'message', label: 'Message', type: 'textarea' as const },
        ],
      },
      onPreChatSubmit,
    });
    widgetWithMessage.on('preChatSubmit', preChatSubmitEvent);
    widgetWithMessage.init();
    widgetWithMessage.open();

    const sendMessage = vi.fn().mockImplementation(async function* () {
      yield { content: 'Echo' };
      yield { done: true };
    });
    getInternals(widgetWithMessage).client.sendMessage = sendMessage;

    getInternals(widgetWithMessage).handlePreChatSubmit({ name: 'Jordan', message: 'Need help with billing' });

    expect(onPreChatSubmit).toHaveBeenCalledWith({ name: 'Jordan', message: 'Need help with billing' });
    expect(preChatSubmitEvent).toHaveBeenCalledWith({ name: 'Jordan', message: 'Need help with billing' });
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage.mock.calls[0]?.[0]).toMatchObject({
      message: 'Need help with billing',
    });

    widgetWithMessage.destroy();
  });

  it('streams a reply with two source parts, showing links, emitting them in message event, saving to localStorage, and restoring on next open', async () => {
    const transport = mockChatStream();
    const messageEvent = vi.fn();
    const widget = new Widget({ apiUrl: 'https://api.test/chat' });
    widget.on('message', messageEvent);
    widget.init();
    widget.open();

    const pending = getInternals(widget).handleSend('Find docs');
    transport.send(
      [
        'data: {"type":"start","protocol":1,"conversationId":"conv-sources","messageId":"msg-sources"}',
        'data: {"type":"source","sourceId":"s1","url":"https://example.com/one","title":"Doc One"}',
        'data: {"type":"source","sourceId":"s2","url":"https://example.com/two","title":"Doc Two"}',
        'data: {"type":"text-delta","id":"t1","delta":"Here is the answer."}',
        'data: {"type":"finish","reason":"stop"}',
        'data: [DONE]',
        '',
      ].join('\n\n')
    );
    transport.close();
    await pending;

    // 1. The reply shows two links.
    const shadow1 = getInternals(widget).shadow;
    const links1 = shadow1.querySelectorAll<HTMLAnchorElement>('.cc-message-sources a');
    expect(links1).toHaveLength(2);
    expect(links1[0].getAttribute('href')).toBe('https://example.com/one');
    expect(links1[0].textContent).toBe('Doc One');
    expect(links1[1].getAttribute('href')).toBe('https://example.com/two');
    expect(links1[1].textContent).toBe('Doc Two');

    // 2. The message event payload contains both sources.
    expect(messageEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        role: 'assistant',
        sources: [
          { url: 'https://example.com/one', title: 'Doc One' },
          { url: 'https://example.com/two', title: 'Doc Two' },
        ],
      })
    );

    // 3. Both are saved in localStorage.
    const stored = JSON.parse(localStorage.getItem('chatcops_conversation') ?? '{}');
    const assistantMsg = stored.messages?.find((m: { role: string }) => m.role === 'assistant');
    expect(assistantMsg?.sources).toEqual([
      { url: 'https://example.com/one', title: 'Doc One' },
      { url: 'https://example.com/two', title: 'Doc Two' },
    ]);

    widget.destroy();

    // 4. A new widget shows them again when opened.
    const widget2 = new Widget({ apiUrl: 'https://api.test/chat' });
    widget2.init();
    widget2.open();

    const shadow2 = getInternals(widget2).shadow;
    const links2 = shadow2.querySelectorAll<HTMLAnchorElement>('.cc-message-sources a');
    expect(links2).toHaveLength(2);
    expect(links2[0].getAttribute('href')).toBe('https://example.com/one');
    expect(links2[0].textContent).toBe('Doc One');
    expect(links2[1].getAttribute('href')).toBe('https://example.com/two');
    expect(links2[1].textContent).toBe('Doc Two');

    widget2.destroy();
  });
});

describe('Widget streaming timeout configuration', () => {
  let widget: Widget;

  beforeEach(() => {
    document.body.innerHTML = '';
    localStorage.clear();
    sessionStorage.clear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    widget?.destroy();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each([undefined, 750, 0])('uses the configured timeout (%s) through the real client', async (timeout) => {
    const transport = mockChatStream(false);
    const onError = vi.fn();
    widget = new Widget({ apiUrl: '/chat', timeout, persistence: 'none', onError });
    widget.init();
    const pending = getInternals(widget).handleSend('Hello');
    const interval = timeout ?? 30000;

    if (interval > 0) {
      await vi.advanceTimersByTimeAsync(interval - 1);
      expect(transport.signal.aborted).toBe(false);
    }
    await vi.advanceTimersByTimeAsync(interval === 0 ? 0 : 1);
    await pending;

    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'timeout' }));
    expect(getInternals(widget).messages.at(-1)).toMatchObject({ status: 'error', errorType: 'timeout' });
    expect(getInternals(widget).shadow.querySelector<HTMLTextAreaElement>('.cc-input')!.disabled).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('destroy aborts the real stream without late errors or messages', async () => {
    const transport = mockChatStream();
    const onError = vi.fn();
    const onMessage = vi.fn();
    widget = new Widget({ apiUrl: '/chat', timeout: 1000, persistence: 'none', onError, onMessage });
    widget.init();
    const pending = getInternals(widget).handleSend('Hello');
    transport.send('data: {"content":"Partial reply"}\n\n');
    await vi.advanceTimersByTimeAsync(0);
    expect(getInternals(widget).shadow.textContent).toContain('Partial reply');

    widget.destroy();
    await pending;
    await vi.advanceTimersByTimeAsync(2000);

    expect(transport.signal.aborted).toBe(true);
    expect(transport.body.locked).toBe(false);
    expect(onError).not.toHaveBeenCalled();
    expect(onMessage).toHaveBeenCalledOnce(); // Only the original user message.
    expect(document.querySelector('#chatcops-root')).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps the partial reply and adds the timeout error under it when an active stream later stalls', async () => {
    const transport = mockChatStream();
    widget = new Widget({ apiUrl: '/chat', timeout: 1000, persistence: 'none' });
    widget.init();
    const pending = getInternals(widget).handleSend('Hello');
    transport.send('data: {"content":"Partial reply"}\n\n');
    await vi.advanceTimersByTimeAsync(0);
    expect(getInternals(widget).shadow.textContent).toContain('Partial reply');

    await vi.advanceTimersByTimeAsync(1000);
    await pending;

    const reply = getInternals(widget).messages.at(-1)!;
    expect(reply).toMatchObject({ status: 'error', errorType: 'timeout', content: 'Partial reply' });
    expect(getInternals(widget).shadow.textContent).toContain('Partial reply');
    expect(getInternals(widget).shadow.querySelector('.cc-message-error-note')?.textContent).toBeTruthy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('returns an unsubscribe function from on() that removes the handler', () => {
    widget = new Widget({ apiUrl: '/chat' });
    const eventType: WidgetEventType = 'open';
    const onOpen = vi.fn();
    const unsub = widget.on(eventType, onOpen);
    widget.init();

    unsub();
    widget.open();

    expect(onOpen).not.toHaveBeenCalled();
    widget.destroy();
  });

  it('counts replies finished while closed and resets on open', async () => {
    const reply1 = [
      'data: {"type":"start","protocol":1,"conversationId":"c1","messageId":"m1"}',
      'data: {"type":"text-delta","id":"t1","delta":"First reply"}',
      'data: {"type":"finish","reason":"stop"}',
      'data: [DONE]',
      '',
    ].join('\n\n');
    const reply2 = [
      'data: {"type":"start","protocol":1,"conversationId":"c1","messageId":"m2"}',
      'data: {"type":"text-delta","id":"t2","delta":"Second reply"}',
      'data: {"type":"finish","reason":"stop"}',
      'data: [DONE]',
      '',
    ].join('\n\n');

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(reply1, { status: 200 }))
      .mockResolvedValueOnce(new Response(reply2, { status: 200 }));

    const widget = new Widget({ apiUrl: 'https://api.test/chat', persistence: 'none' });
    widget.init();

    const root = getInternals(widget).shadow;
    const fabBtn = root.querySelector('.cc-fab') as HTMLButtonElement;
    const badge = root.querySelector('.cc-fab-badge') as HTMLElement;

    expect(fabBtn.getAttribute('aria-label')).toBe('Open chat');
    expect(badge.classList.contains('cc-visible')).toBe(false);

    await getInternals(widget).handleSend('Hi 1');
    expect(badge.classList.contains('cc-visible')).toBe(true);
    expect(badge.textContent).toBe('1');
    expect(fabBtn.getAttribute('aria-label')).toBe('Open chat, 1 unread');

    await getInternals(widget).handleSend('Hi 2');
    expect(badge.textContent).toBe('2');
    expect(fabBtn.getAttribute('aria-label')).toBe('Open chat, 2 unread');

    widget.open();
    expect(badge.classList.contains('cc-visible')).toBe(false);
    expect(badge.textContent).toBe('');
    expect(fabBtn.getAttribute('aria-label')).toBe('Close');

    widget.close();
    expect(badge.classList.contains('cc-visible')).toBe(false);
    expect(fabBtn.getAttribute('aria-label')).toBe('Open chat');

    widget.destroy();
  });

  describe('scroll-lock', () => {
    function stubMatchMedia(matches: boolean) {
      return vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
        matches: query === '(max-width: 640px)' ? matches : false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      } as unknown as MediaQueryList));
    }

    it('locks root overflow on mobile and restores it on close, but leaves desktop untouched', () => {
      stubMatchMedia(false);
      const desktopWidget = new Widget({ apiUrl: 'https://api.test/chat' });
      desktopWidget.init();
      desktopWidget.open();
      expect(document.documentElement.style.overflow).toBe('');
      desktopWidget.close();
      expect(document.documentElement.style.overflow).toBe('');
      desktopWidget.destroy();

      stubMatchMedia(true);
      const mobileWidget = new Widget({ apiUrl: 'https://api.test/chat' });
      mobileWidget.init();
      expect(document.documentElement.style.overflow).toBe('');
      mobileWidget.open();
      expect(document.documentElement.style.overflow).toBe('hidden');
      mobileWidget.close();
      expect(document.documentElement.style.overflow).toBe('');
      mobileWidget.destroy();
    });

    it('does not lock root overflow in inline mode on mobile', () => {
      stubMatchMedia(true);
      const container = document.createElement('div');
      document.body.appendChild(container);
      const widget = new Widget({ apiUrl: 'https://api.test/chat', mode: 'inline', container });
      widget.init();
      expect(document.documentElement.style.overflow).toBe('');
      widget.open();
      expect(document.documentElement.style.overflow).toBe('');
      widget.destroy();
    });

    it('preserves and restores pre-existing inline overflow value and priority', () => {
      stubMatchMedia(true);
      document.documentElement.style.setProperty('overflow', 'scroll', 'important');

      const widget = new Widget({ apiUrl: 'https://api.test/chat' });
      widget.init();
      widget.open();
      expect(document.documentElement.style.overflow).toBe('hidden');

      widget.close();
      expect(document.documentElement.style.getPropertyValue('overflow')).toBe('scroll');
      expect(document.documentElement.style.getPropertyPriority('overflow')).toBe('important');
      widget.destroy();
    });

    it('restores pre-existing overflow when closed from the header close button', () => {
      stubMatchMedia(true);
      document.documentElement.style.setProperty('overflow', 'auto');

      const widget = new Widget({ apiUrl: 'https://api.test/chat' });
      widget.init();
      widget.open();
      expect(document.documentElement.style.overflow).toBe('hidden');

      const headerClose = getInternals(widget).shadow.querySelector('.cc-header-close') as HTMLButtonElement;
      headerClose.click();
      expect(document.documentElement.style.getPropertyValue('overflow')).toBe('auto');
      widget.destroy();
    });

    it('restores root overflow on destroy when open, and does not alter overflow if already closed', () => {
      stubMatchMedia(true);
      document.documentElement.style.setProperty('overflow', 'auto');

      const widget = new Widget({ apiUrl: 'https://api.test/chat' });
      widget.init();
      widget.open();
      expect(document.documentElement.style.overflow).toBe('hidden');

      widget.destroy();
      expect(document.documentElement.style.getPropertyValue('overflow')).toBe('auto');

      // Destroying while already closed
      const closedWidget = new Widget({ apiUrl: 'https://api.test/chat' });
      closedWidget.init();
      expect(document.documentElement.style.getPropertyValue('overflow')).toBe('auto');
      closedWidget.destroy();
      expect(document.documentElement.style.getPropertyValue('overflow')).toBe('auto');
    });

    it('handles repeated open, close, and destroy calls safely without overwriting saved overflow', () => {
      stubMatchMedia(true);
      document.documentElement.style.setProperty('overflow', 'auto');

      const widget = new Widget({ apiUrl: 'https://api.test/chat' });
      widget.init();

      // Repeated open
      widget.open();
      expect(document.documentElement.style.overflow).toBe('hidden');
      widget.open();
      expect(document.documentElement.style.overflow).toBe('hidden');

      // Repeated close
      widget.close();
      expect(document.documentElement.style.getPropertyValue('overflow')).toBe('auto');
      widget.close();
      expect(document.documentElement.style.getPropertyValue('overflow')).toBe('auto');

      // Open again, repeated destroy
      widget.open();
      expect(document.documentElement.style.overflow).toBe('hidden');
      widget.destroy();
      expect(document.documentElement.style.getPropertyValue('overflow')).toBe('auto');
      widget.destroy();
      expect(document.documentElement.style.getPropertyValue('overflow')).toBe('auto');
    });
  });
});
