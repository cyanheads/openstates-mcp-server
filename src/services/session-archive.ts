/** @fileoverview Stream public Open States exports into an unpublished session canvas. */
import { mkdtemp, open, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32 } from 'node:zlib';
import { z } from '@cyanheads/mcp-ts-core';
import { CANVAS_IDENTIFIER_REGEX, type CanvasInstance } from '@cyanheads/mcp-ts-core/canvas';
import { McpError, notFound, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { parse } from 'csv-parse';
import { openPromise } from 'yauzl';

const origin = 'https://data.openstates.org';
const archiveLimitBytes = 256 * 1024 * 1024;
const expandedLimitBytes = 1024 * 1024 * 1024;
const rosterLimitBytes = 8 * 1024 * 1024;
const rosterColumns = ['id', 'name', 'current_party', 'current_district', 'current_chamber'];
const knownTables = [
  'bills',
  'bill_abstracts',
  'bill_actions',
  'bill_identifiers',
  'bill_related_bills',
  'bill_titles',
  'bill_sources',
  'bill_sponsorships',
  'bill_documents',
  'bill_versions',
  'bill_document_links',
  'bill_version_links',
  'votes',
  'vote_people',
  'vote_counts',
  'vote_sources',
  'organizations',
  'people',
];

const metadata = z.object({
  id: z.string(),
  legislative_sessions: z.array(
    z.object({
      identifier: z.string(),
      downloads: z
        .array(z.object({ data_type: z.string(), url: z.string(), updated_at: z.string().min(1) }))
        .optional(),
    }),
  ),
});

function invalidArchive() {
  return serviceUnavailable('Open States returned unusable session data.', {
    reason: 'invalid_archive',
  });
}

/** Bind both download paths to the jurisdiction and exact session from v3. */
export function sessionExport(payload: unknown, session: string) {
  const result = metadata.safeParse(payload);
  if (!result.success) throw invalidArchive();
  const state =
    /^ocd-jurisdiction\/country:us\/(?:state|territory|district):([a-z]{2})\/government$/.exec(
      result.data.id,
    )?.[1];
  const download = result.data.legislative_sessions
    .find((s) => s.identifier === session)
    ?.downloads?.find((d) => d.data_type === 'csv');
  if (!download)
    throw notFound('No CSV export for this jurisdiction and exact session.', {
      reason: 'session_export_missing',
    });
  if (!state || !/^[-A-Za-z0-9_ ]+$/.test(session)) throw invalidArchive();
  const code = state.toUpperCase();
  const prefix = `${origin}/csv/latest/${code}_${session}_csv_`;
  if (
    !download.url.startsWith(prefix) ||
    !/^[A-Za-z0-9]+\.zip$/.test(download.url.slice(prefix.length))
  )
    throw invalidArchive();
  return { code, session, url: download.url, updated_at: download.updated_at };
}

async function download(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, redirect: 'error', credentials: 'omit' }).catch(
    (cause: unknown) => {
      signal.throwIfAborted();
      throw serviceUnavailable(
        'Session download failed.',
        { reason: 'download_failed' },
        { cause },
      );
    },
  );
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    throw serviceUnavailable('Open States could not supply the requested CSV export.', {
      reason: 'download_failed',
    });
  }
  return Readable.fromWeb(response.body);
}

async function stageCsv(
  instance: CanvasInstance,
  name: string,
  input: Readable,
  signal: AbortSignal,
  expectedCrc?: number,
) {
  const parser = parse({ bom: true, max_record_size: 16 * 1024 * 1024 });
  await pipeline(
    input,
    async function* checked(chunks) {
      let crc = 0;
      let bytes = 0;
      for await (const chunk of chunks) {
        bytes += chunk.length;
        if (name === 'people' && bytes > rosterLimitBytes) throw invalidArchive();
        if (expectedCrc !== undefined) crc = crc32(chunk, crc);
        yield chunk;
      }
      if (expectedCrc !== undefined && crc !== expectedCrc) throw invalidArchive();
    },
    parser,
    async (records: AsyncIterable<string[]>) => {
      const iterator = records[Symbol.asyncIterator]();
      const header = await iterator.next();
      if (header.done) throw invalidArchive();
      const names = header.value.map((n) =>
        name === 'bill_actions' && n === 'order' ? 'action_order' : n,
      );
      if (
        new Set(names.map((n) => n.toLowerCase())).size !== names.length ||
        names.some((n) => !CANVAS_IDENTIFIER_REGEX.test(n))
      )
        throw invalidArchive();
      if (name === 'people' && !names.includes('id')) throw invalidArchive();
      const fields = names
        .map((column, index) => ({ column, index }))
        .filter(({ column }) => name !== 'people' || rosterColumns.includes(column));
      async function* rows() {
        for (let next = await iterator.next(); !next.done; next = await iterator.next()) {
          signal.throwIfAborted();
          const row: Record<string, unknown> = Object.create(null);
          // The exports write a missing value as a blank cell.
          for (const { column, index } of fields) row[column] = next.value[index] || null;
          yield row;
        }
      }
      const registered = await instance.registerTable(name, rows(), {
        signal,
        schema: fields.map(({ column }) => ({ name: column, type: 'VARCHAR' })),
      });
      if (name === 'people' && !registered.rowCount) {
        await instance.drop(name);
        throw invalidArchive();
      }
    },
    { signal },
  );
}

