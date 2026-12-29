/** @fileoverview Load one published Open States session for SQL. */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { CanvasIdSchema } from '@cyanheads/mcp-ts-core/canvas';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { scopeString } from '@/mcp-server/tools/scope-string.js';
import { describeSession, sessionTables } from '@/mcp-server/tools/session-tables.js';
import { getCanvas } from '@/services/canvas-accessor.js';
import { getOpenStatesApiService } from '@/services/openstates/openstates-service.js';
import { sessionExport } from '@/services/session-archive.js';
import { loadSharedSession } from '@/services/session-loads.js';

/** Reply before the 60 seconds after which MCP clients commonly stop waiting. */
const patienceMs = 45_000;

/** Publish the ID only after the entire archive has been committed. */
export const loadSession = tool('openstates_load_session', {
  title: 'Load Legislative Session',
  description:
    'Load a legislative session CSV snapshot for SQL with openstates_dataframe_query. Use openstates_get_jurisdiction with legislative_sessions to find an exact session identifier. A large session can take more than one call. While status is "loading", repeat the same call until it is "ready" and carries a canvas_id. Loading the same snapshot again returns the same canvas while it lasts. The snapshot can lag the API. The optional people table describes current membership only. Use openstates_search_bills for live records.',
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
  },
  input: z.object({
    jurisdiction: z
      .string()
      .trim()
      .min(1)
      .describe('State name, abbreviation or OCD jurisdiction ID.'),
    session: scopeString.describe(
      'Exact session identifier, including case, for example 2025A for Colorado.',
    ),
  }),
  output: z.object({
    status: z
      .enum(['ready', 'loading'])
      .describe(
        '"ready" once every available table is loaded. "loading" while the import continues on the server. Repeat the same call to get the canvas_id.',
      ),
    canvas_id: CanvasIdSchema.optional().describe(
      'Session canvas for openstates_dataframe_query and openstates_dataframe_describe. Absent while loading.',
    ),
    jurisdiction: z.string().describe('Jurisdiction abbreviation.'),
    session: z.string().describe('Exact session identifier.'),
    updated_at: z.string().describe('Archive update timestamp reported by Open States.'),
    tables: sessionTables.optional(),
    missing_tables: z
      .array(z.string())
      .optional()
      .describe('Known source tables that were unavailable for this load. Absent while loading.'),
    notices: z
      .array(z.string())
      .describe('Loading progress, snapshot and roster coverage caveats.'),
  }),
  errors: [
    {
      reason: 'session_export_missing',
      code: JsonRpcErrorCode.NotFound,
      when: 'The selected session has no CSV download.',
      recovery:
        'Check the session identifier with openstates_get_jurisdiction or use openstates_search_bills.',
      thrownBy: 'service',
    },
    {
      reason: 'invalid_archive',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The published export or metadata is unusable or exceeds import limits.',
      recovery: 'Use openstates_search_bills for records from this session.',
      thrownBy: 'service',
    },
    {
      reason: 'download_failed',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The export could not be downloaded.',
      recovery: 'Retry later or use openstates_search_bills for individual records.',
      thrownBy: 'service',
    },
    {
      reason: 'canvas_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The server lacks a working DuckDB provider.',
      recovery: 'Use openstates_search_bills or enable DuckDB on the server.',
      thrownBy: 'service',
    },
    {
      reason: 'canvas_capacity_exhausted',
      code: JsonRpcErrorCode.RateLimited,
      when: 'The active canvas limit has been reached.',
      recovery: 'Wait for a canvas to expire or use openstates_dataframe_drop if enabled.',
      retryable: true,
      thrownBy: 'service',
    },
    {
      reason: 'upstream_timeout',
      code: JsonRpcErrorCode.Timeout,
      when: 'The session load exceeded its deadline.',
      recovery: 'Retry later or use openstates_search_bills with a narrower scope.',
    },
    {
      reason: 'rate_limited',
      code: JsonRpcErrorCode.RateLimited,
      when: 'The Open States API quota was reached.',
      recovery: 'Wait for the quota to reset before retrying.',
      retryable: true,
      thrownBy: 'service',
    },
    {
      reason: 'not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'The jurisdiction was not found.',
      recovery: 'Use openstates_list_jurisdictions to find a valid jurisdiction.',
    },
  ],
  async handler({ jurisdiction, session }, ctx) {
    const canvas = getCanvas();
    const patience = new AbortController();
    const timer = setTimeout(
      () => patience.abort(new DOMException('The wait for this session ended.', 'TimeoutError')),
      patienceMs,
    );
    const signal = AbortSignal.any([ctx.signal, patience.signal]);
    try {
      const payload = await getOpenStatesApiService().getJurisdiction(
        jurisdiction,
        ['legislative_sessions'],
        { ...ctx, signal },
      );
      const source = sessionExport(payload, session);
      const snapshot = { jurisdiction: source.code, session, updated_at: source.updated_at };
      const loaded = await loadSharedSession(canvas, source, ctx, patience.signal);
      if (!loaded)
        return {
          status: 'loading' as const,
          ...snapshot,
          notices: [
            'This session is still loading. Repeat the same openstates_load_session call to get its canvas_id.',
          ],
        };
      const { canvasId, ...coverage } = loaded;
      const instance = await canvas.acquire(canvasId, ctx, { signal: ctx.signal });
      return {
        status: 'ready' as const,
        canvas_id: canvasId,
        ...snapshot,
        tables: await describeSession(instance, ctx.signal),
        ...coverage,
      };
    } catch (error) {
      ctx.signal.throwIfAborted();
      if (error instanceof DOMException && error.name === 'TimeoutError')
        throw ctx.fail('upstream_timeout', 'The session load deadline elapsed.');
      if (error instanceof McpError) {
        if (error.code === JsonRpcErrorCode.ConfigurationError)
          throw ctx.fail('canvas_unavailable', 'The DuckDB canvas engine is unavailable.');
        if (error.code === JsonRpcErrorCode.NotFound && !error.data?.reason)
          throw ctx.fail('not_found', 'Unknown jurisdiction.');
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  },
  format: (result) => [{ type: 'text', text: JSON.stringify(result) }],
});
