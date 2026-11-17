import { AsyncLocalStorage } from "node:async_hooks";

/** Tokens one LLM call used, as the provider reported them. */
export interface LLMUsage {
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

const scope = new AsyncLocalStorage<LLMUsage[]>();

/** Called by LLM providers after every completion; a no-op outside withLLMUsage. */
export function reportLLMUsage(usage: LLMUsage): void {
  scope.getStore()?.push(usage);
}

/**
 * Runs `fn` and hands every LLM call it made (however deep, in parallel or not) to `onDone`,
 * also when `fn` throws — failed attempts were still billed. Errors from `onDone` are logged by
 * the caller's choice of handler and never replace `fn`'s own outcome.
 */
export async function withLLMUsage<T>(fn: () => Promise<T>, onDone: (usage: LLMUsage[]) => Promise<void>): Promise<T> {
  const usage: LLMUsage[] = [];
  try {
    return await scope.run(usage, fn);
  } finally {
    if (usage.length > 0) await onDone(usage).catch(() => undefined);
  }
}
