# @chatcops/starlight public API

Made by `node scripts/api-snapshot.mjs` from the built types. Don't edit it by hand: change the code, build, and run the script again.

## `@chatcops/starlight`

```ts
export interface ChatCopsOptions extends ChatOptions {
    apiUrl?: string;
    exclude?: string[];
    widgetUrl?: string;
}

export type ChatOptions = Omit<WidgetConfig, 'apiUrl' | 'mode' | 'container' | 'nonce' | 'userToken' | 'onConsentRequest' | 'onOpen' | 'onClose' | 'onMessage' | 'onError' | 'onLeadCaptured' | 'onPreChatSubmit'>;

function _default(options?: ChatCopsOptions): StarlightPlugin;
export { _default as default };
```
