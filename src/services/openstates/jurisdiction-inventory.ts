/**
 * @fileoverview The 56 jurisdictions Open States covers, and the lookups over them.
 * @module services/openstates/jurisdiction-inventory
 *
 * Static data and pure predicates only — no HTTP, no service state. Kept out of
 * `openstates-service.ts` so a caller that needs the lookup does not pull in the API client.
 */

/** Display names from the state inventory, also used for US Senate district searches. */
const jurisdictions = new Map([
  ['al', 'Alabama'],
  ['ak', 'Alaska'],
  ['az', 'Arizona'],
  ['ar', 'Arkansas'],
  ['ca', 'California'],
  ['co', 'Colorado'],
  ['ct', 'Connecticut'],
  ['de', 'Delaware'],
  ['fl', 'Florida'],
  ['ga', 'Georgia'],
  ['hi', 'Hawaii'],
  ['id', 'Idaho'],
  ['il', 'Illinois'],
  ['in', 'Indiana'],
  ['ia', 'Iowa'],
  ['ks', 'Kansas'],
  ['ky', 'Kentucky'],
  ['la', 'Louisiana'],
  ['me', 'Maine'],
  ['md', 'Maryland'],
  ['ma', 'Massachusetts'],
  ['mi', 'Michigan'],
  ['mn', 'Minnesota'],
  ['ms', 'Mississippi'],
  ['mo', 'Missouri'],
  ['mt', 'Montana'],
  ['ne', 'Nebraska'],
  ['nv', 'Nevada'],
  ['nh', 'New Hampshire'],
  ['nj', 'New Jersey'],
  ['nm', 'New Mexico'],
  ['ny', 'New York'],
  ['nc', 'North Carolina'],
  ['nd', 'North Dakota'],
  ['oh', 'Ohio'],
  ['ok', 'Oklahoma'],
  ['or', 'Oregon'],
  ['pa', 'Pennsylvania'],
  ['ri', 'Rhode Island'],
  ['sc', 'South Carolina'],
  ['sd', 'South Dakota'],
  ['tn', 'Tennessee'],
  ['tx', 'Texas'],
  ['ut', 'Utah'],
  ['vt', 'Vermont'],
  ['va', 'Virginia'],
  ['wa', 'Washington'],
  ['wv', 'West Virginia'],
  ['wi', 'Wisconsin'],
  ['wy', 'Wyoming'],
  ['dc', 'District of Columbia'],
  ['as', 'American Samoa'],
  ['gu', 'Guam'],
  ['mp', 'Northern Mariana Islands'],
  ['pr', 'Puerto Rico'],
  ['vi', 'Virgin Islands'],
]);
const codes = new Map(Array.from(jurisdictions, ([code, name]) => [name.toLowerCase(), code]));
codes.set('united states virgin islands', 'vi');

/** The state or territory name associated with a two-letter abbreviation. */
export function jurisdictionName(abbr: string): string | undefined {
  return jurisdictions.get(abbr.toLowerCase());
}

/**
 * OCD jurisdiction ID for a covered jurisdiction. The middle segment differs by kind —
 * `state:wa`, `district:dc`, `territory:pr` — and the two-letter code is always the same
 * abbreviation the name map yields.
 */
const OCD_JURISDICTION_ID =
  /^ocd-jurisdiction\/country:us\/(?:state|district|territory):([a-z]{2})\/government$/;

/** Full names match case-sensitively upstream. Keep codes, OCD IDs and unknown values intact. */
export function normalizeJurisdiction(value: string): string {
  return codes.get(value.trim().toLowerCase()) ?? value;
}

/**
 * Whether a `jurisdiction` input names one of the 56 jurisdictions Open States covers, in any of
 * the three forms the tools accept: full display name, two-letter abbreviation, or OCD-ID.
 *
 * `/bills` answers an unrecognized jurisdiction with HTTP 200 and an empty result set — identical
 * to a well-formed query that genuinely matched nothing — so this local check is the only way to
 * tell a caller which of the two happened. It is deliberately a check and not a gate: a value it
 * rejects is still sent upstream unchanged, and the answer only ever shapes a recovery hint on an
 * already-empty result.
 */
export function isKnownJurisdiction(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  if (codes.has(normalized) || jurisdictions.has(normalized)) return true;
  const abbr = OCD_JURISDICTION_ID.exec(normalized)?.[1];
  return abbr !== undefined && jurisdictions.has(abbr);
}
