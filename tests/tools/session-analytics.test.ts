/** @fileoverview Session imports and guarded SQL through the production canvas. */
import { crc32 } from 'node:zlib';
import '@duckdb/node-api';
import { createCanvasService } from '@cyanheads/mcp-ts-core/canvas';
import { parseConfig } from '@cyanheads/mcp-ts-core/config';
import { configurationError } from '@cyanheads/mcp-ts-core/errors';
import {
  createInMemoryStorage,
  createMockContext,
  runToolContract,
} from '@cyanheads/mcp-ts-core/testing';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dataframeDescribe } from '@/mcp-server/tools/definitions/dataframe-describe.tool.js';
import { dataframeDrop } from '@/mcp-server/tools/definitions/dataframe-drop.tool.js';
import { dataframeQuery } from '@/mcp-server/tools/definitions/dataframe-query.tool.js';
import { loadSession } from '@/mcp-server/tools/definitions/load-session.tool.js';
import { getCanvas, setCanvas } from '@/services/canvas-accessor.js';
import {
  initOpenStatesApiService,
  shutdownOpenStatesApiService,
} from '@/services/openstates/openstates-service.js';
import { loadSharedSession, shutdownSessionLoads } from '@/services/session-loads.js';

/** Store tiny CSV fixtures as uncompressed ZIP members without a system zip dependency. */
function archive(...files: [string, string][]) {
  const entries: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [table, text] of files) {
    const name = Buffer.from(`CO/2025A/CO_2025A_${table}.csv`);
    const data = Buffer.from(text);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt32LE(crc32(data), 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(name.length, 26);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50);
    header.copy(record, 6, 4);
    record.writeUInt32LE(offset, 42);
    entries.push(header, name, data);
    directory.push(record, name);
    offset += header.length + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(Buffer.concat(directory).length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...entries, ...directory, end]);
}

const args = { jurisdiction: 'CO', session: '2025A' };
const url = 'https://data.openstates.org/csv/latest/CO_2025A_csv_A42.zip';
const roster = 'https://data.openstates.org/people/current/co.csv';
const updated_at = '2025-08-26T23:02:53+00:00';
const bills: [string, string] = [
  'bills',
  'id,title\r\n001,"A, ""quoted""\r\nbill"\r\n002,B\r\n003,C\r\n',
];
const fixture = archive(
  bills,
  ['bill_actions', 'id,order\n1,001'],
  ['bill_sponsorships', 'person_id,primary,bill_id\np1,True,001\np2,True,002'],
  ['bill_sources', 'id,note\n1,\n2,""\n3,Journal'],
);
const config = parseConfig({
  CANVAS_PROVIDER_TYPE: 'duckdb',
  CANVAS_DEFAULT_MEMORY_LIMIT_MB: '64',
  CANVAS_DEFAULT_ROW_LIMIT: '2',
  CANVAS_MAX_CANVASES_PER_TENANT: '2',
});
const ctx = createMockContext({ tenantId: 'default' });
const apiBaseUrl = 'https://api.example.test';
const requests: Array<{ request: Request; options: RequestInit | undefined }> = [];
let csvUrl: string;
let zip: () => Response | Promise<Response>;
let people: () => Response;

function setup() {
  requests.length = 0;
  csvUrl = url;
  zip = () => new Response(fixture);
  people = () =>
    new Response(
      'id,name,current_party,current_district,current_chamber,email\np1,Smith,Democratic,02,upper,omitted',
    );
  setCanvas(createCanvasService(config));
  initOpenStatesApiService(config, createInMemoryStorage(), {
    apiKey: 'test-key',
    apiBaseUrl,
    dailyRequestBudget: 250,
    requestTimeoutMs: 45000,
    totalRequestBudgetMs: 90000,
  });
  vi.stubGlobal('fetch', async (input: Request | string | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.url.startsWith(apiBaseUrl))
      return Response.json({
        id: 'ocd-jurisdiction/country:us/state:co/government',
        legislative_sessions: [
          { identifier: '2024A', downloads: [] },
          { identifier: '2025A', downloads: [{ data_type: 'csv', updated_at, url: csvUrl }] },
        ],
      });
    requests.push({ request, options: init });
    return request.url === roster ? people() : zip();
  });
}
async function teardown() {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  shutdownSessionLoads();
  shutdownOpenStatesApiService();
  await getCanvas().shutdown(ctx);
  setCanvas(undefined);
}

