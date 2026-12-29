/**
 * @fileoverview Open States API v3 REST client — auth, pagination, retry, response normalization.
 * @module services/openstates/openstates-service
 */

import type { Context } from '@cyanheads/mcp-ts-core';
import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import {
  JsonRpcErrorCode,
  McpError,
  rateLimited,
  serviceUnavailable,
  timeout,
  validationError,
} from '@cyanheads/mcp-ts-core/errors';
import type { StorageService } from '@cyanheads/mcp-ts-core/storage';
import {
  defaultIsTransient,
  httpErrorFromResponse,
  logger,
  RateLimiter,
  withRetry,
} from '@cyanheads/mcp-ts-core/utils';
import type { ServerConfig } from '@/config/server-config.js';
import { scanCommitteeRosters } from './committee-rosters.js';
import { completeLocation } from './complete-location.js';
import { normalizeJurisdiction } from './jurisdiction-inventory.js';
import { peopleByName } from './people-by-name.js';
import { callDeadlineMs, withRequestDeadline } from './request-deadline.js';
import type {
  Bill,
  BillListResponse,
  BillSearchParams,
  Committee,
  CommitteeListResponse,
  CommitteeMembership,
  CommitteeSearchParams,
  Event,
  EventListResponse,
  EventSearchParams,
  Jurisdiction,
  JurisdictionListParams,
  JurisdictionListResponse,
  OrgClassification,
  PeopleSearchParams,
  Person,
  PersonListResponse,
  RawPerson,
} from './types.js';

/** Normalize the upstream `party` field — may be string or array of objects. */
function normalizeParty(party: RawPerson['party']): string {
  if (!party) return '';
  if (typeof party === 'string') return party;
  // Array of party objects — prefer the one with no end_date (current)
  const active = party.find((p) => !p.end_date);
  return active?.name ?? party[0]?.name ?? '';
}

/** Flatten the linked profile while preserving the committee's recorded name. */
function normalizeMembership(raw: Record<string, unknown>): CommitteeMembership {
  const person = raw['person'] as CommitteeMembership['person'];
  return {
    ...(typeof person?.party === 'string' ? { party: person.party } : {}),
    person_id: person?.id ?? (raw['person_id'] as string | undefined) ?? '',
    person_name: (raw['person_name'] as string | undefined) ?? person?.name ?? '',
    role: (raw['role'] as string | undefined) ?? '',
  };
}

function normalizePerson(raw: RawPerson): Person {
  const person: Person = {
    id: raw.id,
    name: raw.name,
    party: normalizeParty(raw.party),
    current_role: raw.current_role ?? null,
    jurisdiction: raw.jurisdiction ?? { id: '', name: '' },
    given_name: raw.given_name ?? '',
    family_name: raw.family_name ?? '',
    email: raw.email ?? '',
    openstates_url: raw.openstates_url ?? '',
  };
  if (raw.image) person.image = raw.image;
  if (raw.offices?.length) person.offices = raw.offices;
  if (raw.links?.length) person.links = raw.links;
  if (raw.other_names?.length) person.other_names = raw.other_names;
  if (raw.other_identifiers?.length) person.other_identifiers = raw.other_identifiers;
  if (raw.sources?.length) person.sources = raw.sources;
  return person;
}

/** The classifications whose union `org_classification=legislature` resolves to, in merge order. */
type LegislativeArm = Extract<OrgClassification, 'upper' | 'lower' | 'legislature'>;

/**
 * Upper bound on the number of pages `listJurisdictions` will auto-merge to satisfy the
 * one-call inventory promise. The `classification=state` set is 56 (50 states + DC + 5 US
 * territories) against an upstream `per_page` ceiling of 52, so it completes in 2 pages;
 * anything larger (e.g. municipalities) falls through to plain single-page pagination rather
 * than draining the collection.
 */
const MAX_JURISDICTION_MERGE_PAGES = 2;

/** Rolling window the daily budget is measured over. */
const BUDGET_WINDOW_MS = 24 * 60 * 60 * 1000;

/** The limiter substitutes the time until the server's rolling window resets. */
const BUDGET_EXCEEDED_MESSAGE =
  "This server's self-imposed daily Open States request budget is spent. It resets in {waitTime} seconds. Operators can adjust OPENSTATES_DAILY_REQUEST_BUDGET within their Open States quota.";

/** One shared-key budget bucket — the hosted deployment rations a single upstream key across all callers. */
const RATE_LIMIT_KEY = 'openstates:shared-key';

/** Require complete tokens for short credentials to avoid matching common substrings. */
function reflectsCredential(text: string, key: string): boolean {
  if (key.length >= 8) return text.includes(key);
  if (!key) return false;
  for (let i = text.indexOf(key); i >= 0; i = text.indexOf(key, i + 1)) {
    if (!/\w/u.test(text[i - 1] ?? '') && !/\w/u.test(text[i + key.length] ?? '')) return true;
  }
  return false;
}

/** Check decoded JSON without recursing on upstream-controlled nesting. */
function containsCredential(value: unknown, key: string): boolean {
  const pending = [value];
  while (pending.length) {
    const item = pending.pop();
    if (typeof item === 'string' && reflectsCredential(item, key)) return true;
    if (item && typeof item === 'object') {
      for (const [field, child] of Object.entries(item)) {
        if (key.length >= 8 && field.includes(key)) return true;
        pending.push(child);
      }
    }
  }
  return false;
}

/**
 * Which clock ran out on a request, when one did. The two are separately observable and carry
 * different remedies, so they are never collapsed: `deadline` is one attempt exceeding
 * `requestTimeoutMs`, `budget` is the whole call — every attempt plus the backoff between them —
 * exceeding `totalRequestBudgetMs`.
 */
type TimeoutSource = 'deadline' | 'budget';

/** A single optional check shares the original lookup's clock, including retries and cache I/O. */
type Diagnostic = { startedAtMs: number };
const DIAGNOSTIC_TIMEOUT_MS = 3_000;
// Leave time to deliver the original error before the SDK's default 60 s deadline.
const DIAGNOSTIC_CUTOFF_MS = 55_000;

