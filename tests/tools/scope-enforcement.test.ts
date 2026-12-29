/**
 * @fileoverview Cross-tool checks on the `jurisdiction`-or-`q` / `jurisdiction`-or-`id` scope rule:
 * that `openstates_search_bills` and `openstates_search_people` reject the same violation in the
 * same shape, and that no input the rule is meant to catch reaches the Open States API. The second
 * suite runs the real service against an instrumented `fetch` rather than a mocked accessor, so a
 * leak anywhere between the schema and the HTTP call would show up as a recorded request.
 * @module tests/tools/scope-enforcement.test
 */

import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getJurisdiction } from '@/mcp-server/tools/definitions/get-jurisdiction.tool.js';
import { searchBills } from '@/mcp-server/tools/definitions/search-bills.tool.js';
import { searchPeople } from '@/mcp-server/tools/definitions/search-people.tool.js';
import {
  initOpenStatesApiService,
  shutdownOpenStatesApiService,
} from '@/services/openstates/openstates-service.js';

/**
 * Both tools enforce the same class of rule and, since #45 converged them on a cross-field
 * refinement, answer a violation with the same kind of failure: a Zod issue on the input object,
 * surfaced as an input-validation error carrying no `structuredContent`. The two message strings
 * differ only where the field names do.
 */
describe('either/or scope rejection has the same shape on both tools', () => {
  it('rejects an omitted scope at the object root on both', () => {
    for (const [name, issues] of [
      ['openstates_search_bills', searchBills.input.safeParse({}).error?.issues],
      ['openstates_search_people', searchPeople.input.safeParse({}).error?.issues],
    ] as const) {
      expect(issues, name).toHaveLength(1);
      expect(issues?.[0]?.code, name).toBe('custom');
      expect(issues?.[0]?.path, name).toEqual([]);
      expect(issues?.[0]?.message, name).toMatch(/^Either jurisdiction or (q|id) is required\./);
    }
  });

  /**
   * The residual divergence #47 recorded: `search_people` rejected `""` at the schema layer while
   * `search_bills` let it through to a handler guard that answered a typed `missing_scope` error.
   * With the guard gone, `""` satisfies `!== undefined`, so `.min(1)` on both tools' `jurisdiction`
   * is what stops it — and both now produce the identical issue.
   */
  it('rejects an empty-string jurisdiction identically on both (issue #47)', () => {
    const bills = searchBills.input.safeParse({ jurisdiction: '' }).error?.issues;
    const people = searchPeople.input.safeParse({ jurisdiction: '' }).error?.issues;

    expect(bills).toHaveLength(1);
    expect(people).toHaveLength(1);
    expect(bills?.[0]?.code).toBe('too_small');
    expect(bills?.[0]?.path).toEqual(['jurisdiction']);
    expect(people?.[0]?.code).toBe(bills?.[0]?.code);
    expect(people?.[0]?.path).toEqual(bills?.[0]?.path);
    expect(people?.[0]?.message).toBe(bills?.[0]?.message);
  });

  it('declares missing_scope on neither tool', () => {
    expect(searchBills.errors?.map((e) => e.reason)).not.toContain('missing_scope');
    expect(searchPeople.errors?.map((e) => e.reason)).not.toContain('missing_scope');
  });
});

/**
 * Every input shape in which a tool's two scope fields are both effectively absent. Each has to be
 * refused before an unscoped request goes out — that request sits on the upstream gateway for its
 * full window and answers 504.
 *
 * Each suite carries its own closures rather than a shared tool reference so both handlers' input
 * types stay checked. `run` returns whether the input survived the schema: a `true` marks a shape
 * that reached the handler, which the assertions below then hold to the same zero-request bar.
 *
 * Wrong-type shapes send a boolean: the framework repairs an integer sent for a string and a lone
 * string sent for an array before the schema sees them, so either would arrive as a scoped call.
 */
const SCOPE_SUITES = [
  {
    tool: 'openstates_search_bills',
    unscoped: [
      {},
      { jurisdiction: '' },
      { q: '' },
      { jurisdiction: '', q: '' },
      { jurisdiction: null },
      { q: null },
      { jurisdiction: false },
      { q: [] },
      { q: {} },
      { session: '2025' },
      { sort: 'updated_desc' },
      { per_page: 5 },
      { page: 2 },
      { chamber: 'upper' },
      { subject: [] },
      { classification: 'bill' },
      { sponsor: 'Smith' },
      { include: ['actions'] },
    ],
    runScoped: async () => {
      // The real service reads `ctx.state` for its response cache, which needs a tenant.
      const ctx = createMockContext({ tenantId: 'default', errors: searchBills.errors });
      await searchBills.handler(searchBills.input.parse({ jurisdiction: 'wa' }), ctx);
    },
    run: async (input: unknown) => {
      const parsed = searchBills.input.safeParse(input);
      if (!parsed.success) return false;
      const ctx = createMockContext({ tenantId: 'default', errors: searchBills.errors });
      await Promise.resolve(searchBills.handler(parsed.data, ctx)).catch(() => undefined);
      return true;
    },
  },
  {
    tool: 'openstates_search_people',
    unscoped: [
      {},
      { jurisdiction: '' },
      { id: [] },
      { id: [''] },
      { jurisdiction: '', id: [] },
      { jurisdiction: null },
      { id: null },
      { id: {} },
      { id: true },
      { name: 'Ferguson' },
      { org_classification: 'upper' },
      { district: '37' },
      { per_page: 5 },
      { page: 2 },
      { include: ['offices'] },
    ],
    runScoped: async () => {
      const ctx = createMockContext({ tenantId: 'default', errors: searchPeople.errors });
      await searchPeople.handler(searchPeople.input.parse({ jurisdiction: 'wa' }), ctx);
    },
    run: async (input: unknown) => {
      const parsed = searchPeople.input.safeParse(input);
      if (!parsed.success) return false;
      const ctx = createMockContext({ tenantId: 'default', errors: searchPeople.errors });
      await Promise.resolve(searchPeople.handler(parsed.data, ctx)).catch(() => undefined);
      return true;
    },
  },
] as const;

