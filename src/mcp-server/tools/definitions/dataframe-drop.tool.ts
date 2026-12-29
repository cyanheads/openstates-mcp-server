/** @fileoverview Opt-in destruction of a session canvas. */
import { disabledTool, tool, z } from '@cyanheads/mcp-ts-core';
import { CanvasIdSchema } from '@cyanheads/mcp-ts-core/canvas';
import { parseEnvConfig } from '@cyanheads/mcp-ts-core/config';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { getCanvas } from '@/services/canvas-accessor.js';

const definition = tool('openstates_dataframe_drop', {
  title: 'Drop Session Canvas',
  description:
    'Permanently release one session canvas and all of its staged tables. Its canvas_id stops working immediately. Open States source data is unchanged.',
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: false,
  },
  input: z.object({
    canvas_id: CanvasIdSchema.describe('Canvas ID returned by openstates_load_session to release.'),
  }),
  output: z.object({
    canvas_id: CanvasIdSchema,
    dropped: z.boolean().describe('True when the canvas was released.'),
  }),
  errors: [
    {
      reason: 'canvas_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'The canvas expired, was dropped or is unavailable to this caller.',
      recovery: 'There is nothing left to remove for this canvas_id.',
    },
    {
      reason: 'canvas_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'No canvas service is configured.',
      recovery: 'Use a server with session analytics enabled.',
      thrownBy: 'service',
    },
  ],
  async handler({ canvas_id }, ctx) {
    ctx.signal.throwIfAborted();
    const dropped = await getCanvas().drop(canvas_id, ctx);
    if (!dropped) throw ctx.fail('canvas_not_found', 'No matching session canvas.');
    return { canvas_id, dropped };
  },
  format: (result) => [{ type: 'text', text: JSON.stringify(result) }],
});

const { enableDrop } = parseEnvConfig(z.object({ enableDrop: z.stringbool().default(false) }), {
  enableDrop: 'OPENSTATES_ENABLE_DATAFRAME_DROP',
});

/** Keep destruction off the callable surface unless explicitly enabled. */
export const dataframeDrop = enableDrop
  ? definition
  : disabledTool(definition, {
      reason: 'Session canvas removal is disabled.',
      hint: 'OPENSTATES_ENABLE_DATAFRAME_DROP=true',
    });
