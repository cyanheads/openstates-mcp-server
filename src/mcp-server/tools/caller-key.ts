/**
 * @fileoverview Optional per-call Open States credential for tool inputs.
 * @module mcp-server/tools/caller-key
 */

import { z } from '@cyanheads/mcp-ts-core';

/** Validate before trimming so a trailing line break cannot pass as header whitespace. */
export const openstatesApiKey = z
  .string()
  .refine((value) => !/[^\t\x20-\x7e]/u.test(value), 'Use a single-line ASCII Open States API key.')
  .optional()
  .describe(
    'Your Open States API key for this call. Omit or leave blank to use the server key. Use only with trusted clients and servers. Clients may retain arguments and the configured API endpoint receives the key.',
  );
