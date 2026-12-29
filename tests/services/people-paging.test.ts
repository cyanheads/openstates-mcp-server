/**
 * @fileoverview People and jurisdiction paging through the real client and tool contracts.
 * @module tests/services/people-paging
 */
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getLegislatorsByLocation } from '@/mcp-server/tools/definitions/get-legislators-by-location.tool.js';
import { searchPeople } from '@/mcp-server/tools/definitions/search-people.tool.js';
import {
  getOpenStatesApiService,
  initOpenStatesApiService,
  shutdownOpenStatesApiService,
} from '@/services/openstates/openstates-service.js';

const point = { latitude: 42.8806, longitude: -71.3273 };
const nh = 'ocd-division/country:us/state:nh';
const person = (
  id: string,
  name: string,
  division_id = nh + '/sldl:rockingham_13',
  classification = 'state',
) => ({
  id,
  name,
  jurisdiction: {
    id: classification,
    name: classification === 'state' ? 'New Hampshire' : 'United States',
    classification,
  },
  current_role: {
    org_classification: 'lower',
    title: 'Representative',
    district: 'Rockingham 13',
    division_id,
  },
});
const roster = Array.from({ length: 10 }, (_, i) => person(String(i), 'Member ' + i));
const divisions = [
  { state: 'NH', division_set: 'sldl', name: 'Rockingham 13', id: nh + '/sldl:rockingham_13' },
  { state: 'NH', division_set: 'sldu', name: '19', id: nh + '/sldu:19' },
  { state: 'NH', division_set: 'cd', name: 'NH-01', id: nh + '/cd:1' },
];
const calls: URL[] = [];
function serve(reply: (url: URL, signal: AbortSignal) => Response | Promise<Response>) {
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input);
    calls.push(url);
    return reply(url, init.signal!);
  });
}
function page(results: unknown[], total_items = results.length, per_page = 50, current = 1) {
  return Response.json({
    results,
    pagination: {
      page: current,
      per_page,
      total_items,
      max_page: Math.max(1, Math.ceil(total_items / per_page)),
    },
  });
}
const text = (r: Awaited<ReturnType<typeof runToolContract>>) =>
  r.content?.map((b) => ('text' in b ? b.text : '')).join('\n');
