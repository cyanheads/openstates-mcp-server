/**
 * @fileoverview Exercise credential handling through served tools and actual failure logging.
 * @module tests/tools/caller-key.test
 */

import { logger } from '@cyanheads/mcp-ts-core/utils';
import { createWorkerHandler } from '@cyanheads/mcp-ts-core/worker';
import { afterEach, expect, it, vi } from 'vitest';
import { getBill } from '@/mcp-server/tools/definitions/get-bill.tool.js';
import { getCommittee } from '@/mcp-server/tools/definitions/get-committee.tool.js';
import { getEvent } from '@/mcp-server/tools/definitions/get-event.tool.js';
import { getJurisdiction } from '@/mcp-server/tools/definitions/get-jurisdiction.tool.js';
import { getLegislatorsByLocation } from '@/mcp-server/tools/definitions/get-legislators-by-location.tool.js';
import { listJurisdictions } from '@/mcp-server/tools/definitions/list-jurisdictions.tool.js';
import { searchBills } from '@/mcp-server/tools/definitions/search-bills.tool.js';
import { searchCommittees } from '@/mcp-server/tools/definitions/search-committees.tool.js';
import { searchEvents } from '@/mcp-server/tools/definitions/search-events.tool.js';
import { searchPeople } from '@/mcp-server/tools/definitions/search-people.tool.js';
import {
  initOpenStatesApiService,
  shutdownOpenStatesApiService,
} from '@/services/openstates/openstates-service.js';

const sentinel = 'caller-sentinel-77345526';
const scoped = { jurisdiction: 'wa' };
const calls = [
  [getBill, { ...scoped, session: '2025', bill_id: 'HB 1' }],
  [getCommittee, { committee_id: 'ocd-organization/test' }],
  [getEvent, { event_id: 'ocd-event/test' }],
  [getJurisdiction, { jurisdiction_id: 'wa' }],
  [getLegislatorsByLocation, { latitude: 47.6, longitude: -122.3 }],
  [listJurisdictions, {}],
  [searchBills, scoped],
  [searchCommittees, scoped],
  [searchEvents, scoped],
  [searchPeople, scoped],
] as const;

afterEach(() => {
  shutdownOpenStatesApiService();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('uses only the caller header across all ten tools and keeps it out of logs, telemetry and responses', async () => {
  vi.stubEnv('LOG_TOOL_FAILURE_PAYLOADS', 'true');
  const logs = [
    vi.spyOn(logger, 'info'),
    vi.spyOn(logger, 'debug'),
    vi.spyOn(logger, 'warning'),
    vi.spyOn(logger, 'error'),
  ];
  initOpenStatesApiService(
    {} as Parameters<typeof initOpenStatesApiService>[0],
    {} as Parameters<typeof initOpenStatesApiService>[1],
    {
      apiKey: 'server-key',
      apiBaseUrl: 'https://v3.openstates.org',
      requestTimeoutMs: 45_000,
      totalRequestBudgetMs: 90_000,
      dailyRequestBudget: 250,
    },
  );
  const worker = createWorkerHandler({
    name: 'openstates-mcp-server',
    title: 'openstates-mcp-server',
    tools: calls.map(([definition]) => definition),
  });
  const upstream = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({ detail: `invalid key ${sentinel}` }, { status: 401 }),
  );
  vi.stubGlobal('fetch', upstream);

  async function call(name: string, args: object) {
    const response = await worker.fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          Accept: 'application/json, text/event-stream',
          'Content-Type': 'application/json',
          'MCP-Protocol-Version': '2026-07-28',
          'Mcp-Method': 'tools/call',
          'Mcp-Name': name,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name,
            arguments: { openstatesApiKey: sentinel, ...args },
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientInfo': { name: 'credential-test', version: '1.0.0' },
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
        }),
      }),
      { LOG_TOOL_FAILURE_PAYLOADS: 'true' } as never,
      { waitUntil: () => {}, passThroughOnException: () => {} } as never,
    );
    const text = await response.text();
    expect(text).not.toContain(sentinel);
    const data = text.split('\n').find((line) => line.startsWith('data:'));
    return JSON.parse(data ? data.slice(5) : text).result;
  }

  for (const [definition, args] of calls) {
    const result = await call(definition.name, args);
    expect(result.structuredContent.error.data.reason).toBe('invalid_api_key');
    expect(result.content[0].text).toContain('Check your Open States key');
  }
  expect(upstream).toHaveBeenCalledTimes(10);
  for (const key of [sentinel + '\n', sentinel + '\0', sentinel + '☃']) {
    expect(await call(listJurisdictions.name, { openstatesApiKey: key })).toMatchObject({
      isError: true,
    });
  }
  expect(await call(searchBills.name, {})).toMatchObject({ isError: true });
  expect(upstream).toHaveBeenCalledTimes(10);
  upstream.mockResolvedValueOnce(
    Response.json({ detail: sentinel }, { status: 429, headers: { 'Retry-After': '7' } }),
  );
  const limited = await call(listJurisdictions.name, {});
  expect(limited.structuredContent.error.data).toMatchObject({
    reason: 'rate_limited',
    retryAfter: 7,
  });
  expect(limited.content[0].text).toContain('your openstatesApiKey');
  upstream.mockResolvedValueOnce(
    Response.json({
      results: [],
      pagination: { total_items: 0, max_page: 1, page: 1, per_page: 52 },
      nested: [sentinel],
    }),
  );
  expect(await call(listJurisdictions.name, {})).toMatchObject({ isError: true });
  upstream.mockResolvedValueOnce(
    Response.json({
      results: [],
      pagination: { total_items: 0, max_page: 1, page: 1, per_page: 52 },
    }),
  );
  const ok = await call(listJurisdictions.name, {});
  expect(ok.structuredContent.results).toEqual([]);
  expect(ok.content[0].text).toBeTruthy();
  expect(upstream).toHaveBeenCalledTimes(13);
  for (const [url, init] of upstream.mock.calls) {
    expect(url).not.toContain(sentinel);
    expect(new Headers(init.headers).get('X-API-KEY')).toBe(sentinel);
  }
  const records = JSON.stringify(logs.map((log) => log.mock.calls));
  expect(records).toContain('Tool failure payload:');
  expect(records).toContain('Tool execution finished.');
  expect(records).not.toContain(sentinel);
});
