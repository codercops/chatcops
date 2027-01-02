import {
  createProvider,
  isAIProvider,
  ConversationManager,
  AnalyticsCollector,
  ANALYTICS_EVENTS,
  checkAnswered,
  BufferedEventSink,
  statsFromSink,
  type AIProvider,
  type AnalyticsStats,
  createBudgetGuard,
  withDefaultBudgets,
  createRateLimiter,
  memoryStorage,
  describeInvalidRequest,
  errorBody,
  partsOf,
  PROTOCOL_VERSION,
  runTurn,
  statusForError,
  toLegacyChunk,
  toolRegistry,
  toolToDefinition,
  validateTools,
  consoleLogger,
  type BudgetScope,
  type Budgets,
  type ChatMessage,
  type RetrievedChunk,
  type CounterStore,
  type LegacyChunk,
  type TokenUsage,
  type WireErrorBody,
  type WireErrorCode,
  type WirePart,
} from '@chatcops/core';
import { ipBucket } from './client-ip.js';
import type { ChatCopsServerConfig, ValidatedChatRequest } from './config.js';
import { chatRequestSchema } from './config.js';
import { allowedOriginsOf } from './security/origin-policy.js';
import { DEFAULT_SESSION_TTL_SEC, createSessions } from './security/sessions.js';
import { logSecurityAtStartup } from './security/startup-checks.js';
import { VISITOR_CONTEXT_INSTRUCTION, buildVisitorContext, isLocaleTag, withVisitorContext } from './visitor-context.js';
import { WebhookDispatcher } from './webhook.js';
import { historyBefore, knowledgeContext } from './knowledge.js';
import { modelAsker } from './model-asker.js';
import { rejectRemovedOptions } from './removed-options.js';