beforeEach(() => {
  calls.length = 0;
  initOpenStatesApiService(
    {} as Parameters<typeof initOpenStatesApiService>[0],
    {} as Parameters<typeof initOpenStatesApiService>[1],
    {
      apiKey: 'local-test',
      apiBaseUrl: 'https://example.test',
      dailyRequestBudget: 250,
      requestTimeoutMs: 45000,
      totalRequestBudgetMs: 90000,
    },
  );
});
afterEach(() => {
  shutdownOpenStatesApiService();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('keeps short geo lookups on one request with the requested includes', async () => {
  serve(() => page(roster.slice(1)));
  const r = await runToolContract(getLegislatorsByLocation, { ...point, include: ['links'] });
  expect(r.structuredContent).toMatchObject({ count: 9, stateCount: 9, federalCount: 0 });
  expect(text(r)).toContain('9 legislators found');
  expect(calls).toHaveLength(1);
  expect(calls[0]?.searchParams.getAll('include')).toEqual(['links']);
});
it('completes capped locations by division, retaining both tiers without unrelated seats', async () => {
  serve(({ pathname, searchParams: q }) => {
    if (pathname === '/people.geo') return page(roster);
    if (pathname === '/divisions.geo') return Response.json({ divisions });
    switch (q.get('district')) {
      case 'New Hampshire':
        return page([person('sen', 'Hassan', nh, 'country')]);
      case 'NH-1':
        return page([person('rep', 'Pappas', nh + '/cd:1', 'country')]);
      case 'Rockingham 13':
        return page([...roster, person('wrong', 'Unrelated', nh + '/sldu:13')]);
      case '19':
        return page([person('state', 'Birdsell', nh + '/sldu:19')]);
      default:
        return page([]);
    }
  });
  const r = await runToolContract(getLegislatorsByLocation, { ...point, include: ['links'] });
  expect(r.structuredContent).toMatchObject({ count: 13, stateCount: 11, federalCount: 2 });
  expect(text(r)).toContain('Hassan');
  expect(text(r)).not.toContain('Unrelated');
  expect(
    calls
      .filter((u) => u.pathname === '/people')
      .every((u) => u.searchParams.get('include') === 'links'),
  ).toBe(true);
});
it.each([
  ['a refused lookup', () => Response.json({ detail: 'limit' }, { status: 429 })],
  ['a page without results', () => Response.json({})],
  ['a null page', () => Response.json(null)],
])('discloses an incomplete list after %s', async (_, reply) => {
  serve(({ pathname }) => {
    if (pathname === '/people.geo') return page(roster);
    return pathname === '/divisions.geo' ? Response.json({ divisions }) : reply();
  });
  const r = await runToolContract(getLegislatorsByLocation, point);
  expect(r.structuredContent).toMatchObject({
    count: 10,
    truncated: true,
    notice: expect.stringContaining('missing'),
  });
  expect(text(r)).toContain('missing');
});
it('reads every name page despite short pages, then deduplicates and slices', async () => {
  const same = person('1', 'Jamie Pedersen');
  serve((u) => {
    const i = Number(u.searchParams.get('page'));
    return page([same, ...(i === 3 ? [person('2', same.name)] : [])], 102, 50, i);
  });
  const r = await runToolContract(searchPeople, {
    jurisdiction: 'wa',
    name: 'Pedersen',
    page: 2,
    per_page: 1,
  });
  expect(r.structuredContent).toMatchObject({ totalCount: 2, maxPage: 2, results: [{ id: '2' }] });
  expect(text(r)).toContain('2 legislators');
  expect(calls).toHaveLength(3);
});
it('filters aliases and punctuation alongside exact hits without leaking internal aliases', async () => {
  serve(() =>
    page([
      person('1', 'Rodriguez'),
      { ...person('2', 'Lebrón'), other_names: [{ name: 'Lebrón Rodríguez', note: '' }] },
      person('3', 'Redragxxz'),
    ]),
  );
  const r = await runToolContract(searchPeople, { jurisdiction: 'pr', name: 'Rodriguez' });
  expect(calls[0]?.searchParams.get('name')).toBe('R_dr_g__z');
  expect(calls[0]?.searchParams.getAll('include')).toEqual(['other_names']);
  expect(r.structuredContent).toMatchObject({
    totalCount: 2,
    notice: expect.stringContaining('accent'),
    results: [{ id: '1' }, { id: '2' }],
  });
  expect(JSON.stringify(r.structuredContent)).not.toContain('other_names');
  expect(text(r)).toContain('accent');
});
it('searches as typed when the broadened name would read most of a roster', async () => {
  const cornyn = person('1', 'John Cornyn');
  serve((u) => {
    const typed = u.searchParams.get('name') === 'Cornyn';
    return page([typed ? cornyn : person('2', 'Corey Noise')], typed ? 1 : 251);
  });
  const r = await runToolContract(searchPeople, { jurisdiction: 'us', name: 'Cornyn' });
  expect(calls.map((u) => u.searchParams.get('name'))).toEqual(['__r___', 'Cornyn']);
  expect(r.structuredContent).toMatchObject({
    totalCount: 1,
    results: [{ id: '1' }],
    notice: expect.stringMatching(/as typed.*too many.*Accents and punctuation must match/u),
  });
  expect(text(r)).toContain('as typed');
});
it('reads a broadened name of five pages in full', async () => {
  serve((u) => {
    const i = Number(u.searchParams.get('page'));
    return page([person(String(i), i === 5 ? 'Córnyn' : 'Corey Noise')], 250, 50, i);
  });
  const r = await runToolContract(searchPeople, { jurisdiction: 'us', name: 'Cornyn' });
  expect(calls).toHaveLength(5);
  expect(r.structuredContent).toMatchObject({ totalCount: 1, results: [{ id: '5' }] });
});
it('keeps chamber order and skips the unicameral read after a typed fallback', async () => {
  serve((u) => {
    const typed = u.searchParams.get('name') === 'Ross';
    const arm = u.searchParams.get('org_classification')!;
    if (!typed) return page([person('x', 'Ricardo Sosa')], 300);
    return page(arm === 'lower' ? [person(arm, 'Ross')] : []);
  });
  const r = await runToolContract(searchPeople, {
    jurisdiction: 'us',
    name: 'Ross',
    org_classification: 'legislature',
  });
  expect(
    calls.map((u) => [u.searchParams.get('org_classification'), u.searchParams.get('name')]),
  ).toEqual([
    ['upper', 'R___'],
    ['upper', 'Ross'],
    ['lower', 'Ross'],
  ]);
  expect(r.structuredContent).toMatchObject({ results: [{ id: 'lower' }] });
});
it.each([
  ['Li', ['L_', 'Li', 'Li']],
  ['Ann', ['Ann', 'Ann']],
])('serves one upstream page when %s matches too many records as typed', async (name, sent) => {
  serve((u) => {
    const per_page = Number(u.searchParams.get('per_page'));
    return page(roster, 1760, per_page, Number(u.searchParams.get('page')));
  });
  const r = await runToolContract(searchPeople, {
    jurisdiction: 'us',
    name,
    page: 2,
    per_page: 20,
  });
  expect(calls.map((u) => u.searchParams.get('name'))).toEqual(sent);
  const last = calls.at(-1)!.searchParams;
  expect([last.get('page'), last.get('per_page'), last.has('include')]).toEqual(['2', '20', false]);
  expect(r.structuredContent).toMatchObject({
    totalCount: 1760,
    maxPage: 88,
    results: roster.map(({ id }) => ({ id })),
    notice: expect.stringMatching(/as typed.*can repeat.*longer name/u),
  });
  expect(text(r)).toContain('can repeat');
});
it('keeps the chamber union when a typed name matches too many records', async () => {
  serve((u) => {
    const arm = u.searchParams.get('org_classification')!;
    return page([person(arm, 'Li')], arm === 'upper' ? 1 : 1400, 50);
  });
  const r = await runToolContract(searchPeople, {
    jurisdiction: 'us',
    name: 'Li',
    org_classification: 'legislature',
  });
  expect(r.structuredContent).toMatchObject({
    totalCount: 1401,
    results: [{ id: 'upper' }, { id: 'lower' }],
    notice: expect.stringContaining('can repeat'),
  });
  expect(calls).toHaveLength(5);
});
it('treats a whitespace-only name as omitted', async () => {
  serve(() => page(roster, 151, 10));
  const r = await runToolContract(searchPeople, { jurisdiction: 'wa', name: '  ' });
  expect(calls).toHaveLength(1);
  expect(calls[0]?.searchParams.has('name')).toBe(false);
  expect(r.structuredContent).toMatchObject({ totalCount: 151 });
});
it('reports an out-of-range legislature page as invalid even for an empty union', async () => {
  serve(() => page([]));
  const r = await runToolContract(searchPeople, {
    jurisdiction: 'ne',
    org_classification: 'legislature',
    page: 2,
  });
  expect(r.structuredContent).toMatchObject({
    error: {
      data: { reason: 'invalid_page', recovery: { hint: expect.stringContaining('max_page') } },
    },
  });
  expect(text(r)).toContain('\\[1, 1\\]');
});
it.each([27, 28, 30, 51])('respects a manual inventory size of %i', async (per_page) => {
  serve(() =>
    page(
      Array.from({ length: per_page }, (_, i) => ({ id: i })),
      56,
      per_page,
    ),
  );
  const r = await getOpenStatesApiService().listJurisdictions({ per_page }, createMockContext());
  expect(r.results).toHaveLength(per_page);
  expect(r.pagination.max_page).toBe(Math.ceil(56 / per_page));
  expect(calls).toHaveLength(1);
});
it('sizes lookups by distinct IDs and lists only actual misses', async () => {
  serve(() => page(roster, 10, 11));
  const r = await runToolContract(searchPeople, {
    id: [...roster.map((p) => p.id), 'missing', 'missing'],
  });
  expect(calls[0]?.searchParams.get('per_page')).toBe('11');
  expect(r.structuredContent).toMatchObject({
    unmatchedIds: ['missing'],
    notice: expect.stringContaining('missing'),
  });
  expect(text(r)).toContain('unmatchedIds');
});
it('marks missing roles and directs failed name lookups to ID-only search', async () => {
  serve((u) => (u.searchParams.has('id') ? page([{ id: 'old', name: 'Former' }]) : page([])));
  const former = await runToolContract(searchPeople, { id: ['old'] });
  expect(former.structuredContent).toMatchObject({ results: [{ current_role: null }] });
  expect(text(former)).toContain('**Role:** none on record');
  const empty = await runToolContract(searchPeople, { jurisdiction: 'tx', name: 'Former' });
  expect(text(empty)).toContain('ID alone');
});
it('requires a jurisdiction with a district even with ID scope', () => {
  const parsed = searchPeople.input.safeParse({ id: ['x'], district: '3' });
  expect(parsed.error?.issues[0]?.message).toContain('jurisdiction');
});
it('keeps IDs on other pages out of unmatchedIds and discloses clamping', async () => {
  serve(() => page(roster, 60, 50));
  const r = await runToolContract(searchPeople, {
    id: Array.from({ length: 60 }, (_, i) => String(i)),
    per_page: 100,
  });
  expect(r.structuredContent).toMatchObject({
    notice: expect.stringContaining('50'),
    pagination: { per_page: 50 },
    appliedFilters: { per_page: 100 },
  });
  expect(r.structuredContent).not.toHaveProperty('unmatchedIds');
  expect(text(r)).toContain('50');
});
it('merges normalized matches across all three legislative arms for ID-only scopes', async () => {
  serve((u) => page([person(u.searchParams.get('org_classification')!, "d'Entremont")]));
  const r = await runToolContract(searchPeople, {
    id: ['lower', 'legislature', 'upper'],
    name: 'd’Entremont',
    org_classification: 'legislature',
    include: 'links, offices',
  });
  expect(r.structuredContent).toMatchObject({
    results: [{ id: 'upper' }, { id: 'lower' }, { id: 'legislature' }],
    notice: expect.stringContaining('punctuation'),
  });
  expect(calls[0]?.searchParams.getAll('include')).toEqual(['links', 'offices', 'other_names']);
});
it('discloses the all-wildcard exception and matches SQL special characters literally', async () => {
  serve(() => page([]));
  const r = await runToolContract(searchPeople, { jurisdiction: 'nh', name: 'Ann' });
  expect(text(r)).toContain('as typed');
  expect(calls[0]?.searchParams.get('name')).toBe('Ann');
  await runToolContract(searchPeople, { jurisdiction: 'nh', name: '%_\\' });
  expect(calls[1]?.searchParams.get('name')).toBe('\\%\\_\\\\');
});
it('propagates a failed name page without publishing a partial count', async () => {
  serve((u) =>
    u.searchParams.get('page') === '1'
      ? page(roster, 51)
      : Response.json({ detail: 'limit' }, { status: 429 }),
  );
  const r = await runToolContract(searchPeople, { jurisdiction: 'nh', name: 'Member' });
  expect(r.structuredContent).toMatchObject({ error: { data: { reason: 'rate_limited' } } });
  expect(r.structuredContent).not.toHaveProperty('totalCount');
});
it('propagates caller cancellation during optional completion', async () => {
  const caller = new AbortController();
  serve(({ pathname }) => {
    if (pathname === '/people.geo') return page(roster);
    caller.abort();
    return Response.json({ divisions });
  });
  const ctx = createMockContext({ signal: caller.signal });
  await expect(
    getOpenStatesApiService().getPeopleByGeo(1, 2, undefined, ctx),
  ).rejects.toMatchObject({ name: 'AbortError' });
});
it('keeps completed district pages on expiry of the shared deadline', async () => {
  vi.useFakeTimers();
  const ready = Promise.withResolvers<void>();
  serve(({ pathname, searchParams: q }, signal) => {
    if (pathname === '/people.geo') return page(roster);
    if (pathname === '/divisions.geo') return Response.json({ divisions });
    if (q.get('page') === '1') return page([person('extra', 'Extra')], 51);
    ready.resolve();
    return new Promise<Response>((_, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason)),
    );
  });
  const pending = getOpenStatesApiService().getPeopleByGeo(1, 2, undefined, createMockContext());
  await Promise.race([ready.promise, pending]);
  await vi.advanceTimersByTimeAsync(55000);
  const result = await pending;
  expect(result).toMatchObject({ truncated: true });
  expect(result.results).toHaveLength(11);
});
it.each([
  ['a name search', () => ({ jurisdiction: 'wa', name: 'Member' }), 'searchPeople'],
  ['a committee search', () => ({ jurisdiction: 'wa' }), 'searchCommittees'],
] as const)(
  'waits past 55 seconds for %s when the operator raises the request timeout',
  async (_name, params, method) => {
    shutdownOpenStatesApiService();
    initOpenStatesApiService(
      {} as Parameters<typeof initOpenStatesApiService>[0],
      {} as Parameters<typeof initOpenStatesApiService>[1],
      {
        apiKey: 'local-test',
        apiBaseUrl: 'https://example.test',
        dailyRequestBudget: 250,
        requestTimeoutMs: 80_000,
        totalRequestBudgetMs: 90_000,
      },
    );
    vi.useFakeTimers();
    const asked = Promise.withResolvers<void>();
    serve((_url, signal) => {
      asked.resolve();
      return new Promise<Response>((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason));
        setTimeout(() => resolve(page([])), 57_000);
      });
    });
    const answer = getOpenStatesApiService()
      [method](params(), createMockContext())
      .catch((error: unknown) => error);
    await asked.promise;
    await vi.advanceTimersByTimeAsync(57_000);
    expect(await answer).toMatchObject({ results: [], pagination: { total_items: 0 } });
  },
);
it('bounds cache waits across chained reads and preserves ordinary cache errors', async () => {
  vi.useFakeTimers();
  const ctx = createMockContext();
  const failure = new Error('cache read failed');
  vi.spyOn(ctx.state, 'get').mockRejectedValueOnce(failure);
  const search = () =>
    getOpenStatesApiService().searchPeople({ jurisdiction: 'nh', name: 'David' }, ctx);
  await expect(search()).rejects.toBe(failure);
  const started = Promise.withResolvers<void>();
  const read = Promise.withResolvers<null>();
  vi.spyOn(ctx.state, 'get').mockImplementationOnce(() => {
    started.resolve();
    return read.promise;
  });
  const result = search().catch((err: unknown) => err);
  await started.promise;
  await vi.advanceTimersByTimeAsync(55000);
  read.reject(failure);
  await expect(result).resolves.toMatchObject({ data: { reason: 'upstream_timeout' } });
});