const washington = 'ocd-jurisdiction/country:us/state:wa/government';
const fetchSpy = vi.fn(async (url: string) => {
  if (new URL(url).pathname.startsWith('/jurisdictions/')) {
    return Response.json({
      id: washington,
      name: 'Washington',
      classification: 'state',
      url: 'https://leg.wa.gov',
      latest_bill_update: '2025-01-14',
      latest_people_update: '2025-01-13',
      legislative_sessions: [],
    });
  }
  return Response.json({
    results: [],
    pagination: { page: 1, per_page: 10, max_page: 1, total_items: 0 },
  });
});

beforeEach(() => {
  fetchSpy.mockClear();
  vi.stubGlobal('fetch', fetchSpy);

  // The real service, not a mocked accessor — the instrumentation sits at the HTTP boundary, so
  // anything that slips past the schema and the handler is recorded as a request.
  initOpenStatesApiService(
    {} as Parameters<typeof initOpenStatesApiService>[0],
    {} as Parameters<typeof initOpenStatesApiService>[1],
    {
      apiKey: 'test-key',
      apiBaseUrl: 'https://v3.openstates.org',
      dailyRequestBudget: 250,
      requestTimeoutMs: 45_000,
      totalRequestBudgetMs: 90_000,
    },
  );
});

afterEach(() => {
  shutdownOpenStatesApiService();
  vi.unstubAllGlobals();
});

