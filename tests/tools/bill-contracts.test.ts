/**
 * @fileoverview Bill searches and linked records across service and rendering boundaries.
 * @module tests/tools/bill-contracts
 */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getBill } from '@/mcp-server/tools/definitions/get-bill.tool.js';
import { getCommittee } from '@/mcp-server/tools/definitions/get-committee.tool.js';
import { searchBills } from '@/mcp-server/tools/definitions/search-bills.tool.js';
import { searchCommittees } from '@/mcp-server/tools/definitions/search-committees.tool.js';
import {
  initOpenStatesApiService,
  shutdownOpenStatesApiService,
} from '@/services/openstates/openstates-service.js';
import { links, readBack } from '../helpers/commonmark.js';

const pagination = { page: 1, per_page: 10, total_items: 0, max_page: 1 };
const requests: URL[] = [];
let payload: unknown;
beforeEach(() => {
  requests.length = 0;
  payload = { results: [], pagination };
  vi.stubGlobal('fetch', async (url: string) => {
    requests.push(new URL(url));
    return Response.json(payload);
  });
  initOpenStatesApiService(
    {} as Parameters<typeof initOpenStatesApiService>[0],
    {} as Parameters<typeof initOpenStatesApiService>[1],
    {
      apiKey: 'test-key',
      apiBaseUrl: 'https://api.example.org',
      dailyRequestBudget: 250,
      requestTimeoutMs: 5000,
      totalRequestBudgetMs: 10000,
    },
  );
});
afterEach(() => {
  shutdownOpenStatesApiService();
  vi.unstubAllGlobals();
});

it.each([
  'HB 149',
  'HB149',
  'SB24-205',
  'SB 24-205',
  '35-0111',
  '1415XD',
  '1361dp',
  '"CO2"',
  ' 340B',
  'HJR BB',
])('preserves q=%s and default pagination', async (q) => {
  await runToolContract(searchBills, { q });
  expect(requests[0]?.searchParams.get('q')).toBe(q);
  expect(requests[0]?.searchParams.get('per_page')).toBe('10');
});
it.each(['340B drug pricing', '988 crisis hotline', 'CO2 emissions', 'HB 149 OR SB 1'])(
  'forces text search for %s without altering the echo',
  async (q) => {
    const result = await runToolContract(searchBills, { q });
    expect(requests[0]?.searchParams.get('q')).toBe(' ' + q);
    expect(result.structuredContent).toMatchObject({ appliedFilters: { q } });
    expect(JSON.stringify(result.content)).toContain(q);
  },
);
it.each([
  ['HB\u001c149 topic', ' HB\u001c149 topic'],
  ['HB\u001f149 topic', ' HB\u001f149 topic'],
  ['HB\u0085149 topic', ' HB\u0085149 topic'],
  ['HB\ufeff149 topic', 'HB\ufeff149 topic'],
])('mirrors the API prefix detector for %j', async (q, wire) => {
  await runToolContract(searchBills, { q });
  expect(requests[0]?.searchParams.get('q')).toBe(wire);
});

