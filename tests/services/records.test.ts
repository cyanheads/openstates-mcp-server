/**
 * @fileoverview Legislative records across fetch, normalization and both MCP surfaces.
 * @module tests/services/records
 */
import { parseConfig } from '@cyanheads/mcp-ts-core/config';
import {
  createInMemoryStorage,
  createMockContext,
  runToolContract,
} from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getEvent } from '@/mcp-server/tools/definitions/get-event.tool.js';
import { getJurisdiction } from '@/mcp-server/tools/definitions/get-jurisdiction.tool.js';
import { listJurisdictions } from '@/mcp-server/tools/definitions/list-jurisdictions.tool.js';
import { searchCommittees } from '@/mcp-server/tools/definitions/search-committees.tool.js';
import { searchEvents } from '@/mcp-server/tools/definitions/search-events.tool.js';
import {
  getOpenStatesApiService,
  initOpenStatesApiService,
  shutdownOpenStatesApiService,
} from '@/services/openstates/openstates-service.js';

const calls: URL[] = [];
function serve(response: (url: URL, signal: AbortSignal) => Response | Promise<Response>) {
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const request = new URL(url);
    calls.push(request);
    return response(request, init.signal!);
  });
}
function page(results: unknown[], total_items = results.length, current = 1) {
  return Response.json({
    results,
    pagination: {
      page: current,
      per_page: 20,
      total_items,
      max_page: Math.max(1, Math.ceil(total_items / 20)),
    },
  });
}
const text = (r: Awaited<ReturnType<typeof runToolContract>>) =>
  r.content?.map((b) => ('text' in b ? b.text : '')).join('\n');
