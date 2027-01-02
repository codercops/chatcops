import type { WidgetConfig } from './widget.js';
import { MAX_TIMER_DELAY_MS } from './timer-delay.js';


export function parseAutoOpen(value?: string): boolean | number | undefined {
  if (value === undefined) return undefined;
  if (value === '' || value === 'true') return true;
  if (value === 'false') return false;
  if (/^\d+$/.test(value)) {
    const delay = Number(value);
    if (Number.isSafeInteger(delay) && delay <= MAX_TIMER_DELAY_MS) return delay;
  }
  return undefined;
}

function parseOptionalBoolean(value?: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (value === '' || value === 'true') return true;
  if (value === 'false') return false;
  console.warn(
    `[chatcops] data-wait-for-consent="${value}" isn't true or false, so the chat waits for consent. Use "true" or "false".`,
  );
  return true;
}

/** The widget config from a script tag's `data-*` attributes, or `undefined` without `data-api-url`. */
export function configFromScript(script: HTMLScriptElement): WidgetConfig | undefined {
  const apiUrl = script.dataset.apiUrl;
  if (!apiUrl) return undefined;

  const mode = (['popup', 'inline'] as const).find((value) => value === script.dataset.mode);
  const container = script.dataset.container;

  return {
    apiUrl,
    nonce: script.nonce || undefined,
    turnstileSiteKey: script.dataset.turnstileSiteKey,
    userToken: script.dataset.userToken,
    mode,
    launcher: script.dataset.launcher === 'false' ? false : undefined,
    container: container || undefined,
    theme: {
      mode: (['light', 'dark', 'auto'] as const).find((value) => value === script.dataset.themeMode),
      accent: script.dataset.accent,
      accentDark: script.dataset.accentDark,
      textColor: script.dataset.textColor,
      bgColor: script.dataset.bgColor,
      fontFamily: script.dataset.fontFamily,
      borderRadius: script.dataset.borderRadius,
      position: (['bottom-right', 'bottom-left'] as const).find((value) => value === script.dataset.position),
    },
    branding: {
      name: script.dataset.brandName,
      avatar: script.dataset.brandAvatar,
      subtitle: script.dataset.brandSubtitle,
    },
    welcomeMessage: script.dataset.welcomeMessage,
    welcomeBubble: script.dataset.welcomeBubble != null
      ? {
          text: script.dataset.welcomeBubble || undefined,
          delay: /^\d+$/.test(script.dataset.welcomeBubbleDelay ?? '') ? Number(script.dataset.welcomeBubbleDelay) : undefined,
        }
      : undefined,
    autoOpen: parseAutoOpen(script.dataset.autoOpen),
    placeholder: script.dataset.placeholder,
    disclosure:
      script.dataset.disclosure === 'false'
        ? false
        : { text: script.dataset.disclosureText, learnMoreUrl: script.dataset.disclosureUrl },
    locale: script.dataset.locale,
    dir: (['ltr', 'rtl', 'auto'] as const).find((dir) => dir === script.dataset.dir),
    persistence: (['local', 'session', 'none'] as const).find((mode) => mode === script.dataset.persistence),
    historyTtlDays: /^\d+$/.test(script.dataset.historyTtlDays ?? '') ? Number(script.dataset.historyTtlDays) : undefined,
    waitForConsent: parseOptionalBoolean(script.dataset.waitForConsent),
    privacyUrl: script.dataset.privacyUrl,
  };
}
