/**
 * @fileoverview Share one deadline across dependent Open States reads.
 * @module services/openstates/request-deadline
 */
import type { Context } from '@cyanheads/mcp-ts-core';
import { timeout } from '@cyanheads/mcp-ts-core/errors';

/** Leaves five seconds for the reply before the SDK's default 60-second client timeout. */
const DEFAULT_DEADLINE_MS = 55_000;

/**
 * An operator who lets one attempt run past the default deadline serves clients that wait longer, so
 * the whole budget applies.
 */
export function callDeadlineMs(requestTimeoutMs: number, budgetMs: number): number {
  return requestTimeoutMs > DEFAULT_DEADLINE_MS
    ? budgetMs
    : Math.min(DEFAULT_DEADLINE_MS, budgetMs);
}

/** Stop every read of one call at `deadlineMs` with a non-retryable `upstream_timeout`. */
export async function withRequestDeadline<T>(
  ctx: Context,
  deadlineMs: number,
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
    deadlineMs,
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
