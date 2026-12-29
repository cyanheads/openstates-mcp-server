/** @fileoverview Shared schema for a session inventory at load and describe time. */
import { z } from '@cyanheads/mcp-ts-core';
import type { CanvasInstance } from '@cyanheads/mcp-ts-core/canvas';

/** Session CSV columns retain their original spelling and text values. */
export const sessionTables = z
  .array(
    z
      .object({
        name: z.string().describe('SQL table name.'),
        columns: z.array(z.string()).describe('Column names in source order. Values are VARCHAR.'),
        row_count: z.int().nonnegative().describe('Rows loaded from the source.'),
      })
      .describe('One staged CSV table.'),
  )
  .describe('Available session tables and current roster, if loaded.');

/** Read the inventory from the staged tables so subsequent descriptions match. */
export async function describeSession(instance: CanvasInstance, signal: AbortSignal) {
  const tables = await instance.describe({ signal });
  return tables.map(({ name, columns, rowCount }) => ({
    name,
    columns: columns.map((column) => column.name),
    row_count: rowCount,
  }));
}
