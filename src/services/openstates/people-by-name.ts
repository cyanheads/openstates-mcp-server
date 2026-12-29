/**
 * @fileoverview Match primary and alternate names before paging distinct people.
 * @module services/openstates/people-by-name
 */
import type { PeopleSearchParams, Person, PersonListResponse } from './types.js';

function fold(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[‘’ʼʻ´]/gu, "'")
    .replace(/[“”]/gu, '"')
    .replace(/\p{Dash}/gu, '-')
    .replace(/\s/gu, ' ')
    .toLowerCase();
}

/** Open States surrounds the query with % and passes it to LIKE verbatim. */
function literal(name: string): string {
  return name.replace(/[\\%_]/gu, '\\$&');
}

/**
 * A short name expands to a pattern that matches most of a large roster, and every alternate name
 * adds a row. A set past this many pages is never read in full: the free tier serves ten requests
 * a minute.
 */
const MAX_PAGES = 5;

/**
 * A join can count a person's aliases separately while returning just one person on a page, so the
 * whole set is read before counting. When even the typed name matches too many pages, `serve`
 * answers with the caller's own page of the upstream search.
 */
export async function peopleByName(
  params: PeopleSearchParams,
  name: string,
  fetchPage: (query: PeopleSearchParams) => Promise<PersonListResponse>,
  serve: (query: PeopleSearchParams) => Promise<PersonListResponse>,
): Promise<PersonListResponse> {
  const needle = fold(name);
  const typed = name.normalize('NFC');
  const expanded = literal(typed).replace(/[aceinosuy\s'"\P{ASCII}]/giu, '_');
  const allWildcards = !needle || /^_*$/u.test(expanded);
  let limited = allWildcards;
  let unread = false;
  const exact = typed.toLowerCase();
  const requested = new Set(params.include);
  const keepAliases = requested.has('other_names');
  const include = [...requested.add('other_names')];
  const matches = new Map<string, Person>();
  let normalized = false;
  async function readArm(arm: PeopleSearchParams['org_classification']): Promise<boolean> {
    let maxPage = 1;
    let hadCandidates = false;
    for (let page = 1; page <= maxPage; page++) {
      const response = await fetchPage({
        ...params,
        org_classification: arm,
        name: limited ? literal(typed) : expanded,
        include,
        page,
        per_page: 50,
      });
      maxPage = response.pagination.max_page;
      if (maxPage > MAX_PAGES) {
        unread = limited;
        limited = true;
        if (!unread) await readArm(arm);
        return true;
      }
      hadCandidates ||= response.results.length > 0;
      for (const person of response.results) {
        if (matches.has(person.id)) continue;
        const names = [person.name, ...(person.other_names ?? []).map((n) => n.name)];
        if (!names.some((n) => n.toLowerCase().includes(exact))) {
          if (limited || !names.some((n) => fold(n).includes(needle))) continue;
          normalized = true;
        }
        if (!keepAliases) delete person.other_names;
        matches.set(person.id, person);
      }
    }
    return hadCandidates;
  }
  if (params.org_classification === 'legislature') {
    const upper = await readArm('upper');
    const lower = !unread && (await readArm('lower'));
    if (!unread && (!params.jurisdiction || (!upper && !lower))) await readArm('legislature');
  } else await readArm(params.org_classification);
  if (unread) {
    return {
      ...(await serve({ ...params, name: literal(typed) })),
      nameNotice:
        'Searched as typed because this name matches too many records to read in full. Accents and punctuation must match. Totals count alternate names, so a person can repeat across pages. A longer name gives exact totals.',
    };
  }
  const page = params.page ?? 1;
  const perPage = params.per_page ?? 10;
  const offset = (page - 1) * perPage;
  const results = [...matches.values()];
  return {
    results: results.slice(offset, offset + perPage),
    pagination: {
      page,
      per_page: perPage,
      total_items: matches.size,
      max_page: Math.max(1, Math.ceil(matches.size / perPage)),
    },
    ...(limited
      ? {
          nameNotice: `Searched as typed because expanding this name would ${allWildcards ? 'leave no literal characters' : 'match too many records'}. Accents and punctuation must match.`,
        }
      : normalized
        ? { nameNotice: 'Some matches use accent or punctuation variants of the supplied name.' }
        : {}),
  };
}