/** ContextState has no cancellation parameter. Stop waiting when the call ends. */
async function awaitCache<T>(
  operation: () => Promise<T>,
  signal: AbortSignal,
  diagnostic?: Diagnostic,
): Promise<T> {
  const cancelled = Promise.withResolvers<never>();
  const abort = () => cancelled.reject(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    return await Promise.race([operation(), cancelled.promise]);
  } catch (cause) {
    signal.throwIfAborted();
    if (
      !diagnostic ||
      cause instanceof McpError ||
      (cause instanceof Error && cause.name === 'AbortError')
    ) {
      throw cause;
    }
    throw serviceUnavailable('Session inventory cache unavailable.', { retryable: false });
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

/**
 * Ceiling on the upstream text carried into a client-visible message. Long enough for any bound
 * Open States states; short enough that a rewritten message stays one readable sentence.
 */
const MAX_DETAIL_LENGTH = 200;

/**
 * Reads the constraint Open States names when it rejects a request. Every 4xx answers with
 * `{"detail": "invalid page, must be in [1, 1]"}` — the exact bound violated, and the only part of
 * the response worth showing the caller. `httpErrorFromResponse` captures the body in
 * `error.data.body` for server-side use. The client gets the extracted detail in the message.
 *
 * The value is upstream-controlled text bound for a message the framework renders above its own
 * `Recovery:` line, so it is flattened to a single line and clamped: a `detail` carrying newlines
 * could otherwise write a second, forged recovery hint into what the caller reads.
 *
 * Returns `undefined` for anything else: a body truncated mid-JSON at the helper's 500-byte cap, an
 * HTML gateway page, or FastAPI's array-shaped `detail`. Those pass through with the default
 * message rather than being paraphrased into something this client cannot vouch for.
 */
function upstreamDetail(body: unknown, key: string): string | undefined {
  if (typeof body !== 'string' || body.trim() === '') return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return;
  }
  if (typeof parsed !== 'object' || parsed === null || !('detail' in parsed)) return;
  const { detail } = parsed;
  if (typeof detail !== 'string' || reflectsCredential(detail, key)) return;
  const flattened = detail.replace(/\s+/gu, ' ').trim();
  if (flattened === '') return;
  return flattened.length > MAX_DETAIL_LENGTH
    ? `${flattened.slice(0, MAX_DETAIL_LENGTH)}…`
    : flattened;
}

/**
 * Whether a caller-supplied value can stand as one segment of a detail route. `encodeURIComponent`
 * leaves `.` alone, so a `.` or `..` value reaches the URL parser as a relative step rather than a
 * name, and an empty value leaves a segment no detail route has; either addresses some route other
 * than the record's. Every other value encodes to a segment the parser keeps as written.
 */
function isRouteSegment(segment: string): boolean {
  return segment !== '' && segment !== '.' && segment !== '..';
}

/** Some `detail` values are already sentences ("...for your API key."), others are bare clauses. */
function asSentence(detail: string): string {
  return /[.!?]$/.test(detail) ? detail : `${detail}.`;
}

/**
 * Length of each fixed UTC window Open States counts a key's requests in, keyed by the unit its
 * 429 `detail` names. The windows are calendar-aligned (the minute, the hour, the UTC day), not
 * rolling, and rejected requests count toward them too.
 */
const RATE_WINDOW_MS = { min: 60_000, hour: 3_600_000, day: 86_400_000 } as const;

/**
 * The cap a 429 `detail` names: `exceeded limit of 10/min: 11`, `exceeded limit of 250/day: 251`.
 * Matched only against `upstreamDetail` output, which is one line clamped to `MAX_DETAIL_LENGTH`,
 * so the input is bounded before it reaches the pattern.
 */
const RATE_LIMIT_DETAIL = /^exceeded limit of \d+\/(min|hour|day): \d+$/;

/**
 * Seconds a rate-limited caller should wait before the same call can succeed. A `Retry-After`
 * header wins when it parses (delta-seconds or HTTP-date); Open States sends none today, so the
 * usual answer is the seconds left until the next UTC boundary of the window its `detail` names,
 * which is never less than 1. With neither, there is nothing to base a wait on and the result is
 * `undefined` rather than a guess.
 */
function rateLimitRetryAfter(header: unknown, detail: string | undefined): number | undefined {
  if (typeof header === 'string') {
    const trimmed = header.trim();
    // Linear on a value bounded by the transport's header-size limit.
    if (/^\d+$/.test(trimmed)) return Number(trimmed);
    const at = Date.parse(trimmed);
    if (!Number.isNaN(at)) return Math.max(0, Math.ceil((at - Date.now()) / 1000));
  }
  const unit = detail?.match(RATE_LIMIT_DETAIL)?.[1] as keyof typeof RATE_WINDOW_MS | undefined;
  if (unit === undefined) return;
  const windowMs = RATE_WINDOW_MS[unit];
  return Math.ceil((windowMs - (Date.now() % windowMs)) / 1000);
}

/**
 * `withRetry`'s default predicate, minus `RateLimited`. A cap — Open States' per-minute or daily
 * limit, or this server's own daily budget — holds until its window rolls, so a retry inside the
 * call is either refused again (and still counted against the key) or a sleep of up to a minute,
 * reaching the MCP client's request timeout. Excluding the code here keeps those errors
 * `retryable: true` on the wire, which is what tells the caller to wait `retryAfter` and call
 * again; stamping `retryable: false` to stop the loop would tell it the opposite.
 */
function isTransientWithinCall(error: unknown): boolean {
  return (
    !(error instanceof McpError && error.code === JsonRpcErrorCode.RateLimited) &&
    defaultIsTransient(error)
  );
}

/**
 * `origin + pathname` of a request URL, for the error payloads and log lines a client can see.
 * Drops the query string the same way the framework redacts the URLs it puts in fetch errors —
 * nothing in the query is needed to act on a failure, and a base URL configured with credentials
 * would otherwise ride out with it.
 */
function redactedUrl(url: string): string {
  const { origin, pathname } = new URL(url);
  return `${origin}${pathname}`;
}

/**
 * `ctx.state` cache-key namespace for `fetchJson` responses. The storage key validator only accepts
 * `[A-Za-z0-9_.\-/]` (no colons, no query punctuation), so the namespace uses underscores and the URL
 * itself is hashed rather than embedded — see `cacheKeyForUrl`.
 */
const CACHE_KEY_PREFIX = 'openstates_cache_';

/** Search endpoints (bills/people/committees/events) track active legislative movement — short TTL. */
const TTL_SEARCH_SECONDS = 10 * 60;
/** Jurisdiction inventory + metadata refresh on the daily scraper cadence — long TTL. */
const TTL_JURISDICTION_SECONDS = 12 * 60 * 60;
/** Geo district lookup changes only on redistricting — longest TTL. */
const TTL_GEO_SECONDS = 24 * 60 * 60;

/** Cache TTL (seconds) for a request URL, chosen by endpoint path. */
function cacheTtlForUrl(url: string): number {
  const { pathname } = new URL(url);
  if (pathname.startsWith('/people.geo')) return TTL_GEO_SECONDS;
  if (pathname.startsWith('/jurisdictions')) return TTL_JURISDICTION_SECONDS;
  return TTL_SEARCH_SECONDS;
}

/**
 * Derive a storage-safe cache key from a request URL. The raw URL carries `:?&=`, which the storage
 * key validator (`[A-Za-z0-9_.\-/]` only) rejects, so hash it to a hex digest under a valid prefix.
 * Web Crypto is a global in every supported runtime, keeping the hash cross-platform.
 */
export async function cacheKeyForUrl(url: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url));
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  return `${CACHE_KEY_PREFIX}${hex}`;
}

