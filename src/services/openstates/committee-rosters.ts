/**
 * @fileoverview Scan jurisdiction-scoped rosters before applying caller pagination.
 * @module services/openstates/committee-rosters
 */
import {
  JsonRpcErrorCode,
  McpError,
  notFound,
  serviceUnavailable,
} from '@cyanheads/mcp-ts-core/errors';
import type { Committee, CommitteeListResponse, CommitteeSearchParams } from './types.js';

/** Match only linked IDs. A missing page or roster makes negative answers unreliable. */
export async function scanCommitteeRosters(
  params: CommitteeSearchParams,
  ids: string[],
  read: (params: CommitteeSearchParams) => Promise<CommitteeListResponse>,
): Promise<CommitteeListResponse> {
  const requested = new Set(ids.map((id) => id.toLowerCase()));
  const matched = new Set<string>();
  const seen = new Set<string>();
  const results: Committee[] = [];
  const full = params.include?.includes('memberships');
  const include = full ? params.include : [...(params.include ?? []), 'memberships'];
  const incomplete = () =>
    serviceUnavailable('Open States returned an incomplete committee roster scan.', {
      reason: 'incomplete_rosters',
      retryable: true,
    });
  let total: number | undefined;
  for (let page = 1; ; page++) {
    const batch = await read({ ...params, include, page, per_page: 20 }).catch((error: unknown) => {
      // The total shrank below this page. The caller's own page number is not at fault.
      if (page > 1 && error instanceof McpError && error.code === JsonRpcErrorCode.NotFound)
        throw incomplete();
      throw error;
    });
    const paging = batch.pagination;
    total ??= paging.total_items;
    if (
      paging.page !== page ||
      paging.total_items !== total ||
      !Number.isSafeInteger(total) ||
      total < 0
    )
      throw incomplete();
    for (const committee of batch.results) {
      if (!committee.memberships) throw incomplete();
      if (seen.has(committee.id)) continue;
      seen.add(committee.id);
      const members = committee.memberships.filter((m) => requested.has(m.person_id.toLowerCase()));
      if (!members.length) continue;
      for (const member of members) matched.add(member.person_id.toLowerCase());
      results.push(full ? committee : { ...committee, memberships: members });
    }
    if (page >= paging.max_page) break;
    if (!batch.results.length || page >= total) throw incomplete();
  }
  if (seen.size !== total) throw incomplete();
  const page = params.page ?? 1;
  const per_page = params.per_page ?? 10;
  const max_page = Math.max(1, Math.ceil(results.length / per_page));
  if (page > max_page) throw notFound(`Invalid page, must be in [1, ${max_page}].`);
  const offset = (page - 1) * per_page;
  return {
    results: results.slice(offset, offset + per_page),
    pagination: { page, per_page, max_page, total_items: results.length },
    unmatchedMembers: [...new Set(ids.filter((id) => !matched.has(id.toLowerCase())))],
  };
}