export function createChatHandler(config: ChatCopsServerConfig) {
  rejectRemovedOptions(config);
  const log = config.logger ?? consoleLogger();

  // The provider, once its setup has worked. Until then every request does the
  // setup itself instead of waiting for a promise another one started: on
  // Workers, work stops when the request that started it ends, so after a CORS
  // preflight as the first request, everyone else would wait forever. A setup
  // that failed is tried again by the next request.
  let provider: AIProvider | undefined;
  let loggedSetupError: string | undefined;
  const getProvider = async (): Promise<AIProvider> => {
    if (provider) return provider;
    const { provider: configured } = config;
    try {
      const created = isAIProvider(configured) ? configured : await createProvider({ logger: log, ...configured });
      provider ??= created;
      return provider;
    } catch (err) {
      // Logged once per problem, and reported to visitors per request below.
      // Only the message: SDK errors can carry the config or headers.
      const problem = err instanceof Error ? err.message : String(err);
      if (problem !== loggedSetupError) log.error('provider_setup_failed', `Provider setup failed: ${problem}`);
      loggedSetupError = problem;
      throw err;
    }
  };
  // Tried at startup, so a mistake in the config shows in the log before the
  // first visitor does. Not on Workers, where the handler is often created
  // during a request that ends before this is done.
  if (!onWorkers()) getProvider().catch(() => {});
  if (!config.storage && onServerless() && !warnedMemoryStorage) {
    warnedMemoryStorage = true;
    log.warn(
      'memory_storage',
      'No `storage` is set, so conversations are kept in memory. On serverless each instance has its own memory, so a conversation can lose its history between messages. Use a store package such as @chatcops/store-postgres or @chatcops/store-redis.'
    );
  }
  const { storage } = config;
  const conversations = new ConversationManager({ ...(storage ? { storage } : {}), logger: log });
  // Counted in the storage's counters when it has them, so limits and
  // budgets hold across every server instance; otherwise in this process.
  // Nothing runs on a timer, which Workers don't allow at global scope.
  const counters = (storage?.counters ?? memoryStorage().counters) as CounterStore;
  const budgets = withDefaultBudgets(config.budgets);
  const budgetGuard = budgets ? createBudgetGuard(counters, budgets.budgets) : undefined;
  if (budgets && !loggedBudgets) {
    loggedBudgets = true;
    log.info('budgets', describeBudgets(budgets.budgets, budgets.defaulted));
  }
  const rateLimit = { maxRequests: 30, windowMs: 60_000, ...config.rateLimit };
  if (!Number.isFinite(rateLimit.maxRequests) || rateLimit.maxRequests <= 0) {
    throw new Error('rateLimit.maxRequests must be a finite number greater than 0');
  }
  if (!Number.isFinite(rateLimit.windowMs) || rateLimit.windowMs <= 0) {
    throw new Error('rateLimit.windowMs must be a finite number greater than 0');
  }
  const retentionDays = config.retention?.conversationsDays;
  if (retentionDays !== undefined && (!Number.isFinite(retentionDays) || retentionDays <= 0)) {
    throw new Error('retention.conversationsDays must be a number greater than 0');
  }
  const rateLimiter = createRateLimiter(counters, {
    limit: rateLimit.maxRequests,
    windowMs: rateLimit.windowMs,
  });
  // Events always count in this process, and go to the storage's event sink
  // too when it has one, so stats can cover every instance.
  const collector = config.analytics ? new AnalyticsCollector() : null;
  const eventSink = config.analytics ? storage?.events : undefined;
  const bufferedEvents = eventSink ? new BufferedEventSink(eventSink, { logger: log }) : undefined;
  const analytics = collector
    ? {
        track(type: string, data?: Record<string, unknown>) {
          collector.track(type, data);
          bufferedEvents?.track(type, data);
        },
      }
    : null;
  const webhooks = config.webhooks?.length ? new WebhookDispatcher(config.webhooks, undefined, log) : null;
  const toolDefs = config.tools?.map(toolToDefinition) ?? [];
  // A broken tool definition is a code mistake, so fail here, at startup,
  // rather than as a provider error on the first message.
  validateTools(toolDefs);
  const tools = toolRegistry(config.tools);
  const sessions = createSessions(config, async (id) => {
    const conversation = await conversations.getOrCreate(id);
    const uid = conversation.metadata?.uid;
    return { unused: conversation.messages.length === 0, ...(typeof uid === 'string' ? { uid } : {}) };
  });
  // A tier's budgets replace those scopes of the base ones; counts are shared.
  // Built here so a mistake in one fails at startup.
  const tierGuards = new Map(
    budgets
      ? Object.entries(config.identity?.tiers ?? {}).map(([tier, tierBudgets]) => [
          tier,
          createBudgetGuard(counters, { ...budgets.budgets, ...tierBudgets }),
        ])
      : []
  );
  const guardFor = (tier: string | undefined) => (tier && tierGuards.get(tier)) || budgetGuard;
  if (!loggedSecurity) {
    loggedSecurity = true;
    logSecurityAtStartup({
      allowedOrigins: allowedOriginsOf(config),
      sessionSecrets: config.sessionSecrets,
      sessionTtlSec: sessions ? (config.sessionTtlSec ?? DEFAULT_SESSION_TTL_SEC) : undefined,
      requireSession: sessions?.required,
      turnstile: Boolean(config.turnstile),
    }, log);
  }

  const requests: Record<ChatFormat, number> = { v1: 0, legacy: 0, 'ai-sdk': 0 };

  /**
   * Starts one reply. Resolves a refusal for a request that can't be
   * answered (protocol v1 sends it as an HTTP status before any stream), or
   * the reply as protocol v1 parts. The conversation stays locked until the
   * parts are read to the end or `return()` is called on them.
   */
  async function startChat(body: unknown, clientIp?: string, options: StartChatOptions = {}): Promise<ChatStart> {
    const format = options.format ?? 'v1';
    requests[format] += 1;
    if (format === 'legacy' && !loggedLegacyFormat) {
      loggedLegacyFormat = true;
      log.info(
        'legacy_stream_format',
        'Answered a request in the 0.5 stream format, from a widget older than 0.6 or a client that doesn\'t send `protocol: 1`. That format keeps working through 1.x and goes away in 2.0.'
      );
    }

    const parsed = chatRequestSchema.safeParse(body);
    if (!parsed.success) {
      return refuse(
        'invalid_request',
        { message: describeInvalidRequest(parsed.error) },
        { error: 'Invalid request', details: parsed.error.flatten() }
      );
    }
    const req: ValidatedChatRequest = parsed.data;
    let user: SignedInUser | undefined;

    if (sessions) {
      const session = await sessions.check(options.authorization, options.origin ?? null, req.conversationId);
      if (!session.ok) return refuse(session.code, { message: session.message }, { error: 'provider_error' });
      user = session.claims?.uid ? { uid: session.claims.uid, tier: session.claims.tier } : undefined;
    }

    if (clientIp) {
      const limit = await rateLimiter.check(ipBucket(clientIp));
      if (!limit.allowed) {
        const retryAfterMs = limit.retryAfterMs ?? 1000;
        // 0.5 widgets read seconds.
        return refuse('rate_limited', { retryAfterMs }, { error: 'rate_limit', retryAfter: Math.ceil(retryAfterMs / 1000) });
      }
    }

    let provider: AIProvider;
    try {
      provider = await getProvider();
    } catch {
      return refuse('provider_unavailable', {}, { error: 'provider_error' });
    }

    // One reply per conversation at a time: a second request while a reply
    // is being written would otherwise answer the same history twice.
    const release = await conversations.acquireTurn(req.conversationId);
    if (!release) {
      return refuse('conversation_busy', {}, { error: 'provider_error' });
    }

    return { ok: true, parts: replyParts(provider, req, options.signal, clientIp, release, user) };
  }

  async function* replyParts(
    provider: AIProvider,
    req: ValidatedChatRequest,
    signal: AbortSignal | undefined,
    clientIp: string | undefined,
    release: () => Promise<void>,
    user?: SignedInUser
  ): AsyncGenerator<WirePart, void> {
    const pendingWebhooks = new Set<Promise<void>>();
    try {
      for await (const part of reply(provider, req, signal, pendingWebhooks, clientIp, user)) {
        // Tells the widget to get a session before its next request.
        yield part.type === 'start' && sessions ? { ...part, capabilities: { ...part.capabilities, session: true } } : part;
      }
    } finally {
      await release();
    }
    // Keeping the stream open until lead webhooks and analytics writes
    // finish keeps serverless runtimes from cutting them off once the
    // response ends. A failed analytics write is logged, never thrown.
    await awaitPendingWebhooks(pendingWebhooks);
    await bufferedEvents?.flush();
  }

  /**
   * Analytics stats for `range` (default: the last 30 days), counted in the
   * storage's event sink when it can be queried, so they cover every
   * instance. Otherwise they come from this process only, as
   * `getAnalytics()` does. `null` when `analytics` is off.
   */
  async function analyticsStats(range?: { from?: number; to?: number }): Promise<AnalyticsStats | null> {
    if (!collector) return null;
    if (!bufferedEvents || !eventSink?.query) return collector.getStats();
    await bufferedEvents.flush();
    const to = range?.to ?? Date.now() + 1;
    return statsFromSink(eventSink, { from: range?.from ?? to - 30 * DAY_MS, to });
  }

  /**
   * Streams one reply in the 0.5 format, as JSON strings. Pass
   * `options.signal` to stop when the visitor goes away: the provider request
   * is cancelled and nothing more is yielded.
   */
  async function* handleChat(
    body: unknown,
    clientIp?: string,
    options: { signal?: AbortSignal } = {}
  ): AsyncGenerator<string> {
    const start = await startChat(body, clientIp, { ...options, format: 'legacy' });
    if (!start.ok) {
      yield JSON.stringify(start.legacy);
      return;
    }
    yield* toLegacyStream(start.parts);
  }

  async function* reply(
    provider: AIProvider,
    req: ValidatedChatRequest,
    signal: AbortSignal | undefined,
    pendingWebhooks: Set<Promise<void>>,
    clientIp: string | undefined,
    user?: SignedInUser
  ): AsyncGenerator<WirePart, void> {
    const conversation = await conversations.getOrCreate(req.conversationId);
    const conversationMessages = conversation.messages;

    // Pre-chat answers are kept from the first message on, so the widget
    // doesn't have to send them again and they can't change mid-conversation.
    const storedVisitor = conversation.metadata?.visitor as Record<string, string> | undefined;
    const newVisitor = storedVisitor ? undefined : allowedUserData(req.userData, config.preChatFields);
    const userData = storedVisitor ?? newVisitor;

    let assistantToReplace: ChatMessage | undefined;
    if (typeof req.regenerate === 'object') {
      const id = req.regenerate.assistantMessageId;
      assistantToReplace = conversationMessages.find((message) => message.id === id && message.role === 'assistant');
    }
    if (req.regenerate && !assistantToReplace) {
      const userIndex = req.messageId
        ? conversationMessages.findIndex((message) => message.id === req.messageId)
        : findLastIndex(conversationMessages, (message) => message.role === 'user');

      if (userIndex !== -1) {
        assistantToReplace = conversationMessages.slice(userIndex + 1).find((message) => message.role === 'assistant');
      } else if (!req.messageId) {
        assistantToReplace = [...conversationMessages].reverse().find((message) => message.role === 'assistant');
      }
    }

    // A retry of a message that already has a finished reply (the network
    // dropped after the server saved it) gets that reply again instead of a
    // second one. A partial reply is replaced once the new one succeeds.
    if (!req.regenerate && req.messageId) {
      const index = conversationMessages.findIndex((message) => message.id === req.messageId && message.role === 'user');
      const answer = index === -1 ? undefined : conversationMessages[index + 1];
      if (answer?.role === 'assistant') {
        if (answer.status === undefined || answer.status === 'complete') {
          yield* replay(answer, req.conversationId);
          return;
        }
        assistantToReplace = answer;
      }
    }

    // Track analytics
    if (analytics && conversationMessages.length === 0) {
      analytics.track(ANALYTICS_EVENTS.conversationStarted, { conversationId: req.conversationId });
    }
    analytics?.track(ANALYTICS_EVENTS.messageSent, { conversationId: req.conversationId });

    // Add user message unless this is a retry of the same message or a regenerate request that already has a user message
    const hasExistingUserMessage = req.messageId
      ? conversationMessages.some((message) => message.id === req.messageId)
      : false;
    const hasUserMessageToAnswer = req.messageId
      ? hasExistingUserMessage
      : conversationMessages.some((message) => message.role === 'user');

    const shouldAddUserMessage = req.regenerate
      ? !hasUserMessageToAnswer
      : !hasExistingUserMessage;

    if (shouldAddUserMessage) {
      const userMessage: ChatMessage = {
        id: req.messageId ?? crypto.randomUUID(),
        role: 'user',
        content: req.message,
        timestamp: Date.now(),
      };
      // The signed-in user it belongs to, set once with the first message.
      const metadata: Record<string, unknown> = {
        ...(newVisitor ? { visitor: newVisitor } : {}),
        ...(user && conversation.metadata?.uid === undefined ? { uid: user.uid } : {}),
      };
      await conversations.appendMessages(req.conversationId, [userMessage], Object.keys(metadata).length ? { metadata } : undefined);
    }

    // The system prompt is the operator's text and nothing else, so it's the
    // same on every request and providers can cache it. Everything that
    // changes per request goes in the context after it.
    const context: string[] = [];
    const locale = req.locale && isLocaleTag(req.locale) ? req.locale : undefined;
    let sources: RetrievedChunk[] = [];
    const retrieving = config.knowledge?.some((source) => source.retrieve) ?? false;
    const guard = guardFor(user?.tier);
    const budget = guard ? { guard, context: { conversationId: req.conversationId, ...(clientIp ? { ip: ipBucket(clientIp) } : {}) } } : undefined;
    const usedBefore: TokenUsage = { inputTokens: 0, outputTokens: 0 };
    if (config.knowledge?.length) {
      const ask = modelAsker({
        provider,
        budget,
        logger: log,
        signal,
        onUsage: (usage) => {
          usedBefore.inputTokens += usage.inputTokens;
          usedBefore.outputTokens += usage.outputTokens;
        },
      });
      const found = await knowledgeContext(config.knowledge, req.message, historyBefore(conversationMessages, req), { signal, ask, locale });
      if (found.context) context.push(found.context);
      sources = found.sources;
    }

    // Visitor-supplied page context and pre-chat answers never go into the
    // system prompt; see visitor-context.ts.
    const visitorContext = buildVisitorContext({ pageContext: req.pageContext, userData });
    if (visitorContext) context.push(VISITOR_CONTEXT_INSTRUCTION);

    if (locale) {
      context.push(`Reply in the visitor's language. Their browser locale is ${locale}.`);
    }

    // The history the model sees, trimmed to the token budget
    const storedMessages = await conversations.getHistory(req.conversationId);
    const messages = withVisitorContext(
      assistantToReplace
        ? storedMessages.filter((message) => message.id !== assistantToReplace.id)
        : storedMessages,
      visitorContext
    );

    // The reply is saved as it grows: appended after the first tool round,
    // updated after each one. A reply that fails before anything was saved
    // isn't saved at all, so a failed regenerate keeps the old answer.
    let saved = false;
    const turn = runTurn({
      provider,
      messages,
      systemPrompt: config.systemPrompt,
      ...(context.length ? { systemContext: context.join('\n\n') } : {}),
      ...(sources.length ? { sources } : {}),
      tools,
      conversationId: req.conversationId,
      toolTimeoutMs: config.toolTimeoutMs,
      maxTokens: config.maxTokens,
      temperature: config.temperature,
      exposeUsage: config.exposeUsage,
      logger: log,
      signal,
      ...(budget ? { budget } : {}),
      usedBefore,
      onPart: (part) => {
        if (part.type !== 'lead-captured') return;
        analytics?.track(ANALYTICS_EVENTS.leadCaptured, { conversationId: req.conversationId });
        if (!webhooks) return;
        const delivery = webhooks
          .dispatch('lead:captured', { lead: part.lead, conversationId: req.conversationId })
          .catch((err) => {
            log.error('webhook_failed', 'Webhook delivery failed', { error: err });
          })
          .finally(() => {
            pendingWebhooks.delete(delivery);
          });
        pendingWebhooks.add(delivery);
      },
      onPersist: async (persisted, { final }) => {
        const complete = persisted.status === 'complete';
        // A finished reply records whether it answered, for an answer rate
        // and a list of questions the knowledge doesn't cover (F-11).
        const message = final && complete && persisted.content ? withAnswerVerdict(persisted, sources, retrieving) : persisted;
        if (!saved) {
          if (final && !message.content && !message.parts?.length) return;
          // A reply the visitor walked away from is kept, marked `aborted`,
          // so the conversation shows what they saw (the model doesn't see
          // it). When regenerating, the old answer stands instead. A reply
          // that failed isn't kept.
          if (final && !complete && (message.status !== 'aborted' || assistantToReplace)) return;
          await conversations.appendMessages(req.conversationId, [message]);
          saved = true;
        } else {
          await conversations.updateMessage(req.conversationId, message);
        }
        if (final && complete) {
          if (assistantToReplace) await conversations.removeMessage(req.conversationId, assistantToReplace.id);
          if (message.content) analytics?.track(ANALYTICS_EVENTS.messageReceived, { conversationId: req.conversationId });
        }
      },
    });

    let failure: Extract<WirePart, { type: 'error' }> | undefined;
    let next = await turn.next();
    try {
      while (!next.done) {
        const part = next.value;
        if (part.type === 'error') failure = part;
        yield part;
        next = await turn.next();
      }
    } finally {
      // The reader stopped early: end the turn too, so what the model wrote
      // so far is charged to the budgets.
      if (!next.done) await turn.return(undefined as never);
    }

    const result = next.value;
    if (failure && result.status !== 'aborted') {
      if (failure.code === 'budget_exceeded') {
        log.warn('budget_exceeded', `The ${failure.scope ?? ''} budget is used up, so a reply was refused.`, { scope: failure.scope });
      } else {
        log.error('provider_error', 'Provider error', { error: result.error });
      }
    }
    // The visitor left, or the reply failed: let lead webhooks finish before
    // the stream ends.
    if (failure || result.status === 'aborted') await awaitPendingWebhooks(pendingWebhooks);
  }

  /**
   * Deletes conversations last updated more than `retention.conversationsDays`
   * (default 30) days ago. Resolves how many, or `null` when the store can't
   * purge.
   */
  async function purge(now = Date.now()): Promise<number | null> {
    const store = storage?.conversations;
    if (!store?.purge) return null;
    const days = config.retention?.conversationsDays ?? 30;
    return store.purge(now - days * DAY_MS);
  }

  /** Kept for compatibility: the handler no longer holds timers, so there's nothing to clean up. */
  function cleanup() {}

  return {
    handleChat,
    startChat,
    purge,
    /** How many requests asked for each stream format, to tell when 0.5 widgets are gone. */
    /** Answers `POST /session`, or `undefined` when session tokens are off. */
    startSession: sessions
      ? (body: unknown, origin: string | null, clientIp?: string) => sessions.mint(body, origin, clientIp)
      : undefined,
    protocolStats: () => ({ ...requests }),
    /** Stats from this process only. `analyticsStats()` reads the storage's event sink. */
    getAnalytics: () => collector?.getStats() ?? null,
    analyticsStats,
    cleanup,
    /** The logger the handler writes to, for adapters to use as well. */
    logger: log,
  };
}

