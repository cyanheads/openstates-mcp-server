/**
 * @fileoverview Retrieve public bill documents independently of the credentialed Open States client.
 * @module services/openstates/bill-text
 */
import { Worker } from 'node:worker_threads';
import type { Context } from '@cyanheads/mcp-ts-core';
import { McpError } from '@cyanheads/mcp-ts-core/errors';
import { fetchWithTimeout } from '@cyanheads/mcp-ts-core/utils';

const maxBytes = 16 * 1024 * 1024;

type Link = { url: string; media_type?: string | undefined };
type Page = { text: string; totalCharacters: number; unrelated?: boolean };
type LinkPage = Page & { format: ParseRequest['format'] };
type Failure =
  'document_unavailable' | 'document_too_large' | 'document_empty' | 'document_unsupported';

/** Only document bytes and extraction settings cross the worker boundary. */
export interface ParseRequest {
  bytes: Uint8Array;
  charset: string | undefined;
  format: 'html' | 'pdf' | 'text';
  limit: number;
  offset: number;
  /** Bill title to check an HTML page against. */
  title?: string | undefined;
}

async function parse(input: ParseRequest, signal: AbortSignal): Promise<Page | Failure> {
  signal.throwIfAborted();
  const file = import.meta.url.endsWith('.ts') ? './bill-text-worker.ts' : './bill-text-worker.js';
  const worker = new Worker(new URL(file, import.meta.url), {
    workerData: input,
    execArgv: [],
    env: {},
    resourceLimits: { maxOldGenerationSizeMb: 256 },
  });
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
  const { promise, resolve } = Promise.withResolvers<Page | Failure>();
  const stop = () => resolve('document_unavailable');
  deadline.addEventListener('abort', stop, { once: true });
  worker.once('message', resolve);
  worker.once('error', () => resolve('document_unsupported'));
  worker.once('exit', stop);
  try {
    return await promise;
  } finally {
    deadline.removeEventListener('abort', stop);
    await worker.terminate();
    signal.throwIfAborted();
  }
}

function mediaType(type?: string) {
  return type?.split(';', 1)[0]?.trim().toLowerCase();
}

function isHtml(type?: string) {
  return type === 'text/html' || type === 'application/xhtml+xml';
}

function priority(link: Link) {
  const type = mediaType(link.media_type);
  if (isHtml(type)) return 0;
  if (type === 'application/pdf') return 2;
  const path = URL.parse(link.url)?.pathname.toLowerCase();
  if (path?.endsWith('.htm') || path?.endsWith('.html')) return 0;
  return path?.endsWith('.pdf') ? 2 : 1;
}

/** Never put embedded credentials into a request, recovery link or choice. */
export function documentUrl(raw: string) {
  const url = URL.parse(raw);
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return;
  for (const key of url.searchParams.keys()) {
    if (
      /^(?:api[-_]?key|key|token|access_token|password|authorization|signature|x-amz-signature)$/i.test(
        key,
      )
    )
      return;
  }
  return raw;
}

async function read(
  response: Response,
  link: Link,
  offset: number,
  limit: number,
  signal: AbortSignal,
  title: string | undefined,
) {
  if (response.status === 206) {
    await response.body?.cancel();
    return 'document_unavailable';
  }
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    return 'document_too_large';
  }
  if (!response.body) return 'document_empty';
  const chunks: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > maxBytes) return 'document_too_large';
    chunks.push(chunk);
  }
  if (!length) return 'document_empty';
  const bytes = new Uint8Array(length);
  let cursor = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, cursor);
    cursor += chunk.length;
  }
  const header = response.headers.get('content-type') ?? '';
  const mime = mediaType(header);
  const type = !mime || mime === 'application/octet-stream' ? mediaType(link.media_type) : mime;
  const prefix = new TextDecoder().decode(bytes.subarray(0, 1024));
  const format: ParseRequest['format'] | undefined = prefix.startsWith('%PDF-')
    ? 'pdf'
    : isHtml(type) || (!type && /^\s*<(?:!doctype html|html)\b/i.test(prefix))
      ? 'html'
      : type === 'text/plain'
        ? 'text'
        : undefined;
  if (!format) return 'document_unsupported';
  const charset =
    /charset\s*=\s*["']?([\w.-]+)/i.exec(header)?.[1] ??
    (format === 'html'
      ? /<meta\b[^>]*?\bcharset\s*=\s*["']?([\w.-]+)/i.exec(prefix)?.[1]
      : undefined);
  // A single small plain-text response has no markup to parse and needs no worker startup.
  if (format === 'text' && bytes.byteLength <= 50_000) {
    try {
      const text = new TextDecoder(charset, { fatal: true }).decode(bytes);
      if (!text.trim()) return 'document_empty';
      const characters = Array.from(text);
      return {
        format,
        text: characters.slice(offset, offset + limit).join(''),
        totalCharacters: characters.length,
      } as const;
    } catch (error) {
      if (error instanceof RangeError || error instanceof TypeError) return 'document_unsupported';
      throw error;
    }
  }
  const page = await parse({ bytes, format, charset, offset, limit, title }, signal);
  return typeof page === 'string' ? page : ({ ...page, format } as const);
}

/**
 * Try only alternatives for the selected record. The framework checks both DNS resolvers on each redirect.
 * Some legislatures answer 200 with a browser warning or site navigation, so an HTML page with none of
 * the words in `title` is returned, marked `unrelated`, only when no other link can be read. `fallback`
 * marks a page read after a preferred link failed: offsets from one link mean nothing in another, and
 * the next call can find the preferred link working.
 */
export async function readBillText(
  links: Link[],
  offset: number,
  limit: number,
  ctx: Context,
  title?: string,
) {
  let reason: Failure = 'document_unavailable';
  let sourceUrl: string | undefined;
  let fallback = false;
  let unrelated: (LinkPage & { sourceUrl: string }) | undefined;
  for (const link of links.toSorted((a, b) => priority(a) - priority(b))) {
    ctx.signal.throwIfAborted();
    const url = documentUrl(link.url);
    if (!url) continue;
    try {
      const response = await fetchWithTimeout(url, 12_000, ctx, {
        signal: ctx.signal,
        rejectPrivateIPs: true,
        credentials: 'omit',
        errorBodyLimit: 0,
      });
      sourceUrl = url;
      const page: Failure | LinkPage = await read(response, link, offset, limit, ctx.signal, title);
      if (typeof page === 'string') {
        reason = page;
        fallback ||= page === 'document_unavailable';
      } else if (page.unrelated) unrelated ??= { ...page, sourceUrl };
      else return { ...page, sourceUrl, fallback };
    } catch (error) {
      ctx.signal.throwIfAborted();
      if (!(error instanceof McpError)) throw error;
      if (
        error.data?.['reason'] === 'private_address_blocked' ||
        error.data?.['reason'] === 'invalid_url'
      )
        continue;
      sourceUrl = url;
      reason = 'document_unavailable';
      fallback = true;
    }
  }
  return unrelated ? { ...unrelated, fallback } : { reason, sourceUrl };
}
