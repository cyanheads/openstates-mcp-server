/**
 * @fileoverview Open States v3 uses different rules for q routing and identifier normalization.
 * @module mcp-server/tools/bill-number
 */

// Python's str.isspace includes four information separators in addition to Unicode White_Space.
const separators = '\u001c\u001d\u001e\u001f';
const billPrefix = new RegExp(
  String.raw`^[\p{L}\p{N}_]{1,3}[\p{White_Space}${separators}]*\p{Nd}`,
  'u',
);

/**
 * Mirror api/bills.py's Python prefix check, then bypass it for longer text queries. Iowa draft
 * bills are numbered with four digits and two letters (1415XD).
 */
export function billQuery(q: string | undefined) {
  if (!q || !billPrefix.test(q)) {
    return { wire: q, number: false };
  }
  const number = /^(?:[a-z]+\s*\d[\da-z-]*|\d+-\d+|\d{4}[a-z]{2})$/i.test(q.trimEnd());
  return { wire: number ? q : ` ${q}`, number };
}

/**
 * Match openstates.utils.transformers.fix_bill_id, which rewrites only the first
 * number. Locate it before scanning back for the prefix to avoid repeated searches.
 */
export function normalizedIdentifier(value: string): string {
  const upper = value.toUpperCase();
  const resolution = /^(SJR|HJR)\s*([A-Z]+)\s*$/.exec(upper);
  if (resolution) return `${resolution[1]} ${resolution[2]}`;
  const start = upper.search(/[-\p{Nd}]/u);
  if (start < 0) return upper.trim();
  const prefix = upper.slice(0, start).trimEnd();
  const suffix = upper.slice(start).replace(/^0+(?=[-\p{Nd}])/u, '');
  return `${prefix} ${suffix}`.trim();
}
