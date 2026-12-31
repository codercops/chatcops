import {
  BudgetExceededError,
  estimateTokens,
  type AIProvider,
  type BudgetContext,
  type BudgetGuard,
  type Logger,
  type RetrievalQuery,
  type TokenUsage,
} from '@chatcops/core';

/** The visitor is waiting for the reply that comes after this. */
const TIMEOUT_MS = 4_000;
/** A dozen words need far less. The rest is for models that think first. */
const MAX_TOKENS = 400;

/** A budget's request number for one made before the reply: not counted as a reply, but refused when none are left. */
const BEFORE_THE_REPLY = 0;

/**
 * Lets a retriever ask the bot's model something short while it looks for
 * pages (`RetrievalQuery.ask`). Every request is checked against the budgets
 * and charged to them, and `onUsage` gets what it used. One that fails, takes
 * too long or would go over a budget resolves undefined. Undefined for a
 * provider without `step()`.
 */
export function modelAsker(options: {
  provider: AIProvider;
  budget?: { guard: BudgetGuard; context: BudgetContext };
  logger: Logger;
  signal?: AbortSignal;
  onUsage(usage: TokenUsage): void;
}): RetrievalQuery['ask'] {
  const { provider, budget, logger, signal } = options;
  const step = provider.step?.bind(provider);
  if (!step) return undefined;

  return async ({ instructions, question }) => {
    const estimate: TokenUsage = { inputTokens: estimateTokens({ content: instructions }) + estimateTokens({ content: question }), outputTokens: 0 };
    let settle: ((usage: TokenUsage) => Promise<void>) | undefined;
    try {
      settle = (await budget?.guard.before(budget.context, BEFORE_THE_REPLY, estimate))?.settle;
    } catch (error) {
      // The reply runs into the same budget next, and tells the visitor.
      if (error instanceof BudgetExceededError) return undefined;
      throw error;
    }

    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    let text = '';
    let reported: TokenUsage | undefined;
    let turnedAway = false;
    try {
      for await (const event of step({
        messages: [{ id: 'question', role: 'user', content: question, timestamp: Date.now() }],
        systemPrompt: instructions,
        maxTokens: MAX_TOKENS,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      })) {
        if (event.type === 'text-delta') text += event.delta;
        else if (event.type === 'finish') reported = event.usage;
      }
      return text.trim() || undefined;
    } catch (error) {
      if (signal?.aborted) return undefined;
      turnedAway = !text && !timeout.aborted;
      logger.warn(
        'model_question_failed',
        timeout.aborted
          ? `The model took more than ${TIMEOUT_MS / 1000} seconds to suggest search words, so the search went on without them.`
          : "The model couldn't suggest search words, so the search went on without them.",
        { error }
      );
      return undefined;
    } finally {
      const known = reported && reported.inputTokens + reported.outputTokens > 0;
      // Like a reply: without a report the estimate counts, unless the provider turned the request away.
      const used = known && reported ? reported : { inputTokens: turnedAway ? 0 : estimate.inputTokens, outputTokens: text ? estimateTokens({ content: text }) : 0 };
      options.onUsage(used);
      await settle?.(used).catch((error: unknown) => logger.error('budget_not_settled', "Couldn't record what a search used", { error }));
    }
  };
}