type Result = Awaited<ReturnType<typeof runToolContract>>;
function success(result: Result) {
  expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
  expect(result.content).toEqual([
    { type: 'text', text: JSON.stringify(result.structuredContent) },
  ]);
  return result.structuredContent;
}
function failure(result: Result, reason: string) {
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({ error: { data: { reason } } });
  expect(JSON.stringify(result.content)).toContain(reason);
}
async function load() {
  const result = await runToolContract(loadSession, args);
  const loaded = loadSession.output.required().parse(success(result));
  expect(loaded.status).toBe('ready');
  return loaded;
}

describe('SQL on a loaded session', () => {
  let first: Awaited<ReturnType<typeof load>>;
  const query = (sql: string) =>
    runToolContract(dataframeQuery, { canvas_id: first.canvas_id, sql });
  beforeAll(async () => {
    setup();
    first = await load();
  });
  afterAll(teardown);
  it('limits roster columns and fetches without credentials', async () => {
    const { canvas_id } = first;
    expect(first.updated_at).toBe(updated_at);
    expect(first.missing_tables).toContain('votes');
    expect(first.notices.join(' ')).toContain('current_party');
    expect(first.tables).toContainEqual({
      name: 'people',
      columns: ['id', 'name', 'current_party', 'current_district', 'current_chamber'],
      row_count: 1,
    });
    expect(first.tables).toContainEqual({
      name: 'bill_actions',
      columns: ['id', 'action_order'],
      row_count: 1,
    });
    expect(requests.map((r) => r.request.url)).toEqual([url, roster]);
    for (const { request, options } of requests) {
      expect(request.redirect).toBe('error');
      expect(options?.credentials).toBe('omit');
      expect([...request.headers]).toEqual([]);
    }
    expect(success(await runToolContract(dataframeDescribe, { canvas_id }))).toEqual({
      canvas_id,
      tables: first.tables,
    });
  });
  it('joins quoted CSV data without losing unmatched sponsors', async () => {
    expect(
      success(
        await query(
          'SELECT b.id,b.title,s."primary" AS sponsor,p.name FROM bill_sponsorships s JOIN bills b ON s.bill_id=b.id LEFT JOIN people p ON p.id=s.person_id ORDER BY b.id',
        ),
      ),
    ).toMatchObject({
      row_count: 2,
      truncated: false,
      rows: [
        { id: '001', title: 'A, "quoted"\r\nbill', sponsor: 'True', name: 'Smith' },
        { id: '002', title: 'B', sponsor: 'True', name: null },
      ],
    });
    expect(success(await query('SELECT id FROM bills ORDER BY id'))).toMatchObject({
      row_count: 2,
      truncated: true,
      rows: [{ id: '001' }, { id: '002' }],
    });
    expect(success(await query('SELECT id FROM bills ORDER BY id OFFSET 4'))).toMatchObject({
      columns: ['id'],
      row_count: 0,
      truncated: false,
      rows: [],
    });
  });
  it('loads a blank cell as NULL', async () => {
    const result = await query(
      "SELECT count(note) AS noted, count(*) FILTER (note IS NULL) AS blank, count(*) FILTER (note = '') AS empty FROM bill_sources",
    );
    expect(success(result)).toMatchObject({ rows: [{ noted: '1', blank: '2', empty: '0' }] });
  });
  it('refuses unavailable tables, writes, file reads and system catalogs', async () => {
    failure(await query('SELECT * FROM votes'), 'missing_table');
    for (const sql of [
      'DELETE FROM bills',
      "SELECT * FROM read_csv('example.csv')",
      'SELECT * FROM information_schema.tables',
    ]) {
      const result = await query(sql);
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toHaveProperty('error.data.reason');
      expect(JSON.stringify(result.content)).toContain('Recovery');
    }
  });
  it('isolates loads and releases only the named canvas', async () => {
    const { canvas_id } = first;
    csvUrl = url.replace('A42', 'B7');
    zip = () => new Response(archive(['bills', 'id,title\n']));
    people = () => new Response(null, { status: 404 });
    const second = await load();
    expect(second.canvas_id).not.toBe(canvas_id);
    expect(second.tables).toEqual([{ name: 'bills', columns: ['id', 'title'], row_count: 0 }]);
    expect(second.missing_tables).toContain('people');
    failure(await runToolContract(loadSession, args), 'canvas_capacity_exhausted');
    for (const tool of [dataframeDrop, dataframeDescribe])
      failure(
        await runToolContract(tool, { canvas_id }, { context: { tenantId: 'elsewhere' } }),
        'canvas_not_found',
      );
    expect(success(await query('SELECT COUNT(*) AS n FROM bills'))).toMatchObject({
      rows: [{ n: '3' }],
    });
    expect(success(await runToolContract(dataframeDrop, { canvas_id }))).toEqual({
      canvas_id,
      dropped: true,
    });
    failure(await query('SELECT 1'), 'canvas_not_found');
    failure(await runToolContract(dataframeDrop, { canvas_id }), 'canvas_not_found');
    expect(getCanvas().totalActive()).toBe(1);
  });
});