beforeEach(() => {
  calls.length = 0;
  initOpenStatesApiService(parseConfig({}), createInMemoryStorage(), {
    apiKey: 'local-test',
    apiBaseUrl: 'https://example.test',
    dailyRequestBudget: 250,
    requestTimeoutMs: 45000,
    totalRequestBudgetMs: 90000,
  });
});
afterEach(() => {
  shutdownOpenStatesApiService();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const jurisdiction = 'wa';
const member = 'ocd-person/1effdaf6-73b9-413e-8161-8d2e7080d8df';
const other = 'ocd-person/00000000-0000-0000-0000-000000000000';
const committee = {
  id: 'a',
  name: 'Rules',
  classification: 'committee',
  parent_id: 'u',
  memberships: [
    { person_name: 'Lee', role: 'chair', person: { id: member, party: 'Independent' } },
    { person_name: 'Lee', role: 'member' },
  ],
};
it('keeps the default event set and forwards existing filters', async () => {
  serve(() => page([]));
  await runToolContract(searchEvents, {
    jurisdiction,
    require_bills: true,
    include: ['participants'],
  });
  expect(calls).toHaveLength(1);
  expect(Object.fromEntries(calls[0]!.searchParams)).toEqual({
    jurisdiction,
    require_bills: 'true',
    include: 'participants',
    page: '1',
    per_page: '10',
  });
});
it('selects only removed events and suggests switching back', async () => {
  serve(() => page([]));
  const r = await runToolContract(searchEvents, {
    jurisdiction,
    removed: true,
    require_bills: true,
  });
  expect(calls[0]?.searchParams.get('deleted')).toBe('true');
  expect(r.structuredContent).toMatchObject({
    appliedFilters: { removed: true },
    notice: expect.stringContaining('removed=false'),
  });
  expect(text(r)).toContain('without require_bills');
  expect(text(r)).toContain('removed=false');
});
it.each(['search', 'detail'])('keeps linked and sparse event records in %s', async (mode) => {
  const event = {
    id: 'ocd-event/test',
    name: 'Meeting',
    jurisdiction: { id: 'wa', name: 'Washington' },
    classification: 'hearing',
    description: '',
    status: 'confirmed',
    start_date: '2025-01-01',
    deleted: mode === 'detail',
    all_day: false,
    participants: [
      {
        name: 'Host',
        entity_type: 'committee',
        note: 'host',
        organization: { id: 'org', classification: 'committee' },
      },
      { name: 'Lee', entity_type: 'person', note: 'chair', person: { id: member } },
      { name: 'Guest', entity_type: 'person', note: ' ', person: null },
    ],
    agenda: [
      {
        description: 'Hearing',
        classification: [],
        subjects: [],
        related_entities: [
          {
            entity_type: 'bill',
            name: 'HB 1',
            note: 'consideration',
            bill: { id: 'b', title: 'Water *Act*' },
          },
        ],
      },
    ],
  };
  serve(() => (mode === 'detail' ? Response.json(event) : page([event])));
  const include = ['participants', 'agenda'];
  const r =
    mode === 'detail'
      ? await runToolContract(getEvent, { event_id: event.id, include })
      : await runToolContract(searchEvents, { jurisdiction, include });
  const expected = {
    all_day: false,
    deleted: mode === 'detail',
    participants: [
      { role: 'host', organization: { id: 'org', classification: 'committee' } },
      { role: 'chair', person: { id: member } },
      { name: 'Guest' },
    ],
    agenda: [{ related_entities: [{ bill: { title: 'Water *Act*' }, note: 'consideration' }] }],
  };
  expect(r.structuredContent).toMatchObject(mode === 'detail' ? expected : { results: [expected] });
  for (const field of [
    'All day:** false',
    'Deleted:** ' + String(mode === 'detail'),
    'host',
    member,
    'consideration',
    'Water \\*Act\\*',
  ])
    expect(text(r)).toContain(field);
});
it('maps only direct chamber parents in one lookup', async () => {
  serve((u) =>
    u.pathname === '/committees'
      ? page([committee, { ...committee, id: 'b', parent_id: 'a' }])
      : Response.json({
          organizations: [
            { id: 'u', classification: 'upper' },
            { id: 'a', classification: 'committee' },
          ],
        }),
  );
  const r = await runToolContract(searchCommittees, { jurisdiction: 'Washington' });
  expect(calls.map((u) => u.pathname)).toEqual(['/committees', '/jurisdictions/wa']);
  expect(r.structuredContent).toMatchObject({ results: [{ chamber: 'upper' }, { id: 'b' }] });
  expect(text(r)?.match(/Chamber:/g)).toHaveLength(1);
});
const query = { jurisdiction, member_id: [member, other, member], per_page: 1 };
it('matches across three pages before slicing, retaining only matching memberships', async () => {
  serve((u) => {
    if (u.pathname !== '/committees') return Response.json({}, { status: 429 });
    const p = Number(u.searchParams.get('page'));
    return page(
      Array.from({ length: p === 3 ? 1 : 20 }, (_, i) => ({
        ...committee,
        id: p + '-' + i,
        memberships: i === 0 && p !== 2 ? committee.memberships : [],
      })),
      41,
      p,
    );
  });
  const r = await runToolContract(searchCommittees, {
    ...query,
    page: 2,
    classification: 'committee',
    include: ['links'],
  });
  expect(r.structuredContent).toMatchObject({
    totalCount: 2,
    page: 2,
    maxPage: 2,
    results: [
      { id: '3-0', memberships: [{ person_id: member, role: 'chair', party: 'Independent' }] },
    ],
  });
  expect(text(r)).toContain(other);
  expect(text(r)).toContain('Independent');
  expect(text(r)).toContain('unavailable');
  expect(calls).toHaveLength(4);
  for (const u of calls.slice(0, 3)) {
    expect(u.searchParams.getAll('include')).toEqual(['links', 'memberships']);
    expect(u.searchParams.get('classification')).toBe('committee');
    expect(u.searchParams.get('per_page')).toBe('20');
  }
});
it('keeps requested full rosters and rejects invalid member IDs', async () => {
  serve(() => page([{ ...committee, parent_id: null }]));
  const r = await runToolContract(searchCommittees, { ...query, include: ['memberships'] });
  expect(r.structuredContent).toMatchObject({
    results: [{ memberships: [{ role: 'chair' }, { role: 'member' }] }],
  });
  for (const member_id of [[], ['invalid']])
    expect(searchCommittees.input.safeParse({ jurisdiction, member_id }).success).toBe(false);
});
it('distinguishes an empty member scan from an invalid page', async () => {
  serve(() => page([]));
  expect((await runToolContract(searchCommittees, query)).structuredContent).toMatchObject({
    totalCount: 0,
    notice: expect.stringContaining(member),
  });
  const r = await runToolContract(searchCommittees, { ...query, page: 2 });
  expect(r.structuredContent).toMatchObject({ error: { data: { reason: 'invalid_page' } } });
  expect(text(r)).toContain('max_page');
});
it('never finishes a partial scan after a rate limit', async () => {
  serve((u) =>
    u.searchParams.get('page') === '1'
      ? page(
          Array.from({ length: 20 }, (_, id) => ({ ...committee, id: String(id) })),
          21,
        )
      : Response.json({ detail: 'exceeded limit of 10/min: 11' }, { status: 429 }),
  );
  const r = await runToolContract(searchCommittees, query);
  expect(r.structuredContent).toMatchObject({
    error: { data: { reason: 'rate_limited', retryAfter: expect.any(Number) } },
  });
  expect(text(r)).toContain('retry');
});
it('does not infer no matches from missing or overlapping rosters', async () => {
  for (const rows of [[{ ...committee, memberships: null }], [committee, committee]]) {
    serve(() => page(rows));
    const r = await runToolContract(searchCommittees, query);
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('incomplete committee roster');
  }
});
const rosterPage = (total: number, p: number) =>
  page(
    Array.from({ length: p === 1 ? 20 : total - 20 }, (_, i) => ({
      ...committee,
      id: `${p}-${i}`,
      parent_id: null,
    })),
    total,
    p,
  );
it('reads the rosters afresh after pages that disagree', async () => {
  let total = 21;
  serve((u) => {
    const p = Number(u.searchParams.get('page'));
    return rosterPage(p === 2 ? total : 21, p);
  });
  const ctx = createMockContext({ tenantId: 'default' });
  const scan = () =>
    getOpenStatesApiService().searchCommittees({ jurisdiction, member_id: [member] }, ctx);
  total = 22;
  await expect(scan()).rejects.toMatchObject({ data: { reason: 'incomplete_rosters' } });
  total = 21;
  await expect(scan()).resolves.toMatchObject({ pagination: { total_items: 21 } });
  expect(calls).toHaveLength(4);
  await scan();
  expect(calls).toHaveLength(4);
});
it('reports a roster page that disappears mid-scan without blaming the page input', async () => {
  serve((u) =>
    u.searchParams.get('page') === '1'
      ? rosterPage(21, 1)
      : Response.json({ detail: 'invalid page, must be in [1, 1]' }, { status: 404 }),
  );
  const r = await runToolContract(searchCommittees, query);
  expect(r.structuredContent).toMatchObject({
    error: {
      data: {
        reason: 'incomplete_rosters',
        retryable: true,
        recovery: { hint: expect.stringContaining('memberships') },
      },
    },
  });
  expect(text(r)).toContain('Repeat the same call');
});
it('does not hide invalid credentials on chamber lookup', async () => {
  serve((u) =>
    u.pathname === '/committees'
      ? page([committee])
      : Response.json({ detail: 'Unauthorized' }, { status: 401 }),
  );
  const r = await runToolContract(searchCommittees, { jurisdiction });
  expect(r.isError).toBe(true);
});
it('ends a stalled chamber lookup with a notice', async () => {
  vi.useFakeTimers();
  const started = Promise.withResolvers<void>();
  serve((u, signal) => {
    if (u.pathname === '/committees') return page([committee]);
    started.resolve();
    return new Promise<Response>((_, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
    );
  });
  const call = runToolContract(searchCommittees, { jurisdiction });
  await started.promise;
  await vi.advanceTimersByTimeAsync(3001);
  expect((await call).structuredContent).toMatchObject({
    results: [{ id: 'a' }],
    notice: expect.stringContaining('unavailable'),
  });
});
it('propagates cancellation during chamber lookup', async () => {
  const c = new AbortController();
  serve((u) => {
    if (u.pathname === '/committees') return page([committee]);
    c.abort();
    throw c.signal.reason;
  });
  await expect(
    getOpenStatesApiService().searchCommittees(
      { jurisdiction },
      createMockContext({ signal: c.signal }),
    ),
  ).rejects.toThrow();
});
it.each(['detail', 'list'])('exposes downloads in %s, districts only in detail', async (mode) => {
  const download = {
    data_type: 'csv',
    updated_at: '2025-01-01',
    url: 'https://data.openstates.org/csv/a_b.zip',
  };
  const district = {
    label: 'Rockingham 13',
    role: 'Representative',
    division_id: 'district',
    maximum_memberships: 2,
  };
  const record = {
    id: 'nh',
    name: 'New Hampshire',
    classification: 'state',
    url: 'https://example.org',
    latest_bill_update: '',
    latest_people_update: '',
    legislative_sessions: [
      {
        name: 'Session',
        identifier: '2025',
        classification: '',
        start_date: '',
        end_date: '',
        downloads: [download],
      },
    ],
    organizations: [{ name: 'House', districts: [district] }, {}],
  };
  serve(() => (mode === 'detail' ? Response.json(record) : page([record])));
  const include = ['organizations', 'legislative_sessions'];
  const r =
    mode === 'detail'
      ? await runToolContract(getJurisdiction, { jurisdiction_id: 'nh', include })
      : await runToolContract(listJurisdictions, { include, per_page: 20 });
  expect(text(r)).toContain(download.url);
  expect(text(r)).toContain(download.updated_at);
  if (mode === 'detail') {
    expect(r.structuredContent).toMatchObject({
      organizations: [{ districts: [district] }, {}],
      legislative_sessions: [{ downloads: [download] }],
    });
    expect(text(r)).toContain('Rockingham 13');
  } else {
    expect(r.structuredContent).toMatchObject({
      results: [{ legislative_sessions: [{ downloads: [download] }] }],
    });
    expect(JSON.stringify(r)).not.toContain('Rockingham');
  }
});
