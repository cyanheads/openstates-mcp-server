/**
 * @fileoverview Bill path diagnostics through tool dispatch, including the real credential, cache
 * and deadline paths. Only the upstream HTTP exchange is stubbed.
 * @module tests/tools/bill-session.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getBill } from '@/mcp-server/tools/definitions/get-bill.tool.js';
import {
  getOpenStatesApiService,
  initOpenStatesApiService,
  shutdownOpenStatesApiService,
} from '@/services/openstates/openstates-service.js';

const path = { jurisdiction: 'WA', session: '2025', bill_id: 'HB1000' };
const recent = { identifier: '2025-2026', start_date: '2025-01-13' };
const inventory = {
  legislative_sessions: [
    { identifier: 'Special Session', start_date: '' },
    { identifier: '2023-2024', start_date: '2023-01-09' },
    recent,
  ],
};
const missing = () => Response.json({ detail: 'No such Bill.' }, { status: 404 });
const fetchStub = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

function start(dailyRequestBudget = 250, totalRequestBudgetMs = 90_000, requestTimeoutMs = 45_000) {
  initOpenStatesApiService(
    {} as Parameters<typeof initOpenStatesApiService>[0],
    {} as Parameters<typeof initOpenStatesApiService>[1],
    {
      apiKey: 'server-key',
      apiBaseUrl: 'https://v3.openstates.org',
      dailyRequestBudget,
      requestTimeoutMs,
      totalRequestBudgetMs,
    },
  );
}

beforeEach(() => {
  fetchStub.mockReset().mockImplementation(async () => missing());
  vi.stubGlobal('fetch', fetchStub);
});

afterEach(() => {
  shutdownOpenStatesApiService();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('bill lookup', () => {
  it('never checks sessions for an OCD bill ID, even alongside path fields', async () => {
    start();
    const id = 'ocd-bill/00000000-0000-4000-8000-000000000000';
    const result = await runToolContract(getBill, { ...path, openstates_id: id });
    expect(result.structuredContent).toMatchObject({
      error: { message: `Bill not found: ${id}`, data: { reason: 'not_found' } },
    });
    expect(fetchStub).toHaveBeenCalledTimes(1);
  });

  it('skips diagnosis for a rejected ID or a rate-limited bill', async () => {
    start();
    const invalid = await runToolContract(getBill, { ...path, openstates_id: 'wa/2025' });
    expect(invalid.structuredContent).toMatchObject({
      error: { data: { reason: 'invalid_openstates_id' } },
    });
    expect(fetchStub).not.toHaveBeenCalled();
    fetchStub.mockResolvedValueOnce(
      Response.json({ detail: 'exceeded limit of 10/min: 11' }, { status: 429 }),
    );
    const limited = await runToolContract(getBill, path);
    expect(limited.structuredContent).toMatchObject({
      error: { data: { reason: 'rate_limited' } },
    });
    expect(fetchStub).toHaveBeenCalledTimes(1);
  });

  it('makes just the bill request on success', async () => {
    start();
    fetchStub.mockResolvedValueOnce(Response.json({ identifier: 'HB 1000' }));
    const ctx = createMockContext({ errors: getBill.errors });
    await expect(getBill.handler(path, ctx)).resolves.toMatchObject({ identifier: 'HB 1000' });
    expect(fetchStub).toHaveBeenCalledTimes(1);
  });
});

describe('bill path 404', () => {
  it.each([
    path,
    { openstates_id: ' WA/2025/HB1000/ ' },
    { openstates_id: 'WA%2F2025%2FHB1000', jurisdiction: 'TX', session: '89R', bill_id: 'SB1' },
  ])('uses the resolved path and lists exact identifiers newest first for %j', async (args) => {
    start();
    fetchStub.mockResolvedValueOnce(missing()).mockResolvedValueOnce(Response.json(inventory));
    const result = await runToolContract(getBill, args);
    const message =
      'Session "2025" is not listed for WA. Available sessions: "2025-2026", "2023-2024", "Special Session".';
    expect(result).toMatchObject({
      isError: true,
      structuredContent: {
        error: {
          code: JsonRpcErrorCode.NotFound,
          message,
          data: {
            reason: 'not_found',
            recovery: { hint: expect.stringContaining('openstates_get_jurisdiction') },
          },
        },
      },
      content: [{ text: expect.stringContaining(message) }],
    });
    expect(fetchStub.mock.calls.map(([url]) => String(url))).toEqual([
      'https://v3.openstates.org/bills/WA/2025/HB1000',
      'https://v3.openstates.org/jurisdictions/WA?include=legislative_sessions',
    ]);
  });

  it.each([
    { legislative_sessions: [{ identifier: '2025', start_date: '' }, recent] },
    {},
    { legislative_sessions: [] },
    { legislative_sessions: '2025-2026' },
    { legislative_sessions: [recent, null] },
    { legislative_sessions: [recent, { identifier: ' ', start_date: '' }] },
    { legislative_sessions: [recent, { identifier: '2024', start_date: 'not a date' }] },
  ])('keeps the original miss with a match or unusable inventory %j', async (body) => {
    start();
    fetchStub.mockResolvedValueOnce(missing()).mockResolvedValueOnce(Response.json(body));
    const result = await runToolContract(getBill, path);
    expect(result.structuredContent).toMatchObject({
      error: { message: 'Bill not found: WA/2025/HB1000', data: { reason: 'not_found' } },
    });
    expect(fetchStub).toHaveBeenCalledTimes(2);
  });

  it.each([401, 403, 404, 422, 429, 500, 503, 504, 200])(
    'keeps the original miss after one failed check (HTTP %i)',
    async (status) => {
      start();
      fetchStub
        .mockResolvedValueOnce(missing())
        .mockResolvedValueOnce(new Response('unavailable', { status }));
      const result = await runToolContract(getBill, path);
      expect(result.structuredContent).toMatchObject({
        error: {
          message: 'Bill not found: WA/2025/HB1000',
          data: {
            reason: 'not_found',
            recovery: { hint: expect.stringContaining('openstates_search_bills') },
          },
        },
      });
      expect(fetchStub).toHaveBeenCalledTimes(2);
    },
  );

  it('uses cached sessions even when the bill itself spends the last request', async () => {
    start(2);
    const ctx = createMockContext({ errors: getBill.errors });
    fetchStub.mockResolvedValueOnce(Response.json(inventory));
    await getOpenStatesApiService().getJurisdiction('WA', ['legislative_sessions'], ctx);
    await expect(getBill.handler(path, ctx)).rejects.toMatchObject({
      message: expect.stringContaining('"2025-2026"'),
    });
    expect(fetchStub).toHaveBeenCalledTimes(2);
  });

  it('uses only the active key for both attempts and charges the shared key on each miss', async () => {
    start(1);
    const shared = await runToolContract(getBill, path);
    expect(shared.structuredContent).toMatchObject({
      error: { message: 'Bill not found: WA/2025/HB1000' },
    });
    expect(fetchStub).toHaveBeenCalledTimes(1);
    fetchStub.mockResolvedValueOnce(missing()).mockResolvedValueOnce(Response.json(inventory));
    const own = await runToolContract(getBill, { ...path, openstatesApiKey: 'caller-example-123' });
    expect(own.structuredContent).toMatchObject({
      error: { message: expect.stringContaining('"2025-2026"') },
    });
    expect(
      fetchStub.mock.calls.map(([, init]) => new Headers(init.headers).get('X-API-KEY')),
    ).toEqual(['server-key', 'caller-example-123', 'caller-example-123']);
  });

  it('charges the diagnostic against the same shared quota', async () => {
    start(2);
    fetchStub.mockResolvedValueOnce(missing()).mockResolvedValueOnce(Response.json(inventory));
    const miss = await runToolContract(getBill, path);
    expect(miss.structuredContent).toMatchObject({
      error: { message: expect.stringContaining('"2025-2026"') },
    });
    const limited = await runToolContract(getBill, { ...path, bill_id: 'HB2' });
    expect(limited.structuredContent).toMatchObject({
      error: { data: { reason: 'rate_limited' } },
    });
    expect(fetchStub).toHaveBeenCalledTimes(2);
  });

  it.each([
    { budgetMs: 90_000, billMs: 10, remainingMs: 3_000 },
    { budgetMs: 45_000, billMs: 44_980, remainingMs: 20 },
  ])('limits a stalled check to $remainingMs ms', async ({ budgetMs, billMs, remainingMs }) => {
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
    start(250, budgetMs);
    // Wait for the cache digest before advancing the network clock.
    const sent = Promise.withResolvers<AbortSignal>();
    fetchStub
      .mockImplementationOnce(async () => {
        vi.advanceTimersByTime(billMs);
        return missing();
      })
      .mockImplementationOnce(async (_, { signal }) => {
        if (!signal) throw new Error('Missing request signal');
        sent.resolve(signal);
        return new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
      });
    const result = runToolContract(getBill, path);
    const signal = await sent.promise;
    vi.advanceTimersByTime(remainingMs - 1);
    expect(signal.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(signal.aborted).toBe(true);
    expect((await result).structuredContent).toMatchObject({
      error: { message: 'Bill not found: WA/2025/HB1000' },
    });
    expect(fetchStub).toHaveBeenCalledTimes(2);
  });

  it.each(['get', 'set'] as const)('bounds a stalled diagnostic cache %s', async (operation) => {
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
    start();
    const ctx = createMockContext({ errors: getBill.errors });
    const waiting = Promise.withResolvers<void>();
    const blocked = async (): Promise<never> => {
      waiting.resolve();
      return new Promise(() => {});
    };
    if (operation === 'get') {
      vi.spyOn(ctx.state, 'get').mockResolvedValueOnce(null).mockImplementationOnce(blocked);
    } else {
      vi.spyOn(ctx.state, 'set').mockImplementationOnce(blocked);
    }
    fetchStub.mockResolvedValueOnce(missing()).mockResolvedValueOnce(Response.json(inventory));
    const result = Promise.resolve(getBill.handler(path, ctx)).catch((error: unknown) => error);
    await waiting.promise;
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await Promise.race([result, Promise.resolve('still waiting')])).toMatchObject({
      message: 'Bill not found: WA/2025/HB1000',
    });
    expect(fetchStub).toHaveBeenCalledTimes(operation === 'get' ? 1 : 2);
  });

  it('keeps a slow primary cache miss outside the request clock', async () => {
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
    start(250, 1_000, 1_000);
    const ctx = createMockContext({ errors: getBill.errors });
    vi.spyOn(ctx.state, 'get').mockImplementationOnce(async () => {
      vi.advanceTimersByTime(900);
      return null;
    });
    fetchStub.mockImplementationOnce(async (_, { signal }) => {
      vi.advanceTimersByTime(900);
      signal?.throwIfAborted();
      return Response.json({ identifier: 'HB 1000' });
    });
    await expect(getBill.handler(path, ctx)).resolves.toMatchObject({ identifier: 'HB 1000' });
  });

  it('stops waiting on cancellation even when the inventory cache fails later', async () => {
    start();
    const caller = new AbortController();
    const ctx = createMockContext({ errors: getBill.errors, signal: caller.signal });
    const read = Promise.withResolvers<never>();
    const waiting = Promise.withResolvers<void>();
    vi.spyOn(ctx.state, 'get')
      .mockResolvedValueOnce(null)
      .mockImplementationOnce(() => {
        waiting.resolve();
        return read.promise;
      });
    const result = getBill.handler(path, ctx);
    await waiting.promise;
    caller.abort();
    await expect(result).rejects.toBe(caller.signal.reason);
    read.reject(new Error('Late failure'));
    expect(fetchStub).toHaveBeenCalledTimes(1);
  });

  it('offers recovery on a caller 429 with no known reset', async () => {
    start();
    fetchStub.mockResolvedValueOnce(new Response('blocked', { status: 429 }));
    const result = await runToolContract(getBill, { ...path, openstatesApiKey: 'inert-key' });
    const hint = 'The reset time is unknown. Check the active key’s quota before retrying.';
    expect(result.structuredContent).toMatchObject({
      error: { data: { reason: 'rate_limited', recovery: { hint } } },
    });
    expect(result.content).toMatchObject([{ text: expect.stringContaining(hint) }]);
    expect(fetchStub).toHaveBeenCalledTimes(1);
  });

  it('skips the extra request near the client deadline', async () => {
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
    start(250, 90_000, 60_000);
    fetchStub.mockImplementationOnce(async () => {
      vi.advanceTimersByTime(55_000);
      return missing();
    });
    const result = await runToolContract(getBill, path);
    expect(result.structuredContent).toMatchObject({
      error: { message: 'Bill not found: WA/2025/HB1000' },
    });
    expect(fetchStub).toHaveBeenCalledTimes(1);
  });

  it.each(['dispatch', 'handler'])(
    'propagates cancellation through the %s during the check',
    async (boundary) => {
      start();
      const caller = new AbortController();
      const reason = new DOMException('Cancelled the bill lookup', 'AbortError');
      fetchStub.mockResolvedValueOnce(missing()).mockImplementationOnce(async (_, { signal }) => {
        caller.abort(reason);
        throw signal?.reason;
      });
      if (boundary === 'handler') {
        const ctx = createMockContext({ errors: getBill.errors, signal: caller.signal });
        await expect(getBill.handler(path, ctx)).rejects.toBe(reason);
      } else {
        const result = await runToolContract(getBill, path, { context: { signal: caller.signal } });
        expect(result.structuredContent).toMatchObject({
          error: { code: JsonRpcErrorCode.RequestCancelled, message: reason.message },
        });
        expect(result.content).toMatchObject([{ text: expect.stringContaining(reason.message) }]);
      }
      expect(fetchStub.mock.calls[1]?.[1].signal?.reason).toBe(reason);
    },
  );
});
