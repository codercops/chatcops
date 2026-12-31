/** The providers a new bot can use, by the `type` ChatCops knows them by. */
export const PROVIDERS = {
  openai: {
    label: 'OpenAI',
    /** Where the key is looked for. It's saved in `.env` under the first name. */
    env: ['OPENAI_API_KEY'],
    keyPage: 'https://platform.openai.com/api-keys',
    /** The embedder in @chatcops/core that works with the same key. */
    embedder: 'openaiEmbedder',
  },
  gemini: {
    label: 'Gemini',
    env: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
    keyPage: 'https://aistudio.google.com/apikey',
    embedder: 'geminiEmbedder',
  },
  claude: {
    label: 'Claude',
    env: ['ANTHROPIC_API_KEY'],
    keyPage: 'https://platform.claude.com/settings/keys',
    embedder: undefined,
  },
  'openai-compatible': {
    label: 'Another service with an OpenAI-compatible API, such as OpenRouter or Ollama',
    env: ['LLM_API_KEY'],
    keyPage: undefined,
    embedder: undefined,
  },
} as const;

export type ProviderType = keyof typeof PROVIDERS;

export const PROVIDER_TYPES = Object.keys(PROVIDERS) as ProviderType[];

export const isProviderType = (value: string): value is ProviderType => Object.hasOwn(PROVIDERS, value);

/** The provider's key in `env`, and the variable it was in. */
export function keyFrom(env: Record<string, string | undefined>, type: ProviderType): { name: string; key: string } | undefined {
  for (const name of PROVIDERS[type].env) {
    const key = env[name]?.trim();
    if (key) return { name, key };
  }
  return undefined;
}

/**
 * Whether the provider accepts the key, asked by listing its models, which
 * costs nothing. `unknown` when the answer doesn't settle it: the service is
 * down, or the key may chat but not list models.
 */
export async function checkKey(
  type: ProviderType,
  { key, baseURL, send = fetch }: { key?: string; baseURL?: string; send?: typeof fetch }
): Promise<'accepted' | 'refused' | 'unknown'> {
  const bearer: Record<string, string> = key ? { authorization: `Bearer ${key}` } : {};
  const requests: Record<ProviderType, [url: string, headers: Record<string, string>]> = {
    openai: ['https://api.openai.com/v1/models', bearer],
    gemini: ['https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { 'x-goog-api-key': key ?? '' }],
    claude: ['https://api.anthropic.com/v1/models?limit=1', { 'x-api-key': key ?? '', 'anthropic-version': '2023-06-01' }],
    'openai-compatible': [`${baseURL}/models`, bearer],
  };
  const [url, headers] = requests[type];
  try {
    const response = await send(url, { headers, signal: AbortSignal.timeout(10_000) });
    // Gemini answers 400 to a wrong key, so there the body decides.
    const wrongGeminiKey = type === 'gemini' && response.status === 400 && (await response.text()).includes('API_KEY_INVALID');
    if (!response.bodyUsed) await response.body?.cancel();
    if (response.ok) return 'accepted';
    return response.status === 401 || wrongGeminiKey ? 'refused' : 'unknown';
  } catch {
    return 'unknown';
  }
}
