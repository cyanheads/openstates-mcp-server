/**
 * @fileoverview Search committees for a jurisdiction (experimental — not all states have coverage).
 * @module mcp-server/tools/definitions/search-committees
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline, markdown, markdownLink } from '@cyanheads/mcp-ts-core/utils';
import { includeList } from '@/mcp-server/tools/include.js';
import { linkSchema, sourceLinkSchema } from '@/mcp-server/tools/link-schema.js';
import { scopeString } from '@/mcp-server/tools/scope-string.js';
import { getOpenStatesApiService } from '@/services/openstates/openstates-service.js';

const CommitteeIncludeEnum = z.enum(['memberships', 'links', 'sources']);

export const searchCommittees = tool('openstates_search_committees', {
  title: 'Search Committees',
  description:
    'List committees for a jurisdiction. jurisdiction is required — a request spanning all 56 jurisdictions exceeds the upstream timeout, so scope every call to a single state; use openstates_list_jurisdictions to pick one. Experimental — Open States is actively working to restore committee support and not all states have data. Use chamber to scope to upper (senate) or lower (house) committees. Use classification=subcommittee to find subcommittees of a parent. Use include=memberships to get the full roster with member roles. The coverageNote field in the output will always note the experimental coverage limitations.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    jurisdiction: scopeString.describe(
      'State name, abbreviation, or OCD-ID. Required — an all-states request exceeds the upstream timeout, so every call must be scoped to a single jurisdiction.',
    ),
    member_id: z
      .array(
        z
          .string()
          .trim()
          .regex(
            /^ocd-person\/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i,
            'Expected ocd-person/<uuid>',
          )
          .describe('OCD person ID.'),
      )
      .min(1)
      .optional()
      .describe(
        'Match any listed person ID across all roster pages. Costs one request per 20 committees before caching, plus a chamber lookup if needed. Only matching members appear unless memberships is requested. Omit chamber to include joint committees.',
      ),
    classification: z
      .enum(['committee', 'subcommittee'])
      .optional()
      .describe('Filter to parent committees or subcommittees only. Omit for all.'),
    chamber: z
      .enum(['upper', 'lower'])
      .optional()
      .describe(
        'Filter by chamber. "upper" = Senate, "lower" = House/Assembly. A chamber filter omits joint committees; omit chamber to include them.',
      ),
    parent: z
      .string()
      .optional()
      .describe('OCD organization ID of a parent committee to retrieve its subcommittees.'),
    include: includeList(CommitteeIncludeEnum).describe(
      'Related data to inline. "memberships" includes the full roster with member roles. "links" includes the committee homepage and reference links, and "sources" the provenance URLs behind the record.',
    ),
    page: z.coerce.number().int().min(1).default(1).describe('Page number (1-indexed).'),
    per_page: z.coerce
      .number()
      .int()
      .min(1)
      .max(20)
      .default(10)
      .describe('Results per page. Maximum 20.'),
  }),
  output: z.object({
    results: z
      .array(
        z
          .object({
            id: z
              .string()
              .describe('OCD organization ID — use as committee_id in openstates_get_committee.'),
            name: z.string().describe('Committee name.'),
            classification: z
              .string()
              .describe('Committee classification: "committee" or "subcommittee".'),
            parent_id: z
              .string()
              .nullable()
              .describe(
                'Parent organization ID, or null if unknown. A top-level committee can belong to a chamber or legislature. Only parent committees can be looked up with openstates_get_committee.',
              ),
            chamber: z
              .enum(['upper', 'lower', 'legislature'])
              .optional()
              .describe(
                'Direct parent chamber or legislature. Omitted for committee parents or unknown affiliations.',
              ),
            memberships: z
              .array(
                z
                  .object({
                    party: z
                      .string()
                      .optional()
                      .describe(
                        'Party on the linked profile, which may differ from the party during committee service.',
                      ),
                    person_id: z
                      .string()
                      .describe(
                        'OCD person ID of the member — pass it to openstates_search_people as id for the full record. Empty string when the membership carries no linked person.',
                      ),
                    person_name: z
                      .string()
                      .describe('Member name. Empty string when Open States recorded none.'),
                    role: z
                      .string()
                      .describe(
                        'Member role (e.g., "chair", "member"). Empty string when Open States recorded none.',
                      ),
                  })
                  .describe('Committee membership record.'),
              )
              .optional()
              .describe(
                'Full roster with include=memberships, otherwise only matching members when member_id is set.',
              ),
            links: z
              .array(
                linkSchema(
                  'Link URL.',
                  'Link description (e.g., "homepage").',
                  'External link record.',
                ),
              )
              .optional()
              .describe('Committee homepage and reference links when include=links is requested.'),
            sources: z
              .array(sourceLinkSchema)
              .optional()
              .describe('Provenance sources when include=sources is requested.'),
          })
          .describe('Committee record.'),
      )
      .describe('Committees matching the search criteria.'),
    pagination: z
      .object({
        page: z.number().describe('Current page.'),
        per_page: z.number().describe('Results per page.'),
        max_page: z.number().describe('Total pages.'),
        total_items: z.number().describe('Total matching committees.'),
      })
      .describe('Pagination metadata.'),
  }),

  enrichment: {
    totalCount: z.number().describe('Total committees matching the query across all pages.'),
    page: z.number().describe('Current page returned.'),
    maxPage: z.number().describe('Total pages available.'),
    coverageNote: z
      .string()
      .describe(
        'Committee data is experimental — not all states have coverage in Open States. Empty results may indicate the state lacks data, not that no committees exist.',
      ),
    notice: z.string().optional().describe('Unmatched member IDs or unavailable chamber metadata.'),
    appliedFilters: z
      .object({
        jurisdiction: z.string().optional().describe('Jurisdiction filter as received.'),
        classification: z.string().optional().describe('Classification filter as received.'),
        member_id: z
          .array(z.string().describe('OCD person ID.'))
          .optional()
          .describe('Requested member IDs.'),
        chamber: z.string().optional().describe('Chamber filter as received.'),
        parent: z.string().optional().describe('Parent committee filter as received.'),
        page: z.number().describe('Page number requested.'),
        per_page: z.number().describe('Results per page requested.'),
      })
      .describe(
        'Filters applied to this query as the server received them, for agent self-verification of zero or unexpected results.',
      ),
  },
  enrichmentTrailer: {
    // Caller-echoed values: JSON in a code span reads back exactly, with no escapes to copy along.
    appliedFilters: {
      render: (v) => `**appliedFilters:** ${markdown().inlineCode(JSON.stringify(v)).build()}`,
    },
    // Server-authored prose; the framework default would render this string as a code span.
    coverageNote: { render: (v) => `**coverageNote:** ${v}` },
  },
  errors: [
    {
      reason: 'upstream_timeout',
      code: JsonRpcErrorCode.Timeout,
      when: 'Open States did not answer within the per-request timeout — the query is too broad.',
      recovery:
        'Narrow the request: keep the jurisdiction, add chamber or classification, and drop any include values you do not need.',
      // Raised by the service's `classifyUpstreamFailure`, which owns both timeout clocks — the
      // handler never sees the expiry it would need to throw on.
      thrownBy: 'service',
    },
    {
      reason: 'invalid_page',
      code: JsonRpcErrorCode.NotFound,
      when: 'Open States rejected the request as not found — page is past the last page for this query.',
      recovery:
        'Request a page within the max_page bound returned by a previous call; the error message names the valid range.',
    },
    {
      reason: 'incomplete_rosters',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'A member_id scan got roster pages that disagree or lack memberships, so a missing match would prove nothing.',
      recovery:
        'Repeat the same call, which reads the rosters again. If it fails again, omit member_id, page with include=memberships and match the person ID yourself.',
      retryable: true,
      thrownBy: 'service',
    },
    {
      reason: 'rate_limited',
      code: JsonRpcErrorCode.RateLimited,
      when: 'Open States rate-limited the configured key or the server spent its daily budget.',
      recovery: 'Wait the number of seconds in retryAfter, then retry the same call unchanged.',
      retryable: true,
      // Raised by the service, which reads the cap from the 429 body or its own daily-budget guard.
      thrownBy: 'service',
    },
  ],

  async handler(input, ctx) {
    const svc = getOpenStatesApiService();
    const result = await svc
      .searchCommittees(
        {
          jurisdiction: input.jurisdiction,
          member_id: input.member_id,
          classification: input.classification,
          chamber: input.chamber,
          parent: input.parent,
          include: input.include && input.include.length > 0 ? input.include : undefined,
          page: input.page,
          per_page: input.per_page,
        },
        ctx,
      )
      // The service has already folded the upstream `detail` into the message, so the reason is
      // all that is missing; the framework fills the declared recovery hint.
      .catch((err: unknown) => {
        if (err instanceof McpError && err.code === JsonRpcErrorCode.NotFound) {
          throw ctx.fail('invalid_page', err.message);
        }
        throw err;
      });

    ctx.log.info('Searched committees', {
      jurisdiction: input.jurisdiction,
      count: result.results.length,
      total: result.pagination.total_items,
    });

    ctx.enrich.total(result.pagination.total_items);
    const notices: string[] = [];
    if (result.unmatchedMembers?.length)
      notices.push(
        `No roster matching the applied filters listed ${result.unmatchedMembers.join(', ')}. Committee coverage may be incomplete.`,
      );
    if (result.chambersUnavailable)
      notices.push(
        'Chamber information is unavailable. Retry later or inspect the parent IDs with openstates_get_jurisdiction and include=organizations.',
      );
    if (notices.length) ctx.enrich.notice(notices.join(' '));
    ctx.enrich({
      page: result.pagination.page,
      maxPage: result.pagination.max_page,
      coverageNote:
        'Committee data is experimental — Open States is working to restore support and not all states have coverage. Empty results may indicate the state lacks data, not that no committees exist.',
      appliedFilters: {
        jurisdiction: input.jurisdiction,
        member_id: input.member_id,
        classification: input.classification,
        chamber: input.chamber,
        parent: input.parent,
        page: input.page,
        per_page: input.per_page,
      },
    });

    return { results: result.results, pagination: result.pagination };
  },

  format: (result) => {
    const e = escapeMarkdownInline;
    const lines: string[] = [
      `**${result.pagination.total_items} committees** (page ${result.pagination.page}/${result.pagination.max_page}, per page ${result.pagination.per_page}, showing ${result.results.length})`,
    ];
    for (const committee of result.results) {
      lines.push('');
      lines.push(`## ${e(committee.name)}`);
      lines.push(`**ID:** ${e(committee.id)}`);
      lines.push(`**Classification:** ${e(committee.classification)}`);
      if (committee.parent_id) lines.push(`**Parent ID:** ${e(committee.parent_id)}`);
      if (committee.chamber) lines.push(`**Chamber:** ${e(committee.chamber)}`);
      if (committee.memberships?.length) {
        lines.push('**Members:**');
        for (const m of committee.memberships) {
          const role = m.role ? ` (${e(m.role)})` : '';
          const id = m.person_id ? ` — ID: ${e(m.person_id)}` : '';
          const party = m.party === undefined ? '' : ` — Profile party: ${e(m.party) || '""'}`;
          lines.push(`- ${e(m.person_name)}${role}${id}${party}`);
        }
      }
      if (committee.links?.length) {
        lines.push(
          `**Links:** ${committee.links.map((l) => markdownLink(l.note || l.url, l.url)).join(', ')}`,
        );
      }
      if (committee.sources?.length) {
        lines.push('**Sources:**');
        for (const s of committee.sources) lines.push(`- ${markdownLink(s.note || s.url, s.url)}`);
      }
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