it.each(['detail', 'search'])('retains linked committee party on %s', async (mode) => {
  const committee = {
    id: 'ocd-organization/test',
    name: 'Rules',
    classification: 'committee',
    parent_id: null,
    memberships: [
      {
        person_name: 'Lee',
        person: { name: 'Pat Lee', id: 'p1', party: '*Independent*' },
        role: 'chair',
      },
      { person_name: 'Smith', role: 'member' },
    ],
  };
  payload =
    mode === 'detail'
      ? committee
      : { results: [committee], pagination: { ...pagination, total_items: 1 } };
  const result =
    mode === 'detail'
      ? await runToolContract(getCommittee, {
          committee_id: committee.id,
          include: ['memberships'],
        })
      : await runToolContract(searchCommittees, { jurisdiction: 'ca', include: ['memberships'] });
  const expected = {
    memberships: [
      { person_name: 'Lee', person_id: 'p1', party: '*Independent*' },
      { person_name: 'Smith', person_id: '' },
    ],
  };
  expect(result.structuredContent).toMatchObject(
    mode === 'detail' ? expected : { results: [expected] },
  );
  expect(
    readBack(result.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n')).join('\n'),
  ).toContain('*Independent*');
  expect(requests).toHaveLength(1);
});

const bill = {
  id: 'ocd-bill/test',
  identifier: 'SB 53',
  title: 'Privacy',
  session: '20252026',
  jurisdiction: { id: 'ca', name: 'California' },
  from_organization: { name: 'Senate', classification: 'upper' },
  classification: ['bill'],
  subject: [],
  first_action_date: null,
  latest_action_date: null,
  latest_action_description: null,
  latest_passage_date: null,
};
it.each(['detail', 'search'])(
  'preserves linked metadata on %s without inventing a tally',
  async (mode) => {
    const person = { id: 'abc', name: 'Pat', party: '*Green*' };
    const sponsor = { name: 'Lee', entity_type: 'person', primary: true, classification: 'author' };
    const role = { title: 'Rep.', org_classification: 'lower', district: 0 };
    const sources = [
      { url: 'https://example.org/vote', note: '[Journal]' },
      { url: 'https://example.org/2' },
    ];
    const related_entities = [
      { name: '*Rules*', entity_type: 'organization' },
      { name: 'Jane', entity_type: 'person' },
    ];
    const row = {
      ...bill,
      sponsorships: [{ ...sponsor, person: { ...person, current_role: role } }, sponsor],
      actions: [
        {
          description: 'Referred',
          date: '',
          classification: [],
          order: 1,
          organization: bill.from_organization,
          related_entities,
        },
      ],
      votes: [
        {
          id: 'v',
          identifier: '',
          start_date: '',
          motion_text: 'Pass',
          result: 'pass',
          counts: [],
          votes: [
            { option: 'yes', voter_name: 'Lee', voter: person },
            { option: 'no', voter_name: 'Doe' },
          ],
          sources,
        },
      ],
    };
    payload =
      mode === 'detail' ? row : { results: [row], pagination: { ...pagination, total_items: 1 } };
    const include: ('votes' | 'sponsorships' | 'actions')[] = ['votes', 'sponsorships', 'actions'];
    const response =
      mode === 'detail'
        ? await runToolContract(getBill, {
            jurisdiction: 'ca',
            session: bill.session,
            bill_id: bill.identifier,
            include,
          })
        : await runToolContract(searchBills, { jurisdiction: 'ca', include });
    const text = response.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n');
    expect(text).not.toContain('**Tally:**');
    expect(response.structuredContent).toMatchObject(mode === 'detail' ? row : { results: [row] });
    const rendered = readBack(text).join('\n');
    expect(rendered.match(/\*Green\*/g)).toHaveLength(2);
    for (const field of ['Rep.', 'district: 0', '*Rules*', 'Jane', 'Doe'])
      expect(rendered).toContain(field);
    expect(links(text)).toEqual([
      { href: sources[0]?.url, label: '[Journal]' },
      { href: sources[1]?.url, label: sources[1]?.url },
    ]);
    expect(requests).toHaveLength(1);
  },
);
it('combines overflow with exact missing numbers and keeps submitted filters', async () => {
  const identifier = [
    'SB53',
    'ab 0412',
    'HJRBB',
    'SB24-205',
    ...Array<string>(15).fill('SB 53'),
    'SB 99',
    '*omitted*',
  ];
  payload = {
    results: ['SB 53', 'AB 412', 'HJR BB', 'SB 24-205'].map((id) => ({ ...bill, identifier: id })),
    pagination: { ...pagination, total_items: 4, per_page: 20 },
  };
  const result = await runToolContract(searchBills, { jurisdiction: 'ca', identifier });
  expect(requests).toHaveLength(1);
  expect(requests[0]?.searchParams.getAll('identifier')).toEqual(identifier.slice(0, 20));
  expect(requests[0]?.searchParams.get('per_page')).toBe('20');
  expect(result.structuredContent).toMatchObject({
    appliedFilters: { identifier: identifier.slice(0, 20), per_page: 20 },
    notice: expect.stringContaining('SB 99'),
  });
  expect(result.structuredContent).toMatchObject({
    notice: expect.not.stringMatching(/SB53|0412|HJRBB|24-205/),
  });
  expect(
    readBack(result.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n')).join('\n'),
  ).toContain('*omitted*');
});
it('combines matching guidance with number and session recovery', async () => {
  const result = await runToolContract(searchBills, {
    jurisdiction: 'ca',
    q: 'CO2',
    identifier: ['SB 53'],
    session: '20252026',
    subject: ['Housing'],
    sponsor: 'Wiener',
    per_page: 10,
  });
  expect(requests[0]?.searchParams.get('per_page')).toBe('10');
  for (const hint of [
    'bill number',
    'openstates_search_people',
    'exact',
    'openstates_get_jurisdiction',
    'SB 53',
  ]) {
    expect(result.structuredContent).toMatchObject({ notice: expect.stringContaining(hint) });
    expect(
      readBack(result.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n')).join('\n'),
    ).toContain(hint);
  }
});
it('omits irrelevant guidance', async () => {
  const result = await runToolContract(searchBills, {
    jurisdiction: 'ca',
    q: '"CO2"',
    identifier: [],
    subject: [],
    sponsor: 'ocd-person/test',
  });
  expect(requests[0]?.searchParams.has('identifier')).toBe(false);
  expect(result.structuredContent).toMatchObject({
    notice: expect.not.stringMatching(/bill number|openstates_search_people|exact tag/),
  });
});
it('never infers missing numbers from partial pages', async () => {
  payload = { results: [bill], pagination: { page: 2, per_page: 1, max_page: 3, total_items: 3 } };
  const result = await runToolContract(searchBills, {
    jurisdiction: 'ca',
    page: 2,
    per_page: 1,
    identifier: ['SB 53', 'AB 1'],
  });
  expect(result.structuredContent).toMatchObject({ page: 2 });
  expect(result.structuredContent).not.toHaveProperty('notice');
});
it('accepts the full identifier limit with a text query and preserves the date echo', async () => {
  const identifier = Array.from({ length: 20 }, (_, i) => 'SB ' + (i + 1));
  const args = { identifier, q: '988 crisis hotline', action_since: '2025-04-27T00:00:00Z' };
  const result = await runToolContract(searchBills, args);
  expect(requests[0]?.searchParams.getAll('identifier')).toEqual(identifier);
  expect(requests[0]?.searchParams.get('action_since')).toBe('2025-04-27');
  expect(requests[0]?.searchParams.get('q')).toBe(' 988 crisis hotline');
  expect(result.structuredContent).toMatchObject({ appliedFilters: args });
  expect(result.structuredContent).toMatchObject({
    notice: expect.not.stringContaining('Omitted'),
  });
});
it('accepts one identifier in multiple sessions without claiming missing numbers', async () => {
  payload = {
    results: [bill, { ...bill, session: '20232024' }],
    pagination: { ...pagination, total_items: 2, per_page: 20 },
  };
  const result = await runToolContract(searchBills, { jurisdiction: 'ca', identifier: ['SB53'] });
  expect(result.structuredContent).toMatchObject({ totalCount: 2 });
  expect(result.structuredContent).not.toHaveProperty('notice');
});
it('keeps out-of-range recovery separate from watchlist misses', async () => {
  vi.stubGlobal('fetch', async () =>
    Response.json({ detail: 'invalid page, must be in [1, 2]' }, { status: 404 }),
  );
  const result = await runToolContract(searchBills, {
    jurisdiction: 'ca',
    identifier: ['SB53'],
    page: 3,
  });
  expect(result.structuredContent).toMatchObject({ error: { data: { reason: 'invalid_page' } } });
  expect(JSON.stringify(result.content)).toContain('max_page');
});
it('rejects blank identifiers and unscoped filters before fetching', async () => {
  for (const args of [{ jurisdiction: 'ca', identifier: ['  '] }, { identifier: ['SB 53'] }]) {
    expect((await runToolContract(searchBills, args)).isError).toBe(true);
  }
  expect(requests).toHaveLength(0);
});

it.each([
  ['one value', 'memberships', ['memberships']],
  ['one padded value', ' memberships ', ['memberships']],
  ['several values', 'memberships, links', ['memberships', 'links']],
  ['an array', ['memberships'], ['memberships']],
] as const)('accepts include written as %s at the served schema', (_name, include, expected) => {
  for (const [tool, scope] of [
    [searchCommittees, { jurisdiction: 'wa' }],
    [getCommittee, { committee_id: 'ocd-organization/c' }],
  ] as const) {
    const parsed = tool.input.safeParse({ ...scope, include });
    expect(parsed.error?.issues).toBeUndefined();
    expect(parsed.data?.include).toEqual(expected);
  }
  expect(searchCommittees.input.safeParse({ jurisdiction: 'wa', include: 'nope' }).success).toBe(
    false,
  );
});
