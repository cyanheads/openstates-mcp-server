/** @fileoverview Inspect a staged session. */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { CanvasIdSchema } from '@cyanheads/mcp-ts-core/canvas';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describeSession, sessionTables } from '@/mcp-server/tools/session-tables.js';
import { getCanvas } from '@/services/canvas-accessor.js';

/** Discover available SQL tables before building a query. */
export const dataframeDescribe = tool('openstates_dataframe_describe', {
  title: 'Describe Session Tables',
  description:
    'List tables, column names and exact row counts for an openstates_load_session canvas before writing SQL with openstates_dataframe_query.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  input: z.object({
    canvas_id: CanvasIdSchema.describe('Canvas ID returned by openstates_load_session.'),
  }),
  output: z.object({ canvas_id: CanvasIdSchema, tables: sessionTables }),
  errors: [
    {
      reason: 'canvas_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'The canvas expired, was dropped or is unavailable to this caller.',
      recovery: 'Run openstates_load_session again and use the new canvas_id.',
      thrownBy: 'service',
    },
    {
      reason: 'canvas_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'No canvas service is configured.',
      recovery: 'Use openstates_search_bills or enable DuckDB on the server.',
      thrownBy: 'service',
    },
  ],
  async handler({ canvas_id }, ctx) {
    const instance = await getCanvas().acquire(canvas_id, ctx, { signal: ctx.signal });
    return { canvas_id, tables: await describeSession(instance, ctx.signal) };
  },
  format: (result) => [{ type: 'text', text: JSON.stringify(result) }],
});
