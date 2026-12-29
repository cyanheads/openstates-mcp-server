/**
 * @fileoverview Complete a full people.geo page with district and at-large records.
 * @module services/openstates/complete-location
 */
import { z } from '@cyanheads/mcp-ts-core';
import { jurisdictionName } from './jurisdiction-inventory.js';
import type { PeopleSearchParams, Person, PersonListResponse } from './types.js';

const geography = z.object({
  divisions: z
    .array(
      z.object({
        id: z.string().min(1),
        state: z.string().length(2),
        division_set: z.string(),
        name: z.string().min(1),
      }),
    )
    .min(1),
});

/** Extra lookups are best effort. Keep the original rows even when a division cannot be resolved. */
export async function completeLocation(
  initial: Person[],
  signal: AbortSignal,
  getDivisions: () => Promise<unknown>,
  fetchPage: (params: PeopleSearchParams) => Promise<PersonListResponse>,
): Promise<{ results: Person[]; truncated: boolean }> {
  const people = new Map(initial.map((p) => [p.id, p]));
  const partial = () => ({ results: [...people.values()], truncated: true });
  try {
    const parsed = geography.safeParse(await getDivisions());
    if (!parsed.success) return partial();
    const { divisions } = parsed.data;
    const [first] = divisions;
    if (!first) return partial();
    const state = first.state.toLowerCase();
    const name = jurisdictionName(state);
    if (!name) return partial();
    const parent = first.id.split('/').slice(0, 3).join('/');
    if (
      !['state', 'territory', 'district'].some(
        (kind) => parent === 'ocd-division/country:us/' + kind + ':' + state,
      )
    )
      return partial();
    const allowed = new Set([parent, parent + '/sldl:at-large', parent + '/sldu:at-large']);
    const local = new Set<string>();
    const federal = new Set<string>();
    for (const division of divisions) {
      if (!division.id.startsWith(parent + '/') || division.state.toLowerCase() !== state)
        return partial();
      if (division.division_set === 'cd')
        federal.add(division.name.replace(/^([A-Z]{2})-0([1-9])$/u, '$1-$2'));
      else if (division.division_set === 'sldl' || division.division_set === 'sldu')
        local.add(division.name);
      else continue;
      allowed.add(division.id);
    }
    let truncated = !local.size || !federal.size;
    local.add('At-Large');
    if (parent.includes('/state:')) federal.add(name);
    for (const [jurisdiction, districts] of [
      [state, local],
      ['us', federal],
    ] as const) {
      for (const district of districts) {
        let maxPage = 1;
        for (let page = 1; page <= maxPage; page++) {
          const response = await fetchPage({ jurisdiction, district, page, per_page: 50 });
          maxPage = response.pagination.max_page;
          if (!response.pagination.total_items && district !== 'At-Large') truncated = true;
          for (const person of response.results) {
            const role = person.current_role;
            if (!role?.division_id) {
              truncated = true;
              continue;
            }
            if (
              !['upper', 'lower', 'legislature'].includes(role.org_classification) ||
              !allowed.has(role.division_id)
            )
              continue;
            if (!people.has(person.id)) people.set(person.id, person);
          }
        }
      }
    }
    return { results: [...people.values()], truncated };
  } catch {
    // Any failure here, a malformed page included, leaves the first ten rows valid.
    signal.throwIfAborted();
    return partial();
  }
}