/** The stream a caller writes: protocol v1, the 0.5 chunks, or the AI SDK's UI message stream. */
export type ChatFormat = 'v1' | 'legacy' | 'ai-sdk';

/** A visitor the host site signed in, from the session token. */
interface SignedInUser {
  uid: string;
  tier?: string;
}

export interface StartChatOptions {
  signal?: AbortSignal;
  /** Which stream the caller writes, for `protocolStats()`. Defaults to `'v1'`. */
  format?: ChatFormat;
  /** The request's `Authorization` header, for session tokens. */
  authorization?: string | null;
  /** The request's `Origin` header, which a session token is bound to. */
  origin?: string | null;
}

/** A request the handler won't answer, or the reply's parts. */
export type ChatStart =
  | { ok: true; parts: AsyncGenerator<WirePart, void> }
  | {
      ok: false;
      /** The HTTP status protocol v1 answers with. */
      status: number;
      error: WireErrorBody['error'];
      /** The chunk a 0.5 widget gets instead, inside a 200 stream. */
      legacy: LegacyChunk & { details?: unknown };
    };

export type ChatHandler = ReturnType<typeof createChatHandler>;

function refuse(
  code: WireErrorCode,
  options: { message?: string; retryAfterMs?: number },
  legacy: LegacyChunk & { details?: unknown }
): ChatStart {
  return { ok: false, status: statusForError(code), error: errorBody(code, options).error, legacy };
}

