/**
 * @fileoverview Normalize shorthand for an Open States include list before enum validation.
 * @module mcp-server/tools/include
 */
import { z } from '@cyanheads/mcp-ts-core';

/** The framework repairs JSON strings here, but not a lone string at a field with a transform. */
export function includeList<T extends z.ZodType<string>>(option: T) {
  return z
    .preprocess((value) => {
      if (typeof value !== 'string' || value.trimStart().startsWith('[')) return value;
      return value
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
    }, z.array(option))
    .optional();
}
