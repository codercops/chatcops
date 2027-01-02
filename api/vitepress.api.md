# @chatcops/vitepress public API

Made by `node scripts/api-snapshot.mjs` from the built types. Don't edit it by hand: change the code, build, and run the script again.

## `@chatcops/vitepress`

```ts
export interface ChatCopsOptions extends ChatOptions {
    apiUrl?: string;
    siteUrl?: string;
    exclude?: string[];
    widgetUrl?: string;
}

export interface ChatCopsPlugin {
    name: string;
    configResolved(config: unknown): void;
}

export type ChatOptions = Omit<WidgetConfig, 'apiUrl' | 'mode' | 'container' | 'nonce' | 'userToken' | 'onConsentRequest' | 'onOpen' | 'onClose' | 'onMessage' | 'onError' | 'onLeadCaptured' | 'onPreChatSubmit'>;

function _default(options?: ChatCopsOptions): ChatCopsPlugin;
export { _default as default };
```