/** Native fetch failures may wrap a system error. Do not log arbitrary messages or request data. */
const transportCodes = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'ConnectionRefused',
  'ConnectionClosed',
  'FailedToOpenSocket',
  'DNSException',
  'CERT_HAS_EXPIRED',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);

function networkFailureCode(error: unknown): string {
  for (const failure of [error, error instanceof Error ? error.cause : undefined]) {
    if (
      failure instanceof Error &&
      'code' in failure &&
      typeof failure.code === 'string' &&
      transportCodes.has(failure.code)
    )
      return failure.code;
  }
  return error instanceof TypeError ? 'TypeError' : 'Error';
}

/** One API client and request budget shared by all tools and resources. */
export class OpenStatesApiService {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly rateLimiter: RateLimiter;
  private readonly requestTimeoutMs: number;
  private readonly totalRequestBudgetMs: number;
  private readonly callDeadlineMs: number;

  constructor(
    appConfig: AppConfig,
    _storage: StorageService,
    config: ServerConfig,
    dailyRequestBudget: number = config.dailyRequestBudget,
  ) {
    this.baseUrl = config.apiBaseUrl.replace(/\/$/, '');
    this.apiKey = config.apiKey;
    this.requestTimeoutMs = config.requestTimeoutMs;
    this.totalRequestBudgetMs = config.totalRequestBudgetMs;
    this.callDeadlineMs = callDeadlineMs(config.requestTimeoutMs, config.totalRequestBudgetMs);
    this.rateLimiter = new RateLimiter(appConfig, logger);
    this.rateLimiter.configure({
      maxRequests: dailyRequestBudget,
      windowMs: BUDGET_WINDOW_MS,
      errorMessage: BUDGET_EXCEEDED_MESSAGE,
    });
  }

  dispose(): void {
    this.rateLimiter.dispose();
  }

  // --- Internal HTTP plumbing ---

