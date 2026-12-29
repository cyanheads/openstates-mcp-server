/**
 * @fileoverview Assert raw filter echoes separately from Open States wire values.
 * @module tests/tools/date-filters.test
 */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { searchBills } from '@/mcp-server/tools/definitions/search-bills.tool.js';
import { searchEvents } from '@/mcp-server/tools/definitions/search-events.tool.js';
import {
  initOpenStatesApiService,
  shutdownOpenStatesApiService,
} from '@/services/openstates/openstates-service.js';

const fetchPage = vi.fn(async (_url: string) =>
  Response.json({
    results: [],
    pagination: { page: 1, per_page: 10, max_page: 1, total_items: 0 },
  }),
);

beforeEach(() => {
  fetchPage.mockClear();
  vi.stubGlobal('fetch', fetchPage);
  initOpenStatesApiService(
    {} as Parameters<typeof initOpenStatesApiService>[0],
    {} as Parameters<typeof initOpenStatesApiService>[1],
    {
      apiKey: 'fixture',
      apiBaseUrl: 'https://v3.openstates.org',
      requestTimeoutMs: 45000,
      totalRequestBudgetMs: 90000,
      dailyRequestBudget: 250,
    },
  );
});
afterEach(() => {
  shutdownOpenStatesApiService();
  vi.unstubAllGlobals();
});

it.each([
  [
    searchEvents,
    { after: '2024-02-29', before: '2024-03-01' },
    { after: '2024-02-29', before: '2024-03-01' },
  ],
  [
    searchEvents,
    { after: '2026-11-19T11:00:00-08:00', before: '2026-11-20T01:02:03.123456+0230' },
    { after: '2026-11-19T19:00:00+00:00', before: '2026-11-19T22:32:03.123456+00:00' },
  ],
  [
    searchBills,
    {
      action_since: '2024-02-29T23:00:00-08:00',
      updated_since: '2025-01-01T00:00:00Z',
      created_since: '2024-12-31T19:00-05:00',
    },
    {
      action_since: '2024-02-29',
      updated_since: '2025-01-01T00:00:00+00:00',
      created_since: '2025-01-01T00:00:00+00:00',
    },
  ],
  [
    searchBills,
    { action_since: '2025-01-01', created_since: '2025-01-01T01:00:00' },
    { action_since: '2025-01-01', created_since: '2025-01-01T01:00:00+00:00' },
  ],
  [
    searchBills,
    { updated_since: '2025-01-01T01:00:00.5Z', created_since: '2025-01-01T01:00:00.1234567Z' },
    {
      updated_since: '2025-01-01T01:00:00.500000+00:00',
      created_since: '2025-01-01T01:00:00.123456+00:00',
    },
  ],
] as const)(
  'preserves inputs and sends the right cutoff for $name %j',
  async (tool, input, expected) => {
    const result = await runToolContract(tool, { jurisdiction: 'wa', ...input });
    expect(result.structuredContent).toMatchObject({ appliedFilters: input });
    for (const literal of Object.values(input))
      expect(JSON.stringify(result.content)).toContain(literal);
    const params = new URL(fetchPage.mock.calls[0]![0]).searchParams;
    for (const [key, value] of Object.entries(expected)) expect(params.get(key)).toBe(value);
  },
);

it.each([
  [searchBills, 'action_since', '2025-02-29'],
  [searchBills, 'updated_since', '2026-02-30T01:00Z'],
  [searchBills, 'created_since', '2026-01-01T00:00+24:00'],
  [searchEvents, 'after', '2026-01-01T10:65:01'],
  [searchEvents, 'before', '2026-01-01T12:15:01+00:60'],
  [searchEvents, 'after', '2025-04-31'],
] as const)('rejects invalid %s %s %s before I/O', async (tool, field, value) => {
  const result = await runToolContract(tool, { jurisdiction: 'wa', [field]: value });
  expect(result.isError).toBe(true);
  expect(JSON.stringify(result.content)).toContain(field);
  expect(fetchPage).not.toHaveBeenCalled();
});