describe('scope through tool dispatch', () => {
  // Dispatch accepts raw arguments. The definition's inferred input type only names canonical keys.
  const dispatch = (tool: Parameters<typeof runToolContract>[0], args: Record<string, unknown>) =>
    runToolContract(tool, args);

  it.each(['WA', 'Washington', washington, ' washington '])(
    'keeps the jurisdiction and include for %s',
    async (id) => {
      const include = ['legislative_sessions'];
      const canonical = await dispatch(getJurisdiction, { jurisdiction_id: id, include });
      expect(canonical.structuredContent).toMatchObject({
        id: washington,
        legislative_sessions: [],
      });
      expect(canonical.content).toMatchObject([{ text: expect.stringContaining('Washington') }]);
      expect(fetchSpy.mock.calls[0]?.[0]).toBe(
        `https://v3.openstates.org/jurisdictions/${encodeURIComponent(id.trim().toLowerCase() === 'washington' ? 'wa' : id)}?include=legislative_sessions`,
      );
      expect(await dispatch(getJurisdiction, { jurisdiction: id, include })).toEqual(canonical);
      expect(fetchSpy.mock.calls[1]?.[0]).toBe(fetchSpy.mock.calls[0]?.[0]);
    },
  );

  it.each([
    ['actions, sponsorships'],
    [' actions , ,sponsorships,'],
    ['["actions","sponsorships"]'],
    [['actions', 'sponsorships']],
  ] as const)('keeps both includes through query repair for %j', async (include) => {
    const result = await dispatch(searchBills, {
      query: 'housing',
      jurisdiction: ' teXAS ',
      include,
      sort: '',
      chamber: '',
      action_since: '',
    });
    expect(result.structuredContent).toMatchObject({
      results: [],
      appliedFilters: { q: 'housing', jurisdiction: ' teXAS ' },
    });
    const url = new URL(fetchSpy.mock.calls[0]![0]);
    expect(url.searchParams.getAll('include')).toEqual(['actions', 'sponsorships']);
    expect(url.searchParams.get('jurisdiction')).toBe('tx');
  });

  it.each(['actions', ' actions ', 'actions,', '["actions"]'])(
    'accepts one include option sent as the string %j',
    async (include) => {
      const result = await dispatch(searchBills, { jurisdiction: 'wa', include });
      expect(result.isError).toBeFalsy();
      expect(new URL(fetchSpy.mock.calls[0]![0]).searchParams.getAll('include')).toEqual([
        'actions',
      ]);
    },
  );

  it('accepts one person ID sent as a string and still refuses a joined list', async () => {
    const id = 'ocd-person/9eddb3cd-868e-42ba-831a-b415fd7ed445';
    const result = await dispatch(searchPeople, { id });
    expect(result.structuredContent).toMatchObject({ appliedFilters: { id: [id] } });
    expect(new URL(fetchSpy.mock.calls[0]![0]).searchParams.getAll('id')).toEqual([id]);
    expect(await dispatch(searchPeople, { id: `${id},${id}` })).toMatchObject({ isError: true });
    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  it('rejects invalid parts and never treats a malformed list as no filter', async () => {
    for (const include of ['actions,unknown', ['actions,sponsorships'], '["actions",']) {
      expect(await dispatch(searchBills, { jurisdiction: 'wa', include })).toMatchObject({
        isError: true,
      });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('omits an empty id list only when jurisdiction supplies scope', async () => {
    expect(
      await dispatch(searchPeople, { jurisdiction: 'wa', id: [], org_classification: '' }),
    ).toMatchObject({ structuredContent: { results: [] } });
    expect(fetchSpy.mock.calls[0]?.[0]).not.toContain('id=');
    expect(JSON.stringify(await dispatch(searchPeople, { id: [], jurisdiction: '' }))).toContain(
      'Either jurisdiction or id',
    );
    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  it('refuses whitespace-only scope before making a request', async () => {
    for (const tool of [searchPeople, searchBills]) {
      expect(await dispatch(tool, { jurisdiction: '   ' })).toMatchObject({ isError: true });
    }
    expect(await dispatch(searchPeople, { id: ['  '] })).toMatchObject({ isError: true });
    expect(await dispatch(searchBills, { query: '\t' })).toMatchObject({ isError: true });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('distinguishes missing coverage from an empty filtered search', async () => {
    const only = await dispatch(searchBills, { jurisdiction: 'as' });
    expect(JSON.stringify(only.structuredContent)).toContain(
      'returned no bills for this jurisdiction',
    );
    expect(JSON.stringify(only.content)).not.toContain('removing filters');
    const filtered = await dispatch(searchBills, { jurisdiction: 'as', q: 'health' });
    expect(JSON.stringify(filtered.content)).toContain('removing filters');
  });

  it('accepts a full-text search as the only scope', async () => {
    const canonical = await runToolContract(searchBills, { q: 'housing' });
    expect(canonical.structuredContent).toMatchObject({
      results: [],
      appliedFilters: { q: 'housing' },
    });
    expect(JSON.stringify(canonical.content)).toContain('housing');
    expect(fetchSpy.mock.calls[0]?.[0]).toContain('q=housing');
    expect(await dispatch(searchBills, { query: 'housing' })).toEqual(canonical);
    expect(fetchSpy.mock.calls[1]?.[0]).toBe(fetchSpy.mock.calls[0]?.[0]);
  });

  describe.each([
    { tool: getJurisdiction, alias: 'jurisdiction', target: 'jurisdiction_id' },
    { tool: searchBills, alias: 'query', target: 'q' },
  ])('$alias as $target', ({ tool, alias, target }) => {
    it('advertises only the canonical field', () => {
      expect(tool.input.shape).toHaveProperty(target);
      expect(tool.input.shape).not.toHaveProperty(alias);
    });

    it('validates an empty string against the canonical field', async () => {
      const result = await dispatch(tool, { [alias]: '' });
      expect(result).toMatchObject({
        isError: true,
        structuredContent: {
          error: {
            message: expect.stringContaining(
              target === 'q'
                ? 'Either jurisdiction or q is required'
                : 'jurisdiction_id: Too small',
            ),
            data: { reason: 'invalid_arguments' },
          },
        },
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it.each(['WA', 'TX'])('rejects the alias alongside a canonical value of %s', async (value) => {
      const result = await dispatch(tool, { [alias]: 'WA', [target]: value });
      const hint = `${alias} is an alias of ${target}`;
      expect(result).toMatchObject({
        isError: true,
        structuredContent: {
          error: {
            data: {
              reason: 'invalid_arguments',
              recovery: { hint: expect.stringContaining(hint) },
            },
          },
        },
      });
      expect(JSON.stringify(result.content)).toContain(hint);
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });
});

describe.each(SCOPE_SUITES)('no effectively-unscoped $tool call reaches the API', (suite) => {
  /**
   * Positive control. Without it, a zero-request result would also be what a stub that never
   * intercepts anything produces.
   */
  it('records a request for a scoped call', async () => {
    await suite.runScoped();
    expect(fetchSpy.mock.calls.length).toBeGreaterThan(0);
  });

  it.each(suite.unscoped.map((input) => [JSON.stringify(input), input] as const))(
    'issues no request for %s',
    async (_label, input) => {
      // A shape that survives the schema is the leak this suite exists to catch, and there is no
      // handler guard left to stop it. `run` gives the handler a tenant so the service reaches its
      // HTTP call rather than failing earlier on `ctx.state` — an early throw would satisfy the
      // assertion below without proving anything. How the call ends does not matter; whether a
      // request went out does.
      await suite.run(input);
      expect(fetchSpy).not.toHaveBeenCalled();
    },
  );
});