  private buildUrl(path: string, params: Record<string, unknown> = {}): string {
    const url = new URL(`${this.baseUrl}${path}`);
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null) continue;
      if (Array.isArray(value)) {
        for (const item of value) {
          url.searchParams.append(key, String(item));
        }
      } else {
        url.searchParams.set(
          key,
          key === 'jurisdiction' ? normalizeJurisdiction(String(value)) : String(value),
        );
      }
    }
    return url.toString();
  }

  private async fetchJson<T>(url: string, ctx: Context, diagnostic?: Diagnostic): Promise<T> {
    const cacheKey = await cacheKeyForUrl(url);
    ctx.signal.throwIfAborted();
    const budgetMs = diagnostic
      ? Math.min(
          DIAGNOSTIC_TIMEOUT_MS,
          Math.min(this.totalRequestBudgetMs, DIAGNOSTIC_CUTOFF_MS) -
            (performance.now() - diagnostic.startedAtMs),
        )
      : this.totalRequestBudgetMs;
    if (budgetMs <= 0) throw timeout('No time remains for the session check.');

    // The same signal bounds both in-flight requests and backoff between attempts.
    const budget = new AbortController();
    const startTimer = () =>
      setTimeout(
        () =>
          budget.abort(
            new DOMException(
              `Open States did not answer within ${budgetMs}ms across all attempts.`,
              'AbortError',
            ),
          ),
        budgetMs,
      );

    // Ordinary requests have always started their network budget on a cache miss.
    let budgetTimer = diagnostic ? startTimer() : undefined;
    const signal = AbortSignal.any([ctx.signal, budget.signal]);
    let result: T;
    try {
      const cached = await awaitCache(() => ctx.state.get<T>(cacheKey), signal, diagnostic);
      if (cached !== null) {
        ctx.log.debug('Cache hit', { path: new URL(url).pathname });
        return cached;
      }
      signal.throwIfAborted();
      budgetTimer ??= startTimer();
      result = await withRetry(
        async () => {
          // Fail-fast daily-budget guard, inside the retry boundary so every real upstream attempt
          // counts and a rejection costs zero requests (it throws before fetch). Reached only on a
          // cache miss, so cache hits never consume the budget.
          this.checkRateBudget();

          const text = await this.fetchAttempt(url, ctx, budget.signal);
          // HTML from a JSON API is a block / rate-limit page, not a recoverable transient — fail
          // fast so withRetry doesn't retry the block page four times.
          if (/^\s*<(!DOCTYPE\s+html|html[\s>])/i.test(text)) {
            throw serviceUnavailable(
              'Open States API returned HTML instead of JSON — likely rate-limited or unavailable.',
              { url: redactedUrl(url), retryable: false },
            );
          }

          // The parser's SyntaxError excerpt could contain a reflected credential.
          let parsed: T;
          try {
            parsed = JSON.parse(text);
          } catch {
            throw serviceUnavailable('Open States returned malformed JSON.', { retryable: false });
          }
          // A short key like "id" matching a JSON field name must not invalidate a public record.
          if (
            (text.includes(this.apiKey) || text.includes('\\')) &&
            containsCredential(parsed, this.apiKey)
          ) {
            throw serviceUnavailable('Open States returned a credential in the response.', {
              retryable: false,
            });
          }
          return parsed;
        },
        {
          operation: 'OpenStatesApiService.fetchJson',
          ...(diagnostic && { maxRetries: 0 }),
          baseDelayMs: 1500,
          isTransient: isTransientWithinCall,
          signal,
        },
      );
      if (!diagnostic) clearTimeout(budgetTimer);
      await awaitCache(
        () => ctx.state.set(cacheKey, result, { ttl: cacheTtlForUrl(url) }),
        signal,
        diagnostic,
      );
    } catch (err) {
      // Only a budget expiry needs classifying here; every other failure arrives already
      // classified by `fetchAttempt`. A budget expiry lands on one of two paths: mid-flight, the
      // attempt itself rejects and is classified there, which the classifier recognizes and leaves
      // alone; mid-backoff, `withRetry`'s sleep rejects with the raw abort reason and never passes
      // through that classifier at all, so it is normalized here.
      throw budget.signal.aborted ? this.classifyUpstreamFailure(err, url, 'budget') : err;
    } finally {
      clearTimeout(budgetTimer);
    }

    return result;
  }

  /** Keep the per-attempt deadline active until the body finishes. */
  private async fetchAttempt(
    url: string,
    ctx: Context,
    budgetSignal: AbortSignal,
  ): Promise<string> {
    const deadline = new AbortController();
    let detail: string | undefined;
    const timer = setTimeout(
      () =>
        deadline.abort(
          new DOMException(
            `Open States did not respond within ${this.requestTimeoutMs}ms.`,
            'AbortError',
          ),
        ),
      this.requestTimeoutMs,
    );
    try {
      // fetchWithTimeout logs error bodies before the caller can remove reflected credentials.
      const response = await fetch(url, {
        redirect: 'manual',
        headers: { 'X-API-KEY': this.apiKey, Accept: 'application/json' },
        signal: AbortSignal.any([deadline.signal, budgetSignal, ctx.signal]),
      });
      if (response.ok) return await response.text();

      // Keep status mapping and bounded capture. Never propagate raw response text or headers.
      const mapped = await httpErrorFromResponse(response, { service: 'Open States' });
      if (response.status >= 400 && response.status < 500) {
        detail = upstreamDetail(mapped.data?.['body'], this.apiKey);
      }
      const retryAfter = response.headers.get('retry-after');
      const { origin, search } = new URL(url);
      throw new McpError(
        mapped.code,
        `Fetch failed for ${origin}/…${search ? '?…' : ''}. Status: ${response.status}`,
        {
          status: response.status,
          statusCode: response.status,
          errorSource: 'FetchHttpError',
          ...(!reflectsCredential(response.statusText, this.apiKey) && {
            statusText: response.statusText,
          }),
          ...(mapped.data?.['retryable'] === false && { retryable: false }),
          ...(retryAfter && !reflectsCredential(retryAfter, this.apiKey) && { retryAfter }),
        },
      );
    } catch (err) {
      // Deadline first: when both have fired, the per-attempt ceiling is the tighter, more
      // specific fact about this request.
      const expiry = deadline.signal.aborted
        ? 'deadline'
        : budgetSignal.aborted
          ? 'budget'
          : undefined;
      ctx.signal.throwIfAborted();
      if (expiry === undefined && !(err instanceof McpError)) {
        ctx.log.warning('Open States transport failure', { code: networkFailureCode(err) });
        throw serviceUnavailable(
          'Open States request failed before the response completed.',
          {},
          { cause: err },
        );
      }
      throw this.classifyUpstreamFailure(err, url, expiry, detail);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Re-stamps the upstream failures this service treats as deterministic so `withRetry` fails fast
   * instead of spending attempts — and shared-key budget — on requests that cannot succeed.
   *
   * - **Timeout.** One of this client's own clocks expiring (`expiry` — the arm that fires in
   *   practice, since upstream takes ~60s to answer `504` and the per-attempt deadline lands
   *   first) or an upstream status that maps to `Timeout` (`504`, `408`, `425`). Retrying any of
   *   them just pays the same wait again: whatever made the request exceed the ceiling — an
   *   over-broad query, a slow gateway — still holds on the next attempt, and the shared-key
   *   budget is spent for nothing. Both clocks carry the one `upstream_timeout` reason: the caller
   *   experiences them identically (the server gave up waiting) and acts on the same narrowing
   *   hint, so they differ only in the message's stated ceiling.
   * - **RateLimited.** The active key's cap. Open States names it in the 429 `detail`, which
   *   becomes the message, and the wait until its window rolls becomes `retryAfter` (see
   *   `rateLimitRetryAfter`). It stays `retryable: true` — the same call succeeds after that wait
   *   — and `isTransientWithinCall` keeps `withRetry` from spending it inside this call.
   * - **Rejected request.** Open States names the violated constraint in a `detail` field
   *   (`invalid page, must be in [1, 1]`); the classification is already right, so only the
   *   message is rewritten to carry it. The status keeps its own code, which is what lets a tool
   *   map a `NotFound` to its own declared reason.
   *
   * Everything else passes through with its default classification, so a genuinely transient
   * `502`/`503` still gets its retries.
   */
  private classifyUpstreamFailure(
    err: unknown,
    url: string,
    expiry: TimeoutSource | undefined,
    detail?: string,
  ): unknown {
    const mcpError = err instanceof McpError ? err : undefined;

    // Already normalized by an inner call — a mid-flight expiry classified in `fetchAttempt` and
    // rethrown unchanged by `withRetry`. Re-wrapping would restate the wrong ceiling.
    if (mcpError?.data?.['reason'] === 'upstream_timeout') return mcpError;

    const rawStatus = mcpError?.data?.['status'];
    const status = typeof rawStatus === 'number' ? rawStatus : undefined;

    if (expiry !== undefined || mcpError?.code === JsonRpcErrorCode.Timeout) {
      const cause =
        expiry === 'budget'
          ? `did not answer within ${this.totalRequestBudgetMs / 1000}s across all attempts`
          : status === undefined
            ? `did not respond within ${this.requestTimeoutMs / 1000}s`
            : `returned HTTP ${status}`;
      return timeout(
        // States only what was observed. Query breadth is the usual cause but not a fact this
        // client can establish — upstream is also slow for well-scoped queries at times — so the
        // narrowing advice belongs in the recovery hint, not in an assertion about the query.
        `Open States ${cause}.`,
        {
          url: redactedUrl(url),
          ...(status === undefined ? {} : { status }),
          reason: 'upstream_timeout',
          retryable: false,
        },
        { cause: err },
      );
    }

    if (mcpError?.code === JsonRpcErrorCode.RateLimited) {
      // The transport's raw `Retry-After` string is replaced by the parsed seconds, or dropped
      // when it does not parse, so `retryAfter` is only ever a number the caller can wait on.
      const { retryAfter: header, ...data } = mcpError.data ?? {};
      const retryAfter = rateLimitRetryAfter(header, detail);
      const owner = "this server's API key";
      // The declared recovery only applies when the caller has a wait time.
      return rateLimited(
        detail === undefined
          ? `Open States rate-limited ${owner} (HTTP 429).`
          : `Open States rate-limited ${owner}: ${asSentence(detail)}`,
        {
          ...data,
          url: redactedUrl(url),
          reason: 'rate_limited',
          retryable: true,
          ...(retryAfter === undefined
            ? {
                recovery: {
                  hint: 'The reset time is unknown. Check the active key’s quota before retrying.',
                },
              }
            : { retryAfter }),
        },
        { cause: mcpError },
      );
    }

    // The default message is the transport's ("Fetch failed for <url>. Status: 404"), which reads
    // like the endpoint is missing. Swap in what Open States actually said. Scoped to 4xx: a 5xx
    // body is a gateway page with nothing to name, and rewriting it would only hide the status.
    if (mcpError && detail !== undefined) {
      return new McpError(
        mcpError.code,
        `Open States rejected the request: ${asSentence(detail)}`,
        { ...mcpError.data, url: redactedUrl(url) },
        { cause: mcpError },
      );
    }

    return err;
  }

  /**
   * Fail-fast budget guard over the shared-key `RateLimiter`. Its rejection carries the same
   * `rate_limited` contract as an Open States 429 — `retryable: true`, with `retryAfter` set to the
   * seconds until the limiter's window frees a slot — and keeps its own self-imposed-cap message.
   * `isTransientWithinCall` is what keeps `withRetry` from retrying it within the call.
   */
  private checkRateBudget(): void {
    try {
      this.rateLimiter.check(RATE_LIMIT_KEY);
    } catch (err) {
      if (err instanceof McpError && err.code === JsonRpcErrorCode.RateLimited) {
        throw rateLimited(
          err.message,
          {
            ...err.data,
            reason: 'rate_limited',
            retryable: true,
            retryAfter: err.data?.['waitTimeSeconds'],
          },
          { cause: err },
        );
      }
      throw err;
    }
  }

  // --- Bills ---

  searchBills(params: BillSearchParams, ctx: Context): Promise<BillListResponse> {
    const queryParams: Record<string, unknown> = {
      jurisdiction: params.jurisdiction,
      q: params.q,
      session: params.session,
      identifier: params.identifier,
      chamber: params.chamber,
      classification: params.classification,
      subject: params.subject,
      sponsor: params.sponsor,
      sponsor_classification: params.sponsor_classification,
      sort: params.sort,
      action_since: params.action_since,
      updated_since: params.updated_since,
      created_since: params.created_since,
      include: params.include,
      page: params.page ?? 1,
      per_page: params.per_page ?? 10,
    };
    const url = this.buildUrl('/bills', queryParams);
    ctx.log.debug('Searching bills', {
      jurisdiction: params.jurisdiction,
      q: params.q,
      session: params.session,
      page: params.page ?? 1,
    });
    return this.fetchJson<BillListResponse>(url, ctx);
  }

  /** Rejects with `ValidationError`, before any request, when a part is not a route segment. */
  getBillByPath(
    jurisdiction: string,
    session: string,
    billId: string,
    include: string[] | undefined,
    ctx: Context,
  ): Promise<Bill> {
    const segments = [normalizeJurisdiction(jurisdiction), session, billId];
    ctx.log.debug('Fetching bill by path', { jurisdiction, session, billId });
    return this.fetchDetail<Bill>(
      'bills',
      segments,
      `Bill path ${JSON.stringify(segments.join('/'))} is not a bill route. Pass the jurisdiction, session, and bill identifier of a bill exactly as a bill search returns them.`,
      include,
      ctx,
    );
  }

  /**
   * `openstatesId` is either `ocd-bill/<uuid>` or `<jurisdiction>/<session>/<bill_id>`; both are
   * `/`-separated routes under `/bills/`. Rejects with `ValidationError`, before any request,
   * when a segment is not a route segment.
   */
  getBillById(openstatesId: string, include: string[] | undefined, ctx: Context): Promise<Bill> {
    const segments = openstatesId.split('/');
    if (segments.length === 3 && segments[0]) segments[0] = normalizeJurisdiction(segments[0]);
    ctx.log.debug('Fetching bill by ID', { openstatesId });
    return this.fetchDetail<Bill>(
      'bills',
      segments,
      `Bill ID ${JSON.stringify(openstatesId)} is not a bill route. Pass the id of a bill exactly as a bill search returns it.`,
      include,
      ctx,
    );
  }

  /**
   * One `/<collection>/…` detail route — the only way a caller-supplied value enters a request
   * path. Each segment is percent-encoded on its own, so a character with URL meaning (`?`, `#`,
   * `%`, and `/` inside a single-id route) stays inside its segment rather than starting a query,
   * fragment, or new segment, while the `/` separators keep the route's shape. A segment
   * `isRouteSegment` refuses rejects the call with `rejection` as the message, before any request.
   */
  private fetchDetail<T>(
    collection: 'bills' | 'committees' | 'events' | 'jurisdictions',
    segments: string[],
    rejection: string,
    include: string[] | undefined,
    ctx: Context,
    diagnostic?: Diagnostic,
  ): Promise<T> {
    if (!segments.every(isRouteSegment)) return Promise.reject(validationError(rejection));
    const url = this.buildUrl(`/${collection}/${segments.map(encodeURIComponent).join('/')}`, {
      include,
    });
    return this.fetchJson<T>(url, ctx, diagnostic);
  }

  // --- People ---

  /**
   * Upstream's `org_classification=legislature` filter matches only roles classified
   * `legislature` itself, and which members carry that depends on the body's shape. In a
   * bicameral jurisdiction every member sits in a chamber (`upper` or `lower`), so the filter
   * matches nobody there; in a unicameral one (Nebraska, the DC Council — Open States also models
   * Guam and the US Virgin Islands this way) there is no chamber and every member's role is
   * `legislature`. The legislature is therefore resolved here as the union of all three; every
   * other classification passes through as a single upstream query unless matching names.
   */
  searchPeople(params: PeopleSearchParams, ctx: Context): Promise<PersonListResponse> {
    if (!params.name && params.org_classification !== 'legislature')
      return this.fetchPeoplePage(params, ctx);
    return withRequestDeadline(ctx, this.callDeadlineMs, (bounded) => {
      const fetchPage = (query: PeopleSearchParams) => this.fetchPeoplePage(query, bounded);
      const serve = (query: PeopleSearchParams) =>
        query.org_classification === 'legislature'
          ? this.searchLegislature(query, bounded)
          : fetchPage(query);
      return params.name ? peopleByName(params, params.name, fetchPage, serve) : serve(params);
    });
  }

  /** One upstream `/people` page, normalized. */
  private async fetchPeoplePage(
    params: PeopleSearchParams,
    ctx: Context,
  ): Promise<PersonListResponse> {
    const queryParams: Record<string, unknown> = {
      jurisdiction: params.jurisdiction,
      // `buildUrl` appends one pair per array entry, which is the repeatable form `/people?id=`
      // requires — the endpoint matches nothing for a comma-joined list.
      id: params.id,
      name: params.name,
      org_classification: params.org_classification,
      district: params.district,
      include: params.include,
      page: params.page ?? 1,
      per_page: params.per_page ?? 10,
    };
    const url = this.buildUrl('/people', queryParams);
    ctx.log.debug('Searching people', {
      jurisdiction: params.jurisdiction,
      idCount: params.id?.length,
      org_classification: params.org_classification,
      page: params.page ?? 1,
    });
    const raw = await this.fetchJson<{
      results: RawPerson[];
      pagination: PersonListResponse['pagination'];
    }>(url, ctx);
    return {
      results: raw.results.map(normalizePerson),
      pagination: raw.pagination,
    };
  }

  /**
   * Records `[start, start + count)` of one union arm, mapped onto the upstream's page-based
   * pagination. `head` is that arm's page 1 at the same `per_page`, reused whenever the range
   * reaches into it.
   *
   * Upstream 404s (`invalid page, must be in [1, N]`) for any page above an arm's `max_page`,
   * so the range is clamped to `head`'s `total_items` before any page number is derived —
   * every request this issues is inside the legal range by construction.
   */
  private async fetchArmRange(
    params: PeopleSearchParams,
    arm: LegislativeArm,
    head: PersonListResponse,
    start: number,
    count: number,
    ctx: Context,
  ): Promise<Person[]> {
    const { per_page: perPage, total_items: total } = head.pagination;
    const end = Math.min(start + count, total);
    if (end <= start) return [];

    const firstPage = Math.floor(start / perPage) + 1;
    const lastPage = Math.floor((end - 1) / perPage) + 1;
    const requests: Promise<PersonListResponse>[] = [];
    for (let page = firstPage; page <= lastPage; page++) {
      requests.push(
        page === 1
          ? Promise.resolve(head)
          : this.fetchPeoplePage(
              { ...params, org_classification: arm, page, per_page: perPage },
              ctx,
            ),
      );
    }
    const fetched = (await Promise.all(requests)).flatMap((res) => res.results);
    const firstIndex = (firstPage - 1) * perPage;
    return fetched.slice(start - firstIndex, end - firstIndex);
  }

  /**
   * The `legislature` union: every `upper` member, then every `lower` member, then every member
   * whose role is classified `legislature`, sliced to the caller's page. A person holds one
   * current role, so the arms never overlap.
   *
   * Page 1 of each arm is the only request that is legal before the arm's size is known, and it
   * doubles as the head of the union — so heads are fetched first, and their `total_items` bound
   * every page request that follows. The caller's window is then sliced out of the *merged* set:
   * once it runs past one arm, it reads into the next at the offset the merge has actually
   * reached. Threading the caller's offset into each arm query instead would skip that many
   * records in every arm and silently drop legislators.
   *
   * Within one jurisdiction a legislature is either chambered or not, so a scoped query asks for
   * the `legislature` arm only when both chambers come back empty: a bicameral jurisdiction costs
   * two calls for the first page and at most four for a deep one, as before, and a unicameral one
   * three and four. An unscoped query (an `id` lookup) can span both shapes, so it fetches all
   * three heads at once. Never a full drain of any arm.
   */
  private async searchLegislature(
    params: PeopleSearchParams,
    ctx: Context,
  ): Promise<PersonListResponse> {
    const perPage = params.per_page ?? 10;
    const page = params.page ?? 1;
    const offset = (page - 1) * perPage;
    const fetchHead = (arm: LegislativeArm) =>
      this.fetchPeoplePage({ ...params, org_classification: arm, page: 1, per_page: perPage }, ctx);

    const scoped = params.jurisdiction !== undefined;
    const [upperHead, lowerHead, unscopedHead] = await Promise.all([
      fetchHead('upper'),
      fetchHead('lower'),
      scoped ? undefined : fetchHead('legislature'),
    ]);
    const chambered = upperHead.pagination.total_items + lowerHead.pagination.total_items > 0;
    const legislatureHead =
      unscopedHead ?? (chambered ? undefined : await fetchHead('legislature'));

    const arms: [LegislativeArm, PersonListResponse][] = [
      ['upper', upperHead],
      ['lower', lowerHead],
    ];
    if (legislatureHead) arms.push(['legislature', legislatureHead]);
    const results: Person[] = [];
    let armStart = 0; // merged index of the current arm's first record
    for (const [arm, head] of arms) {
      results.push(
        ...(await this.fetchArmRange(
          params,
          arm,
          head,
          Math.max(0, offset - armStart),
          perPage - results.length,
          ctx,
        )),
      );
      armStart += head.pagination.total_items;
    }

    const totalItems = armStart;
    ctx.log.debug('Merged legislature union', {
      jurisdiction: params.jurisdiction,
      totals: Object.fromEntries(arms.map(([arm, head]) => [arm, head.pagination.total_items])),
      returned: results.length,
    });

    return {
      results,
      pagination: {
        page,
        per_page: perPage,
        max_page: Math.max(1, Math.ceil(totalItems / perPage)),
        total_items: totalItems,
      },
    };
  }

  getPeopleByGeo(
    lat: number,
    lng: number,
    include: string[] | undefined,
    ctx: Context,
  ): Promise<PersonListResponse> {
    const url = this.buildUrl('/people.geo', { lat, lng, include });
    ctx.log.debug('Fetching legislators by geo', { lat, lng });
    return withRequestDeadline(ctx, this.callDeadlineMs, async (bounded) => {
      const raw = await this.fetchJson<{ results: RawPerson[] }>(url, bounded);
      const initial = raw.results.map(normalizePerson);
      // people.geo counts the rows it returned and has no second page.
      const { results, truncated } =
        initial.length === 10
          ? await completeLocation(
              initial,
              ctx.signal,
              () => this.fetchJson(this.buildUrl('/divisions.geo', { lat, lng }), bounded),
              (query) => this.fetchPeoplePage({ ...query, include }, bounded),
            )
          : { results: initial, truncated: false };
      return {
        results,
        ...(truncated && { truncated }),
        pagination: { page: 1, per_page: results.length, max_page: 1, total_items: results.length },
      };
    });
  }

  // --- Committees ---

  searchCommittees(params: CommitteeSearchParams, ctx: Context): Promise<CommitteeListResponse> {
    const startedAtMs = performance.now();
    return withRequestDeadline(ctx, this.callDeadlineMs, async (bounded) => {
      const result = params.member_id
        ? await this.scanCommittees(params, params.member_id, bounded)
        : await this.fetchCommitteePage(params, bounded);
      if (!params.jurisdiction || !result.results.some((c) => c.parent_id)) return result;
      try {
        const { organizations } = await this.getJurisdiction(
          params.jurisdiction,
          ['organizations'],
          bounded,
          { startedAtMs },
        );
        if (!Array.isArray(organizations) || !organizations.length)
          return { ...result, chambersUnavailable: true };
        const chambers = new Map<string, NonNullable<Committee['chamber']>>();
        for (const org of organizations) {
          const classification = org?.classification;
          if (
            org?.id &&
            (classification === 'upper' ||
              classification === 'lower' ||
              classification === 'legislature')
          )
            chambers.set(org.id, classification);
        }
        if (!chambers.size) return { ...result, chambersUnavailable: true };
        for (const committee of result.results) {
          const chamber = committee.parent_id && chambers.get(committee.parent_id);
          if (chamber) committee.chamber = chamber;
        }
        return result;
      } catch (error) {
        ctx.signal.throwIfAborted();
        if (
          !(error instanceof McpError) ||
          !(
            error.code === JsonRpcErrorCode.Timeout ||
            error.code === JsonRpcErrorCode.ServiceUnavailable ||
            error.code === JsonRpcErrorCode.RateLimited ||
            error.code === JsonRpcErrorCode.NotFound ||
            Number(error.data?.['status']) >= 500
          )
        )
          throw error;
        return { ...result, chambersUnavailable: true };
      }
    });
  }

  /** Pages that disagree leave the cache, so a repeat of the call reads the rosters afresh. */
  private async scanCommittees(
    params: CommitteeSearchParams,
    ids: string[],
    ctx: Context,
  ): Promise<CommitteeListResponse> {
    const urls: string[] = [];
    try {
      return await scanCommitteeRosters(params, ids, (query) => {
        urls.push(this.committeesUrl(query));
        return this.fetchCommitteePage(query, ctx);
      });
    } catch (error) {
      if (error instanceof McpError && error.data?.['reason'] === 'incomplete_rosters')
        await Promise.all(urls.map(async (url) => ctx.state.delete(await cacheKeyForUrl(url))));
      throw error;
    }
  }

  private committeesUrl(params: CommitteeSearchParams): string {
    return this.buildUrl('/committees', {
      jurisdiction: params.jurisdiction,
      classification: params.classification,
      chamber: params.chamber,
      parent: params.parent,
      include: params.include,
      page: params.page ?? 1,
      per_page: params.per_page ?? 10,
    });
  }

  private async fetchCommitteePage(
    params: CommitteeSearchParams,
    ctx: Context,
  ): Promise<CommitteeListResponse> {
    const url = this.committeesUrl(params);
    ctx.log.debug('Searching committees', { jurisdiction: params.jurisdiction });
    const raw = await this.fetchJson<{
      results: Record<string, unknown>[];
      pagination: CommitteeListResponse['pagination'];
    }>(url, ctx);
    return {
      pagination: raw.pagination,
      results: raw.results.map((c) => {
        const memberships = Array.isArray(c['memberships'])
          ? (c['memberships'] as Record<string, unknown>[]).map(normalizeMembership)
          : undefined;
        return { ...c, memberships } as CommitteeListResponse['results'][number];
      }),
    };
  }

  /** Rejects with `ValidationError`, before any request, when the id is not a route segment. */
  async getCommittee(
    committeeId: string,
    include: string[] | undefined,
    ctx: Context,
  ): Promise<Committee> {
    ctx.log.debug('Fetching committee', { committeeId });
    const raw = await this.fetchDetail<Record<string, unknown>>(
      'committees',
      [committeeId],
      `Committee ID ${JSON.stringify(committeeId)} is not a committee route. Pass the id of a committee exactly as a committee search returns it.`,
      include,
      ctx,
    );
    const memberships = Array.isArray(raw['memberships'])
      ? (raw['memberships'] as Record<string, unknown>[]).map(normalizeMembership)
      : undefined;
    return { ...raw, memberships } as Committee;
  }

  // --- Events ---

  searchEvents(params: EventSearchParams, ctx: Context): Promise<EventListResponse> {
    const queryParams: Record<string, unknown> = {
      jurisdiction: params.jurisdiction,
      after: params.after,
      before: params.before,
      require_bills: params.require_bills ? 'true' : undefined,
      deleted: params.removed ? 'true' : undefined,
      include: params.include,
      page: params.page ?? 1,
      per_page: params.per_page ?? 10,
    };
    const url = this.buildUrl('/events', queryParams);
    ctx.log.debug('Searching events', { jurisdiction: params.jurisdiction });
    return this.fetchJson<EventListResponse>(url, ctx);
  }

  /** Rejects with `ValidationError`, before any request, when the id is not a route segment. */
  getEvent(eventId: string, include: string[] | undefined, ctx: Context): Promise<Event> {
    ctx.log.debug('Fetching event', { eventId });
    return this.fetchDetail<Event>(
      'events',
      [eventId],
      `Event ID ${JSON.stringify(eventId)} is not an event route. Pass the id of an event exactly as an event search returns it.`,
      include,
      ctx,
    );
  }

  // --- Jurisdictions ---

  /** One upstream `/jurisdictions` page, as-is. */
  private fetchJurisdictionsPage(
    params: JurisdictionListParams,
    page: number,
    perPage: number,
    ctx: Context,
  ): Promise<JurisdictionListResponse> {
    const url = this.buildUrl('/jurisdictions', {
      classification: params.classification ?? 'state',
      include: params.include,
      page,
      per_page: perPage,
    });
    ctx.log.debug('Listing jurisdictions', {
      classification: params.classification ?? 'state',
      page,
      per_page: perPage,
    });
    return this.fetchJson<JurisdictionListResponse>(url, ctx);
  }

  /**
   * The `classification=state` inventory (50 states + DC + 5 US territories = 56) has outgrown
   * the upstream `per_page` ceiling of 52 (HTTP 400 above it), so the advertised one-call
   * inventory no longer fits a single page. For the default full-inventory request — page 1,
   * whose complete set spans at most `MAX_JURISDICTION_MERGE_PAGES` pages — the remaining pages
   * are fetched and merged into one synthesized response, the same reassembly `searchLegislature`
   * does for the legislature union. Explicit deep paging (`page > 1`) and collections too large to
   * complete within the bound (e.g. municipalities) fall through to plain single-page pagination.
   */
  async listJurisdictions(
    params: JurisdictionListParams,
    ctx: Context,
  ): Promise<JurisdictionListResponse> {
    const perPage = params.per_page ?? 52;
    const page = params.page ?? 1;
    const head = await this.fetchJurisdictionsPage(params, page, perPage, ctx);

    const { total_items: total, max_page: maxPage } = head.pagination;
    if (page !== 1 || perPage !== 52 || maxPage <= 1 || maxPage > MAX_JURISDICTION_MERGE_PAGES) {
      return head;
    }

    const rest = await Promise.all(
      Array.from({ length: maxPage - 1 }, (_, i) =>
        this.fetchJurisdictionsPage(params, i + 2, perPage, ctx),
      ),
    );
    const results = [head, ...rest].flatMap((r) => r.results);
    ctx.log.debug('Merged jurisdiction inventory', {
      classification: params.classification ?? 'state',
      pages: maxPage,
      total,
      returned: results.length,
    });
    return {
      results,
      pagination: { page: 1, per_page: results.length, max_page: 1, total_items: total },
    };
  }

  /**
   * The id — an OCD jurisdiction ID, a state name, or an abbreviation — is one segment, its `/`
   * percent-encoded. Rejects with `ValidationError`, before any request, when it is not a route
   * segment.
   */
  getJurisdiction(
    jurisdictionId: string,
    include: string[] | undefined,
    ctx: Context,
    diagnostic?: Diagnostic,
  ): Promise<Jurisdiction> {
    ctx.log.debug('Fetching jurisdiction', { jurisdictionId });
    return this.fetchDetail<Jurisdiction>(
      'jurisdictions',
      [normalizeJurisdiction(jurisdictionId)],
      `Jurisdiction ID ${JSON.stringify(jurisdictionId)} is not a jurisdiction route. Pass a jurisdiction's id or name exactly as a jurisdiction listing returns it, or its two-letter abbreviation.`,
      include,
      ctx,
      diagnostic,
    );
  }
}

// --- Init/accessor pattern ---

let _service: OpenStatesApiService | undefined;

export function initOpenStatesApiService(
  appConfig: AppConfig,
  storage: StorageService,
  serverConfig: ServerConfig,
): void {
  _service = new OpenStatesApiService(appConfig, storage, serverConfig);
}

export function getOpenStatesApiService(): OpenStatesApiService {
  if (!_service) {
    throw new Error(
      'OpenStatesApiService not initialized — call initOpenStatesApiService() in setup()',
    );
  }
  return _service;
}

/**
 * Counterpart to `initOpenStatesApiService`, wired to `createApp({ teardown })`. Releases the
 * budget limiter's sweep timer and clears the singleton, so a shutdown followed by a fresh
 * `createApp` in the same process rebuilds the client from the new config rather than reusing a
 * client bound to the previous run's. Idempotent — a second call, or one before any init, is a
 * no-op.
 */
export function shutdownOpenStatesApiService(): void {
  _service?.dispose();
  _service = undefined;
}
