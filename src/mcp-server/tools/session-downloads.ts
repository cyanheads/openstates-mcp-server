/**
 * @fileoverview Session archive metadata shared by jurisdiction list and detail.
 * @module mcp-server/tools/session-downloads
 */
import { z } from '@cyanheads/mcp-ts-core';
import { escapeMarkdownInline, markdownLink } from '@cyanheads/mcp-ts-core/utils';

/** Only exports listed for this session are discoverable. */
export const sessionDownloads = z
  .array(
    z
      .object({
        data_type: z.string().describe('Export format, e.g. csv.'),
        url: z.string().describe('Bulk download URL.'),
        updated_at: z.string().describe('Export update timestamp. The snapshot may lag the API.'),
      })
      .describe('Published session export.'),
  )
  .optional()
  .describe('Bulk exports when available.');

/** Render a nested list under the corresponding session. */
export function downloadLines(downloads: z.infer<typeof sessionDownloads>) {
  return (
    downloads?.map(
      (d) =>
        `  - ${escapeMarkdownInline(d.data_type)} ${markdownLink(d.url, d.url)} — updated ${escapeMarkdownInline(d.updated_at)}`,
    ) ?? []
  );
}
