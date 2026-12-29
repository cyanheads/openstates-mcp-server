/** @fileoverview Read-only SQL across one legislative session. */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { CanvasIdSchema } from '@cyanheads/mcp-ts-core/canvas';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { getCanvas } from '@/services/canvas-accessor.js';

/** Expose the provider's guarded query path without table registration. */
export const dataframeQuery = tool('openstates_dataframe_query', {
  title: 'Query Session Tables',
  description:
    'Run one read-only DuckDB SELECT on a canvas from openstates_load_session. Discover tables with openstates_dataframe_describe. All CSV columns are text and a blank cell is NULL. Quote "primary" in SQL and use LEFT JOIN people p ON p.id = s.person_id to retain unmatched bill_sponsorships s. If truncated, page with a deterministic ORDER BY, LIMIT and OFFSET.',
  annotations: { readOnlyHint: true, idempotentHint: false, openWorldHint: false },
  input: z.object({
    canvas_id: CanvasIdSchema.describe('Canvas ID returned by openstates_load_session.'),
    sql: z
      .string()
      .trim()
      .min(1)
      .describe('Read-only SELECT over loaded tables. Give repeated columns distinct aliases.'),
  }),
  output: z.object({
    canvas_id: CanvasIdSchema,
    columns: z
      .array(z.string())
      .describe('Projected names in SQL order, even for an empty result.'),
    rows: z
      .array(z.record(z.string(), z.unknown()))
      .describe('Result rows. BIGINT values, including counts, are strings.'),
    row_count: z.int().nonnegative().describe('Rows returned on this page.'),
    truncated: z.boolean().describe('True when the server row limit excluded additional rows.'),
  }),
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
    {
      reason: 'missing_table',
      code: JsonRpcErrorCode.NotFound,
      when: 'A referenced table is absent from this session.',
      recovery: 'Check available table names with openstates_dataframe_describe.',
      thrownBy: 'service',
    },
  ],
  async handler({ canvas_id, sql }, ctx) {
    const instance = await getCanvas().acquire(canvas_id, ctx, { signal: ctx.signal });
    const { columns, rows, rowCount, truncated } = await instance.query(sql, {
      signal: ctx.signal,
      denySystemCatalogs: true,
    });
    return { canvas_id, columns, rows, row_count: rowCount, truncated: truncated ?? false };
  },
  format: (result) => [{ type: 'text', text: JSON.stringify(result) }],
});