/**
 * Protocol v1 parts as 0.5 chunks (JSON strings). An error goes out last,
 * after the turn has ended and lead webhooks have finished, as in 0.5.
 */
export async function* toLegacyStream(parts: AsyncIterable<WirePart>): AsyncGenerator<string> {
  let failure: LegacyChunk | null = null;
  let aborted = false;
  for await (const part of parts) {
    if (part.type === 'error') {
      failure = toLegacyChunk(part);
      continue;
    }
    if (part.type === 'finish' && part.reason === 'aborted') aborted = true;
    const chunk = toLegacyChunk(part);
    if (chunk) yield JSON.stringify(chunk);
  }
  // Nobody is listening after an abort.
  if (failure && !aborted) yield JSON.stringify(failure);
}

/** A saved reply, sent again: the request was a retry of an answered message. */
function* replay(message: ChatMessage, conversationId: string): Generator<WirePart> {
  yield { type: 'start', protocol: PROTOCOL_VERSION, conversationId, messageId: message.id };
  let texts = 0;
  for (const part of partsOf(message)) {
    if (part.type === 'text' && part.text) {
      const id = `t${++texts}`;
      yield { type: 'text-start', id };
      yield { type: 'text-delta', id, delta: part.text };
      yield { type: 'text-end', id };
    } else if (part.type === 'source') {
      const { sourceId, url, title, snippet } = part;
      yield { type: 'source', sourceId, url, ...(title ? { title } : {}), ...(snippet ? { snippet } : {}) };
    } else if (part.type === 'lead-captured') {
      yield { type: 'lead-captured', lead: part.lead };
    }
  }
  yield { type: 'finish', reason: 'stop' };
}

