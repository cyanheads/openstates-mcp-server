/**
 * @fileoverview Resolve a bill ID or path and diagnose an unlisted session on a path 404.
 * @module mcp-server/tools/bill-lookup
 */
import { type Context, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { getOpenStatesApiService } from '@/services/openstates/openstates-service.js';

/**
 * The UUID half of an OCD bill ID, 8-4-4-4-12 hex. Fully anchored and fixed-width, and tested
 * only against a segment already checked to be 36 characters, so its cost is bounded regardless
 * of input size.
 */
const BILL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One unreadable identifier makes absence unknowable. Open States uses "" for undated sessions. */
const sessionInventory = z.object({
  legislative_sessions: z
    .array(
      z.object({
        identifier: z.string().refine((value) => value.length > 0 && value.trim() === value),
        start_date: z.union([z.iso.date(), z.literal('')]),
      }),
    )
    .min(1),
});

function sessionMismatch(
  jurisdiction: string,
  session: string,
  response: unknown,
): string | undefined {
  const inventory = sessionInventory.safeParse(response);
  if (!inventory.success) return;
  const sessions = inventory.data.legislative_sessions;
  if (sessions.some(({ identifier }) => identifier === session)) return;
  const available = sessions
    .sort((a, b) => b.start_date.localeCompare(a.start_date))
    .map(({ identifier }) => JSON.stringify(identifier));
  return `Session ${JSON.stringify(session)} is not listed for ${jurisdiction}. Available sessions: ${available.join(', ')}.`;
}

/**
 * The canonical form of a caller's `openstates_id`, or `undefined` when it cannot name a bill.
 *
 * The value resolves into a request path the way the service's URL builder resolves it — WHATWG
 * parsing strips tab/CR/LF, resolves dot segments, and splits off `?…` and `#…` — and the path is
 * percent-decoded once, as upstream decodes it before routing. Every form that reached a bill
 * before therefore still does. What remains must be one of the two bill-detail routes:
 * `ocd-bill/<uuid>` (case-insensitive, returned lowercase, since upstream's record lookup is
 * case-sensitive) or `<jurisdiction>/<session>/<bill_id>`, each with an optional trailing `/`.
 * Decoding can reintroduce `.`/`..` segments the URL parser never saw, so those are refused rather
 * than handed to the service to resolve.
 */
function canonicalBillId(openstatesId: string) {
  const pathname = URL.parse(`https://openstates.invalid/bills/${openstatesId}`)?.pathname;
  if (pathname === undefined) return;
  let path: string;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    return; // A malformed percent escape names no route.
  }
  if (!path.startsWith('/bills/')) return;
  const rest = path.slice('/bills/'.length);
  const segments = (rest.endsWith('/') ? rest.slice(0, -1) : rest).split('/');
  const [first = '', second = ''] = segments;
  const isOcdPrefix = first.toLowerCase() === 'ocd-bill';
  if (segments.length === 2 && isOcdPrefix && second.length === 36 && BILL_UUID.test(second)) {
    return { id: `ocd-bill/${second.toLowerCase()}`, path: undefined };
  }
  if (
    segments.length === 3 &&
    !isOcdPrefix &&
    segments.every((s) => s !== '' && s !== '.' && s !== '..')
  ) {
    return { id: segments.join('/'), path: { jurisdiction: first, session: second } };
  }
  return;
}

/** The bill ID takes precedence when a caller supplies both lookup forms. */
export const billLookup = z.object({
  openstates_id: z
    .string()
    .optional()
    .describe(
      'OCD bill ID from openstates_search_bills results: "ocd-bill/" followed by a UUID (e.g., "ocd-bill/4f255ccf-42a6-46ad-bbc6-0b027ebb15f2"). Preferred over the three-part path when available.',
    ),
  jurisdiction: z
    .string()
    .optional()
    .describe(
      'State name, abbreviation, or OCD-ID. Required when using path-based lookup with session + bill_id.',
    ),
  session: z
    .string()
    .optional()
    .describe('Session identifier. Required with jurisdiction + bill_id.'),
  bill_id: z
    .string()
    .optional()
    .describe(
      'Bill identifier as used by the legislature (e.g., "HB 1000", "SB 42"). Required with jurisdiction + session.',
    ),
});

type LookupReason = 'missing_lookup_params' | 'invalid_openstates_id' | 'not_found';

/** Only a path 404 can trigger an extra, budgeted session inventory lookup. */
export async function lookupBill(
  input: z.infer<typeof billLookup>,
  include: string[] | undefined,
  ctx: Context & { fail(reason: LookupReason, message: string): McpError },
) {
  // Blank means omitted, so a whitespace-only id falls through to the path triple.
  const rawId = input.openstates_id?.trim();
  const canonical = rawId ? canonicalBillId(rawId) : undefined;
  if (rawId && !canonical) {
    throw ctx.fail(
      'invalid_openstates_id',
      'The openstates_id value is not an Open States bill ID. Bill IDs are "ocd-bill/" followed by a UUID — copy one from an openstates_search_bills result.',
    );
  }

  const lookup = canonical
    ? ({ kind: 'id', ...canonical } as const)
    : input.jurisdiction && input.session && input.bill_id
      ? ({
          kind: 'path',
          path: { jurisdiction: input.jurisdiction, session: input.session },
          billId: input.bill_id,
        } as const)
      : undefined;

  if (!lookup) {
    throw ctx.fail(
      'missing_lookup_params',
      'Provide openstates_id OR jurisdiction + session + bill_id.',
    );
  }

  const svc = getOpenStatesApiService();

  const startedAtMs = performance.now();
  const bill = await (lookup.kind === 'id'
    ? svc.getBillById(lookup.id, include, ctx)
    : svc.getBillByPath(lookup.path.jurisdiction, lookup.path.session, lookup.billId, include, ctx)
  ).catch(async (err: unknown) => {
    if (!(err instanceof McpError) || err.code !== JsonRpcErrorCode.NotFound) throw err;
    if (lookup.path && err.data?.['status'] === 404) {
      const { jurisdiction, session } = lookup.path;
      ctx.signal.throwIfAborted();
      const inventory = await svc
        .getJurisdiction(jurisdiction, ['legislative_sessions'], ctx, { startedAtMs })
        .catch((failure: unknown) => {
          // An unavailable inventory cannot change what the original bill request established.
          if (!(failure instanceof McpError) || failure.code === JsonRpcErrorCode.RequestCancelled)
            throw failure;
        });
      ctx.signal.throwIfAborted();
      const mismatch = sessionMismatch(jurisdiction, session, inventory);
      if (mismatch) throw ctx.fail('not_found', mismatch);
    }
    const id =
      lookup.kind === 'id'
        ? lookup.id
        : `${lookup.path.jurisdiction}/${lookup.path.session}/${lookup.billId}`;
    throw ctx.fail('not_found', `Bill not found: ${id}`);
  });

  ctx.log.info('Fetched bill', { id: bill.id, identifier: bill.identifier });
  return bill;
}
