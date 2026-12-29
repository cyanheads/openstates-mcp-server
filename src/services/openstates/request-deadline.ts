/**
 * @fileoverview Share one deadline across dependent Open States reads.
 * @module services/openstates/request-deadline
 */
import type { Context } from '@cyanheads/mcp-ts-core';
import { timeout } from '@cyanheads/mcp-ts-core/errors';

/** Leave five seconds for the reply before the SDK's default 60-second client timeout. */
export async function withRequestDeadline<T>(
  ctx: Context,
  budgetMs: number,
  read: (bounded: Context) => Promise<T>,
): Promise<T> {
  ctx.signal.throwIfAborted();
  const deadline = new AbortController();
  const timer = setTimeout(
    () =>
      deadline.abort(
        timeout('Open States did not finish the requested lookups in time.', {
          reason: 'upstream_timeout',
          retryable: false,
        }),
      ),
    Math.min(55_000, budgetMs),
  );
  try {
    const value = await read({ ...ctx, signal: AbortSignal.any([ctx.signal, deadline.signal]) });
    ctx.signal.throwIfAborted();
    return value;
  } catch (error) {
    ctx.signal.throwIfAborted();
    deadline.signal.throwIfAborted();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