/** The pre-chat answers to keep: all of them, or only the configured fields. */
function allowedUserData(
  userData: Record<string, string> | undefined,
  fields: string[] | undefined
): Record<string, string> | undefined {
  if (!userData) return undefined;
  const kept = fields ? Object.fromEntries(Object.entries(userData).filter(([key]) => fields.includes(key))) : userData;
  return Object.keys(kept).length ? kept : undefined;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Once per process (per isolate on Workers), not once per handler. */
let warnedMemoryStorage = false;
let loggedBudgets = false;
let loggedSecurity = false;
let loggedLegacyFormat = false;

const SCOPE_LABELS: Record<BudgetScope, string> = { conversation: 'per conversation', ip: 'per IP per day', global: 'per day in total' };

function amount(value: number, unit: string): string {
  const short = value >= 1_000_000 ? `${value / 1_000_000}M` : value >= 1_000 ? `${value / 1_000}k` : String(value);
  return `${short} ${unit}`;
}

/** The startup line, so the limits in force are never a surprise. */
export function describeBudgets(budgets: Budgets, defaulted: BudgetScope[] = []): string {
  const scopes: [BudgetScope, Budgets['globalPerDay']][] = [
    ['conversation', budgets.perConversation],
    ['ip', budgets.perIpPerDay],
    ['global', budgets.globalPerDay],
  ];
  const parts: string[] = [];
  for (const [scope, limit] of scopes) {
    if (!limit) continue;
    const caps = [
      ...(limit.tokens !== undefined ? [amount(limit.tokens, 'tokens')] : []),
      ...(limit.messages !== undefined ? [amount(limit.messages, 'replies')] : []),
      ...(limit.usd !== undefined ? [`$${limit.usd}`] : []),
    ];
    parts.push(`${caps.join(' and ')} ${SCOPE_LABELS[scope]}${defaulted.includes(scope) ? ' (default)' : ''}`);
  }
  const noTotal = budgets.globalPerDay ? '' : ' No daily total is set; `budgets.globalPerDay` caps your whole bill.';
  return `Budgets: ${parts.join(', ')}.${noTotal} Set \`budgets\` to change them, or \`budgets: false\` to turn them off.`;
}

/** Vercel, AWS Lambda, Netlify and Cloudflare Workers, where memory doesn't last. */
function onServerless(): boolean {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
  if (env.VERCEL || env.AWS_LAMBDA_FUNCTION_NAME || env.NETLIFY || env.K_SERVICE) return true;
  return onWorkers();
}

function onWorkers(): boolean {
  return (globalThis as { navigator?: { userAgent?: string } }).navigator?.userAgent === 'Cloudflare-Workers';
}

async function awaitPendingWebhooks(pendingWebhooks: Set<Promise<void>>): Promise<void> {
  if (pendingWebhooks.size > 0) {
    await Promise.allSettled(Array.from(pendingWebhooks));
    pendingWebhooks.clear();
  }
}

function findLastIndex<T>(array: T[], predicate: (item: T) => boolean): number {
  for (let i = array.length - 1; i >= 0; i--) {
    if (predicate(array[i])) return i;
  }
  return -1;
}

/** The reply with `answered` (and `unansweredReason` when it didn't) in its metadata. */
function withAnswerVerdict(message: ChatMessage, sources: RetrievedChunk[], retrieving: boolean): ChatMessage {
  const verdict = checkAnswered({
    reply: message.content,
    ...(retrieving ? { retrieval: { chunks: sources.length } } : {}),
    cited: message.parts?.filter((part) => part.type === 'source').length ?? 0,
  });
  return {
    ...message,
    metadata: { ...message.metadata, answered: verdict.answered, ...(verdict.reason ? { unansweredReason: verdict.reason } : {}) },
  };
}
