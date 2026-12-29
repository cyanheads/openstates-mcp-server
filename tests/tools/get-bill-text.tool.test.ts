/**
 * @fileoverview Bill lookup and document selection through dispatch, with only HTTP stubbed.
 * @module tests/tools/get-bill-text.tool.test
 */

import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getBill } from '@/mcp-server/tools/definitions/get-bill.tool.js';
import { getBillText } from '@/mcp-server/tools/definitions/get-bill-text.tool.js';
import {
  initOpenStatesApiService,
  shutdownOpenStatesApiService,
} from '@/services/openstates/openstates-service.js';

const request = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const path = { jurisdiction: 'TX', session: '89R', bill_id: 'HB 149' };
const id = 'ocd-bill/00000000-0000-4000-8000-000000000000';
const link = { url: 'https://8.8.8.8/act.htm', media_type: 'text/html' };
const version = { id: 'v1', note: 'Enrolled', date: '', links: [link] };

beforeEach(() => {
  request.mockReset();
  vi.stubGlobal('fetch', request);
  initOpenStatesApiService(
    {} as Parameters<typeof initOpenStatesApiService>[0],
    {} as Parameters<typeof initOpenStatesApiService>[1],
    {
      apiKey: 'server-key',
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

it('retains both document collections on an OCD lookup over conflicting path fields', async () => {
  const data = { id, versions: [version], documents: [] };
  request.mockResolvedValueOnce(Response.json(data));
  const input = getBill.input.parse({
    ...path,
    openstates_id: id.toUpperCase(),
    include: ['versions', 'documents'],
  });
  const result = await getBill.handler(input, createMockContext({ errors: getBill.errors }));
  expect(result).toMatchObject(data);
  const url = new URL(request.mock.calls[0]![0]);
  expect(url.pathname).toContain(id);
  expect(url.searchParams.getAll('include')).toEqual(['versions', 'documents']);
});

function bill(data: object) {
  request.mockResolvedValueOnce(Response.json({ id, ...data }));
}

const html = (body: string) => new Response(body, { headers: { 'content-type': 'text/html' } });
const plain = (body: string) =>
  new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8' } });

it('offers repeated labels by ID, preserving dates, document links and sparse entries', async () => {
  const second = { ...version, id: 'v2', date: '2024-01-03' };
  const doc = { id: 'd1', links: [{ url: 'https://1.1.1.1/note.pdf' }] };
  bill({ versions: [version, second], documents: [doc] });
  const result = await runToolContract(getBillText, { ...path, openstates_id: id });
  expect(result.structuredContent).toMatchObject({
    choices: [
      { ...version, kind: 'version' },
      { ...second, kind: 'version' },
      { ...doc, kind: 'document' },
    ],
    notice: expect.stringContaining('document_id'),
  });
  const text = JSON.stringify(result.content);
  for (const part of [
    'version',
    'document',
    'v1',
    'v2',
    'Enrolled',
    'd1',
    '2024-01-03',
    link.url,
    'https://1.1.1.1/note.pdf',
  ])
    expect(text).toContain(part);
  expect(request).toHaveBeenCalledTimes(1);
  const url = new URL(request.mock.calls[0]![0]);
  expect(url.pathname).toContain(id);
  expect(url.searchParams.getAll('include')).toEqual(['versions', 'documents']);
});

it('distinguishes missing coverage from two empty lists, without choosing a supporting document', async () => {
  for (const [data, notice] of [
    [{}, 'omitted versions and documents'],
    [{ versions: [], documents: [] }, 'No choices'],
    [{ versions: [], documents: [version] }, 'Choose an ID'],
  ] as const) {
    bill(data);
    const result = await runToolContract(getBillText, path);
    expect(result.structuredContent).toMatchObject({ notice: expect.stringContaining(notice) });
    expect(JSON.stringify(result.content)).toContain(notice);
  }
  expect(request).toHaveBeenCalledTimes(3);
});

it('rejects unknown IDs before fetching and retains diagnostic recovery on a path 404', async () => {
  bill({ versions: [version] });
  const unknown = await runToolContract(getBillText, { ...path, document_id: 'not-here' });
  expect(unknown.structuredContent).toMatchObject({
    error: { data: { reason: 'unknown_document' } },
  });
  expect(JSON.stringify(unknown.content)).toContain('copy an ID');
  expect(request).toHaveBeenCalledTimes(1);
  request.mockResolvedValueOnce(Response.json({ detail: 'No such Bill.' }, { status: 404 }));
  request.mockResolvedValueOnce(
    Response.json({
      legislative_sessions: [{ identifier: '2025-2026', start_date: '2025-01-13' }],
    }),
  );
  const missing = await runToolContract(getBillText, {
    ...path,
    openstates_id: 'WA%2F2025%2FHB1000',
  });
  expect(missing.structuredContent).toMatchObject({
    error: { data: { reason: 'not_found' }, message: expect.stringContaining('2025-2026') },
  });
  expect(JSON.stringify(missing.content)).toContain('2025-2026');
  expect(request).toHaveBeenCalledTimes(3);
});

it.each([
  { offset: -1 },
  { limit: 0 },
  { limit: 50001 },
  { offset: 0.25 },
  { document_id: '  ' },
  { url: link.url },
])('rejects invalid input %o', async (invalid) => {
  expect(getBillText.input.safeParse({ ...path, ...invalid }).success).toBe(false);
  expect(request).not.toHaveBeenCalled();
});

it('selects readable HTML over PDF, preserving markers and literal Markdown inside nested tables', async () => {
  const pdf = { url: 'https://8.8.4.4/act.pdf', media_type: 'application/pdf' };
  bill({ versions: [{ ...version, links: [pdf, link] }] });
  request.mockResolvedValueOnce(
    html(
      '<html><head><title>Site</title></head><body><script>ignore()</script><table><tr><td><p>Ü<s>old</s><strike>too</strike><del><b>gone</b></del></p><u>new</u><ins>🪶</ins><br>\x60\x60\x60</td></tr></table></body></html>',
    ),
  );
  const result = await runToolContract(getBillText, path);
  const text = 'Ü~~old~~~~too~~~~gone~~\n<u>new</u><ins>🪶</ins>\n\x60\x60\x60';
  expect(result.structuredContent).toMatchObject({
    document_id: 'v1',
    sourceUrl: link.url,
    format: 'html',
    text,
  });
  expect(result.content[0]).toMatchObject({
    text: expect.stringContaining('\x60\x60\x60\x60\n' + text + '\n\x60\x60\x60\x60'),
  });
  expect(request.mock.calls[1]![0]).toBe(link.url);
});

it('reassembles Unicode pages and handles exact end and past-end offsets', async () => {
  const original = 'a🪶🍏\nz!';
  const parts = [];
  for (const offset of [0, 2, 4, 6, 9]) {
    bill({ versions: [version], documents: [{ id: 'd1', links: [link] }] });
    request.mockResolvedValueOnce(plain(original));
    const result = await runToolContract(getBillText, {
      ...path,
      document_id: 'd1',
      offset,
      limit: 2,
    });
    expect(result.structuredContent).toMatchObject({
      document_id: 'd1',
      offset,
      totalCharacters: 6,
    });
    const { text: page, nextOffset } = getBillText.output!.parse(result.structuredContent);
    expect(page).toBe(
      Array.from(original)
        .slice(offset, offset + 2)
        .join(''),
    );
    expect(nextOffset).toBe(offset < 4 ? offset + 2 : undefined);
    expect(result.content[0]).toMatchObject({ text: expect.stringContaining('\n' + page + '\n') });
    parts.push(page);
  }
  expect(parts.join('')).toBe(original);
});

it('tries the next listed format after failures, omitting credentials on every hop', async () => {
  const links = [link, { ...link, url: 'https://8.8.4.4/act' }, { url: 'https://1.1.1.1/act' }];
  bill({ versions: [{ ...version, links }] });
  request.mockResolvedValueOnce(new Response(null, { status: 403 }));
  request.mockResolvedValueOnce(html('<head><style>empty</style></head>'));
  request.mockResolvedValueOnce(Response.redirect('https://1.0.0.1/act', 301));
  request.mockResolvedValueOnce(
    new Response(null, { status: 302, headers: { location: '/text' } }),
  );
  request.mockResolvedValueOnce(plain('Published.'));
  const result = await runToolContract(getBillText, path);
  expect(result.structuredContent).toMatchObject({
    sourceUrl: 'https://1.1.1.1/act',
    text: 'Published.',
  });
  expect(request).toHaveBeenCalledTimes(6);
  for (const [url, init] of request.mock.calls.slice(1)) {
    expect(init).toMatchObject({ credentials: 'omit', redirect: 'manual' });
    expect(JSON.stringify([url, init])).not.toContain('server-key');
    expect(new Headers(init.headers).has('X-API-Key')).toBe(false);
  }
});

it.each([
  ['document_unavailable', () => new Response('Private', { status: 403 })],
  ['document_empty', () => html('<body> </body>')],
  [
    'document_unsupported',
    () => new Response('legacy', { headers: { 'content-type': 'application/msword' } }),
  ],
  [
    'document_too_large',
    () => new Response('oversize', { headers: { 'content-length': '16777217' } }),
  ],
] as const)(
  'reports %s with safe source and recovery on both surfaces',
  async (reason, response) => {
    bill({ versions: [version] });
    request.mockResolvedValueOnce(response());
    const result = await runToolContract(getBillText, path);
    expect(result.structuredContent).toMatchObject({
      error: { data: { reason, sourceUrl: link.url, recovery: { hint: expect.any(String) } } },
    });
    const text = JSON.stringify(result.content);
    expect(text).toContain(link.url);
    expect(text).toContain('original');
  },
);

/** One-page PDF with a selectable text layer and a standard Type 1 font. */
function pdf(text: string) {
  const stream = `BT /F1 12 Tf 20 20 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets = objects.map((obj, index) => {
    const start = body.length;
    body += `${index + 1} 0 obj\n${obj}\nendobj\n`;
    return `${String(start).padStart(10, '0')} 00000 n \n`;
  });
  return new Response(
    `${body}xref\n0 6\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${body.length}\n%%EOF\n`,
    { headers: { 'content-type': 'application/pdf' } },
  );
}

it.each([0, 4])(
  'keeps the original and deletion warning on PDF page at offset %i',
  async (offset) => {
    bill({ versions: [version] });
    request.mockResolvedValueOnce(pdf('Old law.'));
    const result = await runToolContract(getBillText, { ...path, offset, limit: 4 });
    expect(result.structuredContent).toMatchObject({
      text: offset === 0 ? 'Old ' : 'law.',
      totalCharacters: 8,
      format: 'pdf',
      sourceUrl: link.url,
      notice: expect.stringContaining('deleted and current language'),
    });
    const content = JSON.stringify(result.content);
    expect(content).toContain(link.url);
    expect(content).toContain('deleted and current language');
  },
);

it('warns that offsets can move when a listed link fails and another is read', async () => {
  const other = { url: 'https://1.1.1.1/act.txt', media_type: 'text/plain' };
  const read = async (offset: number, first: Response) => {
    bill({ versions: [{ ...version, links: [link, other] }] });
    request.mockResolvedValueOnce(first);
    if (!first.ok) request.mockResolvedValueOnce(plain('abcdef'));
    return await runToolContract(getBillText, { ...path, offset, limit: 3 });
  };
  const down = () => new Response(null, { status: 503 });
  for (const offset of [0, 3]) {
    const page = await read(offset, down());
    expect(page.structuredContent).toMatchObject({
      sourceUrl: other.url,
      notice: expect.stringMatching(/sourceUrl changes.*offset 0/u),
    });
    expect(JSON.stringify(page.content)).toContain('sourceUrl changes');
    expect(page.structuredContent).not.toHaveProperty('fallback');
  }
  expect((await read(0, html('<p>abcdef</p>'))).structuredContent).not.toHaveProperty('notice');
});

it('says nothing about offsets when a fallback link returns the whole document', async () => {
  bill({ versions: [{ ...version, links: [link, { url: 'https://1.1.1.1/act.txt' }] }] });
  request.mockResolvedValueOnce(new Response(null, { status: 403 }));
  request.mockResolvedValueOnce(plain('abcdef'));
  const page = await runToolContract(getBillText, path);
  expect(page.structuredContent).toMatchObject({ text: 'abcdef' });
  expect(page.structuredContent).not.toHaveProperty('notice');
});

it('identifies a PDF with no text layer', async () => {
  bill({ versions: [version] });
  request.mockResolvedValueOnce(pdf(''));
  const result = await runToolContract(getBillText, path);
  expect(result.structuredContent).toMatchObject({
    error: { data: { reason: 'document_empty', sourceUrl: link.url } },
  });
  expect(JSON.stringify(result.content)).toContain('text layer');
});

/** South Dakota and West Virginia list pages that answer 200 with a browser warning or site navigation. */
const shell = () =>
  html('<body><p>Your browser is not supported</p><a href="/">House Bill 205 History</a></body>');
const pdfLink = { url: 'https://8.8.4.4/act.pdf', media_type: 'application/pdf' };
const title = 'Authorize the Department of Corrections to purchase real estate';

it('does not count a common word in site navigation as a match', async () => {
  bill({ title: 'State militia; relating to appropriations', versions: [version] });
  request.mockResolvedValueOnce(html('<body><p>STATE LAW</p><p>Bill status</p></body>'));
  const result = await runToolContract(getBillText, path);
  expect(result.structuredContent).toMatchObject({
    notice: expect.stringContaining('may not be the bill text'),
  });
});

it('reads the PDF when a version page has none of the words in the bill title', async () => {
  bill({ title, versions: [{ ...version, links: [pdfLink, link] }] });
  request.mockResolvedValueOnce(shell());
  request.mockResolvedValueOnce(pdf('An Act to purchase land.'));
  const result = await runToolContract(getBillText, path);
  expect(result.structuredContent).toMatchObject({
    format: 'pdf',
    sourceUrl: pdfLink.url,
    text: 'An Act to purchase land.',
  });
  expect(request).toHaveBeenCalledTimes(3);
});

it.each([
  ['no other link', [link], undefined],
  ['a refused PDF', [link, pdfLink], () => new Response(null, { status: 403 })],
] as const)(
  'returns an unrelated version page with a warning when there is %s',
  async (_name, links, next) => {
    bill({ title, versions: [{ ...version, links }] });
    request.mockResolvedValueOnce(shell());
    if (next) request.mockResolvedValueOnce(next());
    const result = await runToolContract(getBillText, path);
    expect(result.structuredContent).toMatchObject({
      format: 'html',
      sourceUrl: link.url,
      text: 'Your browser is not supported\nHouse Bill 205 History',
      notice: expect.stringContaining('may not be the bill text'),
    });
    if (next) {
      bill({ title, versions: [{ ...version, links }] });
      request.mockResolvedValueOnce(shell());
      request.mockResolvedValueOnce(next());
      const partial = await runToolContract(getBillText, { ...path, limit: 10 });
      expect(partial.structuredContent).toMatchObject({
        notice: expect.stringMatching(/may not be.*sourceUrl changes/u),
      });
    }
    expect(JSON.stringify(result.content)).toContain('may not be the bill text');
  },
);

it.each([
  ['a version page sharing one title word', 'versions', title, 'The DEPARTMENT may act.'],
  ['a supporting document', 'documents', title, 'Page 2, line 4, strike "shall".'],
  ['a title with no distinctive words', 'versions', 'An act.', 'Section 1.'],
  ['a title of common words alone', 'versions', 'Relating to state bills.', 'Section 1.'],
] as const)('does not question %s', async (_name, kind, billTitle, body) => {
  bill({ title: billTitle, [kind]: [{ ...version, links: [link, pdfLink] }] });
  request.mockResolvedValueOnce(html(`<body><p>${body}</p></body>`));
  const result = await runToolContract(getBillText, { ...path, document_id: 'v1' });
  expect(result.structuredContent).toMatchObject({ format: 'html', text: body });
  expect(result.structuredContent).not.toHaveProperty('notice');
  expect(request).toHaveBeenCalledTimes(2);
});