describe('Session lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    setup();
  });
  afterEach(teardown);

  it('distinguishes invalid inputs, missing exports and untrusted downloads before network access', async () => {
    failure(await runToolContract(dataframeDescribe, { canvas_id: 'x' }), 'invalid_arguments');
    failure(await runToolContract(loadSession, { ...args, session: '' }), 'invalid_arguments');
    failure(await runToolContract(loadSession, { ...args, session: '   ' }), 'invalid_arguments');
    for (const session of ['2024A', '2025a']) {
      const result = await runToolContract(loadSession, { ...args, session });
      failure(result, 'session_export_missing');
      expect(JSON.stringify(result.content)).toContain('openstates_search_bills');
    }
    for (const invalid of [
      url.replace('https:', 'http:'),
      url.replace('CO_', 'WA_'),
      url.replace('2025A', '2024A'),
      url.replace('data.', 'other.'),
      `${url}?key=bad`,
    ]) {
      csvUrl = invalid;
      failure(await runToolContract(loadSession, args), 'invalid_archive');
    }
    expect(requests).toHaveLength(0);
    expect(getCanvas().totalActive()).toBe(0);
  });

  it('refuses redirects and releases the canvas', async () => {
    zip = () => Response.redirect('https://elsewhere.example.test');
    failure(await runToolContract(loadSession, args), 'download_failed');
    expect(getCanvas().totalActive()).toBe(0);
  });
  it('rejects partial HTTP responses without publishing an ID', async () => {
    zip = () => new Response(fixture.subarray(0, 100), { status: 206 });
    failure(await runToolContract(loadSession, args), 'download_failed');
    expect(getCanvas().totalActive()).toBe(0);
  });
  it('rejects an interrupted body even after bytes have arrived', async () => {
    zip = () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(fixture.subarray(0, 100));
          },
          pull(controller) {
            controller.error(new Error('Disconnected'));
          },
        }),
      );
    failure(await runToolContract(loadSession, args), 'download_failed');
    expect(getCanvas().totalActive()).toBe(0);
  });
  it.each([
    Buffer.from('bad'),
    fixture.subarray(0, -12),
    archive(bills, bills),
    archive(bills, ['votes', 'id,title\n1,"broken']),
  ])('rolls back malformed imports %#', async (data) => {
    zip = () => new Response(data);
    failure(await runToolContract(loadSession, args), 'invalid_archive');
    expect(getCanvas().totalActive()).toBe(0);
  });
  it('rolls back caller cancellation during the roster request', async () => {
    zip = () => new Response(archive(bills));
    const controller = new AbortController();
    people = () => {
      controller.abort();
      return new Response(null, { status: 404 });
    };
    const result = await runToolContract(loadSession, args, {
      context: { signal: controller.signal },
    });
    expect(result.isError).toBe(true);
    await vi.waitFor(() => expect(getCanvas().totalActive()).toBe(0));
  });
  it('discloses a malformed roster and keeps complete session tables', async () => {
    zip = () => new Response(archive(bills));
    people = () => new Response('not,a,roster');
    const recovered = await load();
    expect(recovered.missing_tables).toContain('people');
    expect(recovered.tables.find((t) => t.name === 'bills')?.row_count).toBe(3);
  });

  it('reports a disabled or missing native provider and releases failed reservations', async () => {
    const service = getCanvas();
    setCanvas(undefined);
    try {
      failure(await runToolContract(loadSession, args), 'canvas_unavailable');
    } finally {
      setCanvas(service);
    }
    vi.spyOn(service.getProvider(), 'initCanvas').mockRejectedValueOnce(
      configurationError('Missing native binding'),
    );
    failure(await runToolContract(loadSession, args), 'canvas_unavailable');
    expect(service.totalActive()).toBe(0);
    expect(requests).toHaveLength(0);
    zip = () => new Response(archive(bills));
    people = () => new Response(null, { status: 404 });
    await load();
  });

  /** Hold the archive response so the import outlasts the calls that wait for it. */
  function holdArchive() {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const asked = Promise.withResolvers<void>();
    const reply = Promise.withResolvers<Response>();
    zip = () => {
      asked.resolve();
      return reply.promise;
    };
    return { asked: asked.promise, reply };
  }

  it('answers before the client gives up and hands the canvas to a repeat of the call', async () => {
    const { asked, reply } = holdArchive();
    const slow = runToolContract(loadSession, args);
    await asked;
    vi.advanceTimersByTime(45_000);
    const waiting = success(await slow);
    expect(waiting).toEqual({
      status: 'loading',
      jurisdiction: 'CO',
      session: '2025A',
      updated_at,
      notices: [expect.stringContaining('Repeat the same openstates_load_session call')],
    });
    reply.resolve(new Response(fixture));
    const loaded = await load();
    expect(loaded.tables.find((t) => t.name === 'bills')?.row_count).toBe(3);
    expect((await load()).canvas_id).toBe(loaded.canvas_id);
    expect(requests.map((r) => r.request.url)).toEqual([url, roster]);
    expect(getCanvas().totalActive()).toBe(1);
  });

  it('keeps an import going until its last caller leaves', async () => {
    const { asked, reply } = holdArchive();
    const source = { code: 'CO', session: '2025A', url, updated_at };
    const patience = new AbortController().signal;
    const leaving = new AbortController();
    const context = (signal: AbortSignal) => createMockContext({ tenantId: 'default', signal });
    const first = loadSharedSession(getCanvas(), source, context(leaving.signal), patience);
    const second = loadSharedSession(getCanvas(), source, context(patience), patience);
    await asked;
    leaving.abort();
    await expect(first).rejects.toBe(leaving.signal.reason);
    reply.resolve(new Response(fixture));
    expect((await second)?.missing_tables).toContain('votes');
    expect(requests.map((r) => r.request.url)).toEqual([url, roster]);
  });

  it('stops an import once its only caller leaves', async () => {
    const { asked, reply } = holdArchive();
    const leaving = new AbortController();
    const only = runToolContract(loadSession, args, { context: { signal: leaving.signal } });
    await asked;
    expect(getCanvas().totalActive()).toBe(1);
    leaving.abort();
    expect((await only).isError).toBe(true);
    reply.resolve(new Response(fixture));
    await vi.waitFor(() => expect(getCanvas().totalActive()).toBe(0));
  });

  it('reports a failed import to the next call and then starts over', async () => {
    const { asked, reply } = holdArchive();
    const slow = runToolContract(loadSession, args);
    await asked;
    vi.advanceTimersByTime(45_000);
    expect(success(await slow)).toMatchObject({ status: 'loading' });
    reply.resolve(new Response('bad'));
    await vi.waitFor(() => expect(getCanvas().totalActive()).toBe(0));
    failure(await runToolContract(loadSession, args), 'invalid_archive');
    zip = () => new Response(fixture);
    await load();
  });

  it('imports again once the canvas is gone', async () => {
    const { canvas_id } = await load();
    expect(success(await runToolContract(dataframeDrop, { canvas_id }))).toMatchObject({
      dropped: true,
    });
    expect((await load()).canvas_id).not.toBe(canvas_id);
  });

  it('tries the roster again on the next call', async () => {
    people = () => new Response(null, { status: 404 });
    expect((await load()).missing_tables).toContain('people');
    people = () => new Response('id,name\np1,Smith');
    expect((await load()).missing_tables).not.toContain('people');
  });

  it('treats expired IDs as unknown', async () => {
    const { canvasId: canvas_id } = await getCanvas().acquire(undefined, ctx);
    vi.setSystemTime(Date.now() + config.canvas.ttlMs + 1);
    failure(await runToolContract(dataframeDescribe, { canvas_id }), 'canvas_not_found');
  });
});
