/**
 * @fileoverview Scope values must identify something before a search can run.
 * @module mcp-server/tools/scope-string
 */
import { z } from '@cyanheads/mcp-ts-core';

/** Preserve literal query whitespace. The framework may omit an empty optional field. */
export const scopeString = z
  .string()
  .min(1)
  .refine((value) => value === '' || value.trim() !== '', 'Provide a nonblank value.');
