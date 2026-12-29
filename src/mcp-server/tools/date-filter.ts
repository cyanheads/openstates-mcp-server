/**
 * @fileoverview Translate ISO filter values into the two Open States comparison formats.
 * @module mcp-server/tools/date-filter
 */
import { z } from '@cyanheads/mcp-ts-core';
import { validationError } from '@cyanheads/mcp-ts-core/errors';

/** Keep the published pattern. Calendar validity and UTC conversion are checked at dispatch. */
export const dateFilter = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}(T[\d:.Z+-]+)?$/,
    'Must be an ISO 8601 date or datetime (e.g., "2025-01-01" or "2025-01-01T00:00:00Z").',
  )
  .optional();

const day = z.iso.date();
const clock =
  /^([01]\d|2[0-3])(?:(:?)([0-5]\d)(?:\2([0-5]\d))?)?(\.\d+)?(?:Z|([+-])([01]\d|2[0-3])(?::?([0-5]\d))?)?$/;

type DateField = 'action_since' | 'updated_since' | 'created_since' | 'after' | 'before';

/** Action dates are local calendar days. For instants, interpret a missing offset as UTC. */
export function wireDate(field: DateField, value: string | undefined): string | undefined {
  if (value === undefined) return;
  const invalid = () =>
    validationError(
      `Invalid ${field}. Supply a real calendar date or ISO 8601 timestamp with a valid time and UTC offset.`,
    );
  const date = value.slice(0, 10);
  if (date.startsWith('0000') || !day.safeParse(date).success) throw invalid();
  if (value.length === 10) return date;
  const match = clock.exec(value.slice(11));
  if (!match) throw invalid();
  if (field === 'action_since') return date;
  const [
    ,
    hour,
    ,
    minute = '00',
    second = '00',
    fraction = '',
    sign = '+',
    hours = '00',
    minutes = '00',
  ] = match;
  const timestamp = new Date(`${date}T${hour}:${minute}:${second}${sign}${hours}:${minutes}`);
  if (
    !Number.isFinite(timestamp.getTime()) ||
    timestamp.getUTCFullYear() < 1 ||
    timestamp.getUTCFullYear() > 9999
  )
    throw invalid();
  // Date keeps only milliseconds. Python before 3.11 parses exactly three or six fraction digits.
  const micros = fraction ? fraction.slice(0, 7).padEnd(7, '0') : '';
  return `${timestamp.toISOString().slice(0, 19)}${micros}+00:00`;
}