/** The ZIP directory lives at EOF. Spool compressed bytes privately, never extract paths. */
async function stageArchive(
  instance: CanvasInstance,
  source: ReturnType<typeof sessionExport>,
  signal: AbortSignal,
  downloadSignal: AbortSignal,
) {
  const dir = await mkdtemp(join(tmpdir(), 'openstates-'));
  const path = join(dir, 'session.zip');
  const loaded = new Set<string>();
  try {
    const body = await download(source.url, downloadSignal);
    // Create the file first. A stream that fails while still opening its path creates it after cleanup.
    const file = await open(path, 'wx', 0o600);
    let size = 0;
    await pipeline(
      body,
      async function* bounded(chunks) {
        for await (const chunk of chunks) {
          size += chunk.length;
          if (size > archiveLimitBytes) throw invalidArchive();
          yield chunk;
        }
      },
      file.createWriteStream(),
      { signal: downloadSignal },
    ).catch((cause: unknown) => {
      downloadSignal.throwIfAborted();
      if (cause instanceof McpError) throw cause;
      throw serviceUnavailable(
        'Could not save the session download.',
        { reason: 'download_failed' },
        { cause },
      );
    });
    const archive = await openPromise(path, { autoClose: false, strictFileNames: true });
    try {
      const prefix = `${source.code}/${source.session}/${source.code}_${source.session}_`;
      let expanded = 0;
      for await (const entry of archive.eachEntry()) {
        signal.throwIfAborted();
        expanded += entry.uncompressedSize;
        if (expanded > expandedLimitBytes) throw invalidArchive();
        if (!entry.fileName.endsWith('.csv')) continue;
        const name = entry.fileName.slice(prefix.length, -4);
        if (
          !entry.fileName.startsWith(prefix) ||
          !CANVAS_IDENTIFIER_REGEX.test(name) ||
          name !== name.toLowerCase() ||
          name === 'people' ||
          loaded.has(name)
        )
          throw invalidArchive();
        await stageCsv(
          instance,
          name,
          await archive.openReadStreamPromise(entry),
          signal,
          entry.crc32,
        );
        loaded.add(name);
      }
      if (!loaded.has('bills')) throw invalidArchive();
    } finally {
      archive.close();
    }
  } finally {
    await unlink(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    await rmdir(dir);
  }
  return loaded;
}

/** A missing current roster leaves every historical sponsor and voter intact. */
export async function stageSession(
  instance: CanvasInstance,
  source: ReturnType<typeof sessionExport>,
  signal: AbortSignal,
  downloadSignal: AbortSignal,
) {
  const loaded = await stageArchive(instance, source, signal, downloadSignal).catch(
    (cause: unknown) => {
      signal.throwIfAborted();
      if (cause instanceof McpError || cause === downloadSignal.reason) throw cause;
      throw invalidArchive();
    },
  );
  const notices = [
    'The CSV snapshot can lag the live API. Missing tables indicate unavailable files, not zero records.',
  ];
  if (loaded.has('bill_actions'))
    notices.push(
      'The CSV column bill_actions.order is named action_order in SQL because the canvas reserves order.',
    );
  try {
    const rosterSignal = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
    const body = await download(
      `${origin}/people/current/${source.code.toLowerCase()}.csv`,
      rosterSignal,
    );
    await stageCsv(instance, 'people', body, rosterSignal);
    loaded.add('people');
    notices.push(
      'people reflects the current roster. current_party cannot establish historical affiliation. LEFT JOIN people.id to bill_sponsorships.person_id or vote_people.voter_id to keep unmatched records.',
    );
  } catch (error) {
    signal.throwIfAborted();
    if (
      error instanceof McpError &&
      error.data?.reason !== 'download_failed' &&
      error.data?.reason !== 'invalid_archive'
    )
      throw error;
    notices.push(
      'The current roster was unavailable or unreadable. Use names and IDs in the original session tables.',
    );
  }
  return { missing_tables: knownTables.filter((name) => !loaded.has(name)), notices };
}
