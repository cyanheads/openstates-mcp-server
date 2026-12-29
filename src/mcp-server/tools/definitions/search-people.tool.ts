/**
 * @fileoverview Search state legislators and officials by name, jurisdiction, chamber, or district,
 * or fetch specific people by OCD person ID.
 * @module mcp-server/tools/definitions/search-people
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import {
  escapeMarkdownInline,
  markdown,
  markdownImage,
  markdownLink,
} from '@cyanheads/mcp-ts-core/utils';
import { includeList } from '@/mcp-server/tools/include.js';
import { linkSchema, sourceLinkSchema } from '@/mcp-server/tools/link-schema.js';
import { scopeString } from '@/mcp-server/tools/scope-string.js';
import { isKnownJurisdiction } from '@/services/openstates/jurisdiction-inventory.js';
import { getOpenStatesApiService } from '@/services/openstates/openstates-service.js';

const PersonIncludeEnum = z.enum([
  'other_names',
  'other_identifiers',
  'links',
  'sources',
  'offices',
]);

export const searchPeople = tool('openstates_search_people', {
  title: 'Search People',
  description:
    'Search state legislators and officials by name, jurisdiction, chamber, or district, or fetch specific people by OCD person ID. Party is reported on every result but cannot be filtered on — narrow by party after the call. Either jurisdiction or id is required — a search spanning all 56 jurisdictions exceeds the upstream timeout, including a name-only one, so scope every call to a single state or to specific person IDs. Use openstates_list_jurisdictions to pick a jurisdiction, or openstates_get_legislators_by_location when you have coordinates but no state. id takes the person IDs that openstates_get_bill sponsorships and openstates_get_committee memberships hand back, with up to 50 results per page. A jurisdiction limits results to people with a recorded current role. For former members, try a person ID alone from bill sponsorships or votes. Name substrings match primary and alternate names, ignoring case and allowing accent and punctuation variants. org_classification targets a role type: "upper" for Senate, "lower" for House/Assembly, "executive" for governors and executive officials, and "legislature" for every legislator — both chambers merged into one paginated set (all upper members, then all lower), or the single body in Nebraska and the DC Council, which excludes executive-branch officials. Omitting org_classification is not the same as "legislature": it returns every officeholder, executive officials included. include=offices adds phone, fax, and address. include=links adds website and social links.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z
    .object({
      jurisdiction: scopeString
        .optional()
        .describe(
          'State name, abbreviation, or OCD-ID. Required unless id is provided — an all-states search exceeds the upstream timeout, so every call must be scoped to a single jurisdiction or to specific person IDs.',
        ),
      id: z
        .preprocess(
          // The framework does not wrap a lone string at a field with a transform.
          (value) =>
            typeof value === 'string' && value.trim() && !/^\s*\[|,/.test(value)
              ? [value]
              : Array.isArray(value) && value.length === 0
                ? undefined
                : value,
          z.array(scopeString).min(1).optional(),
        )
        .describe(
          'OCD person IDs (e.g., "ocd-person/9eddb3cd-868e-42ba-831a-b415fd7ed445"). Required unless jurisdiction is provided. Use IDs from openstates_search_people results, openstates_get_bill sponsorships[].person.id or openstates_get_committee memberships[].person_id. Other filters narrow these matches. An unknown ID matches nothing.',
        ),
      name: z
        .string()
        .optional()
        .describe(
          'Case-insensitive substring of a primary or alternate name. Accent and punctuation variants match unless the name is too short to broaden, which the notice reports. Supply jurisdiction or id as well.',
        ),
      org_classification: z
        .enum(['legislature', 'executive', 'lower', 'upper', 'government'])
        .optional()
        .describe(
          'Filter by role type. "upper" = Senate, "lower" = House/Assembly, "executive" = governors and executive officials, "legislature" = every legislator (both chambers merged into one paginated set, all upper members then all lower; the single body in Nebraska and the DC Council; excluding executive officials). Unicameral bodies have no "upper" or "lower" members. Omitting this filter returns every officeholder including executive ones — it is not equivalent to "legislature".',
        ),
      district: z
        .string()
        .optional()
        .describe(
          'District label (e.g., "1", "37", "At-Large"). Requires jurisdiction even when id is set. Use openstates_get_jurisdiction with include=organizations for exact labels.',
        ),
      include: includeList(PersonIncludeEnum).describe(
        'Related data to inline. "offices" includes phone, fax, and address. "links" includes website and social links. "other_names" includes alternate/former names, "other_identifiers" cross-system IDs, and "sources" the provenance URLs behind the record.',
      ),
      page: z.coerce.number().int().min(1).default(1).describe('Page number (1-indexed).'),
      per_page: z.coerce
        .number()
        .int()
        .min(1)
        .optional()
        .describe(
          'Results per page. Defaults to the distinct ID count for ID lookups and 10 otherwise. Values above 50 are served at 50.',
        ),
    })
    /**
     * `jurisdiction` or `id`, the same either/or `openstates_search_bills` carries for
     * `jurisdiction` or `q`. An unscoped query spans all 56 jurisdictions and exceeds the upstream
     * timeout, which is why `jurisdiction` was unconditional; an `id` lookup addresses named
     * records instead of scanning, so it bounds the query on its own. A cross-field refinement is
     * the only schema-level form of that rule — JSON Schema `required` takes one field list, not a
     * choice between two — and keeping it in the schema rather than in the handler keeps the
     * rejection an input-validation error, as it is for every other constraint on this tool.
     */
    .refine((input) => input.jurisdiction !== undefined || input.id !== undefined, {
      message:
        'Either jurisdiction or id is required. Provide a jurisdiction (state name or OCD-ID) or one or more OCD person IDs via id, or both.',
    })
    .refine((input) => !input.id || !input.district || input.jurisdiction !== undefined, {
      message: 'Provide jurisdiction when filtering by district.',
      path: ['district'],
    }),
  output: z.object({
    results: z
      .array(
        z
          .object({
            id: z.string().describe('OCD person ID.'),
            name: z.string().describe('Full name.'),
            party: z.string().describe('Primary party label. Empty string when unknown.'),
            current_role: z
              .object({
                title: z.string().describe('Role title (e.g., "Senator", "Representative").'),
                org_classification: z
                  .string()
                  .describe('Chamber classification (e.g., "upper", "lower").'),
                district: z
                  .string()
                  .nullable()
                  .describe('District label or null when undistricted.'),
                division_id: z
                  .string()
                  .nullable()
                  .optional()
                  .describe(
                    'OCD division the district maps to (e.g., "ocd-division/country:us/state:wa/sldu:37"). Null when undistricted, absent when upstream omits it.',
                  ),
              })
              .nullable()
              .describe('Current role or null when no active role is recorded.'),
            jurisdiction: z
              .object({
                id: z.string().describe('OCD jurisdiction ID.'),
                name: z.string().describe('Jurisdiction name.'),
              })
              .describe('Home jurisdiction.'),
            given_name: z
              .string()
              .describe('Given (first) name. Empty string when Open States recorded none.'),
            family_name: z
              .string()
              .describe('Family (last) name. Empty string when Open States recorded none.'),
            email: z.string().describe('Email address. Empty string when not available.'),
            openstates_url: z
              .string()
              .describe('Open States profile URL. Empty string when Open States recorded none.'),
            image: z
              .string()
              .optional()
              .describe('Official headshot URL. Absent when no photo is published.'),
            offices: z
              .array(
                z
                  .object({
                    name: z.string().describe('Office name or label.'),
                    classification: z.string().describe('Office type.'),
                    voice: z.string().optional().describe('Phone number when available.'),
                    fax: z.string().optional().describe('Fax number when available.'),
                    address: z.string().optional().describe('Mailing address when available.'),
                  })
                  .describe('Contact office record.'),
              )
              .optional()
              .describe('Contact offices when include=offices is requested.'),
            links: z
              .array(
                linkSchema(
                  'Link URL.',
                  'Link description (e.g., "website", "twitter"). Blank notes are common on person links.',
                  'External link record.',
                ),
              )
              .optional()
              .describe('Website and social links when include=links is requested.'),
            other_names: z
              .array(
                z
                  .object({
                    name: z.string().describe('Alternate or former name.'),
                    note: z
                      .string()
                      .describe(
                        'Note describing the alternate name. Empty string when Open States recorded no note.',
                      ),
                  })
                  .describe('Alternate name record.'),
              )
              .optional()
              .describe('Alternate/former names when include=other_names is requested.'),
            other_identifiers: z
              .array(
                z
                  .object({
                    identifier: z.string().describe('Alternate identifier.'),
                    scheme: z.string().describe('Identifier scheme (the issuing system).'),
                  })
                  .describe('Alternate identifier record.'),
              )
              .optional()
              .describe('Cross-system identifiers when include=other_identifiers is requested.'),
            sources: z
              .array(sourceLinkSchema)
              .optional()
              .describe('Provenance sources when include=sources is requested.'),
          })
          .describe('Legislator record.'),
      )
      .describe('Legislators matching the search criteria.'),
    pagination: z
      .object({
        page: z.number().describe('Current page.'),
        per_page: z.number().describe('Results per page.'),
        max_page: z.number().describe('Total pages.'),
        total_items: z.number().describe('Total matching legislators.'),
      })
      .describe('Pagination metadata.'),
  }),

  enrichment: {
    totalCount: z.number().describe('Total legislators matching the query across all pages.'),
    page: z.number().describe('Current page returned.'),
    maxPage: z.number().describe('Total pages available.'),
    notice: z
      .string()
      .optional()
      .describe('Name matching, paging or unmatched ID details and empty-result guidance.'),
    unmatchedIds: z
      .array(z.string())
      .optional()
      .describe(
        'Distinct IDs missing under the applied filters. Only reported when this page contains every match and at least one ID is missing.',
      ),
    appliedFilters: z
      .object({
        jurisdiction: z.string().optional().describe('Jurisdiction filter as received.'),
        id: z
          .array(z.string())
          .optional()
          .describe('Person IDs filtered on, as received. Absent when none were supplied.'),
        name: z.string().optional().describe('Name filter as received.'),
        org_classification: z.string().optional().describe('Role-type filter as received.'),
        district: z.string().optional().describe('District filter as received.'),
        page: z.number().describe('Page number requested.'),
        per_page: z.number().describe('Results per page requested.'),
      })
      .describe(
        'Filters applied to this query as the server received them, for agent self-verification of zero or unexpected results.',
      ),
  },
  // Caller-echoed values: JSON in a code span reads back exactly, with no escapes to copy along.
  enrichmentTrailer: {
    unmatchedIds: {
      render: (v) => `**unmatchedIds:** ${markdown().inlineCode(JSON.stringify(v)).build()}`,
    },
    appliedFilters: {
      render: (v) => `**appliedFilters:** ${markdown().inlineCode(JSON.stringify(v)).build()}`,
    },
  },
  errors: [
    {
      reason: 'upstream_timeout',
      code: JsonRpcErrorCode.Timeout,
      when: 'Open States did not answer within the per-request timeout — the query is too broad.',
      recovery:
        'Narrow the search: keep the jurisdiction, add org_classification or district, and drop any include values you do not need.',
      // Raised by the service's `classifyUpstreamFailure`, which owns both timeout clocks — the
      // handler never sees the expiry it would need to throw on.
      thrownBy: 'service',
    },
    {
      reason: 'invalid_page',
      code: JsonRpcErrorCode.NotFound,
      when: 'The requested page is past the last page for this query.',
      recovery:
        'Request a page within the max_page bound returned by a previous call; the error message names the valid range.',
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
    const ids = input.id ? [...new Set(input.id)] : undefined;
    const perPage = Math.min(50, input.per_page ?? ids?.length ?? 10);
    const result = await svc
      .searchPeople(
        {
          jurisdiction: input.jurisdiction,
          id: ids,
          name: input.name?.trim() ? input.name : undefined,
          org_classification: input.org_classification,
          district: input.district,
          include: input.include && input.include.length > 0 ? input.include : undefined,
          page: input.page,
          per_page: perPage,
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

    if (result.pagination.page > result.pagination.max_page) {
      throw ctx.fail('invalid_page', `invalid page, must be in [1, ${result.pagination.max_page}]`);
    }
    ctx.log.info('Searched people', {
      jurisdiction: input.jurisdiction,
      idCount: input.id?.length,
      count: result.results.length,
      total: result.pagination.total_items,
    });

    ctx.enrich.total(result.pagination.total_items);
    ctx.enrich({
      page: result.pagination.page,
      maxPage: result.pagination.max_page,
      appliedFilters: {
        jurisdiction: input.jurisdiction,
        id: input.id,
        name: input.name,
        org_classification: input.org_classification,
        district: input.district,
        page: input.page,
        per_page: input.per_page ?? perPage,
      },
    });

    const notices: string[] = [];
    if (input.per_page && input.per_page > perPage)
      notices.push('Open States returns at most 50 people per page. Using 50.');
    if (result.nameNotice) notices.push(result.nameNotice);
    if (
      ids &&
      result.pagination.max_page === 1 &&
      result.results.length === result.pagination.total_items
    ) {
      const found = new Set(result.results.map((p) => p.id));
      const unmatchedIds = ids.filter((id) => !found.has(id));
      if (unmatchedIds.length) {
        ctx.enrich({ unmatchedIds });
        if (result.results.length)
          notices.push(
            `IDs with no match under these filters: ${escapeMarkdownInline(JSON.stringify(unmatchedIds))}.`,
          );
      }
    }
    if (result.results.length === 0) {
      // A notice is authored Markdown, so the caller's text quoted inside it is escaped.
      const filters: string[] = [];
      if (input.jurisdiction)
        filters.push(`jurisdiction="${escapeMarkdownInline(input.jurisdiction)}"`);
      if (input.id) filters.push(`id=${escapeMarkdownInline(JSON.stringify(input.id))}`);
      if (input.name) filters.push(`name="${escapeMarkdownInline(input.name)}"`);
      if (input.org_classification)
        filters.push(`org_classification="${input.org_classification}"`);
      if (input.district) filters.push(`district="${escapeMarkdownInline(input.district)}"`);
      let hint: string;
      if (
        input.jurisdiction &&
        !isKnownJurisdiction(input.jurisdiction) &&
        input.jurisdiction.toLowerCase() !== 'us' &&
        !input.jurisdiction.startsWith('ocd-jurisdiction/')
      ) {
        hint = 'Check the jurisdiction against openstates_list_jurisdictions.';
      } else if (input.id) {
        hint =
          'Open States returns zero rows for an unknown ID. Check the ID against its source or try it without the jurisdiction and other filters.';
      } else if (filters.length === 1) {
        hint = 'Open States returned no current officeholders for this jurisdiction.';
      } else {
        hint = 'Try removing a filter or checking its spelling.';
      }
      notices.push(`No legislators matched ${filters.join(', ')}. ${hint}`);
      if (input.jurisdiction && input.name)
        notices.push(
          'Jurisdiction searches require a recorded current role. For former members, try the person ID alone from bill sponsorships or votes.',
        );
    }
    if (notices.length) ctx.enrich.notice(notices.join(' '));

    return { results: result.results, pagination: result.pagination };
  },

  /**
   * Every upstream string goes through an encoder so a CommonMark parse reads it back as written:
   * `escapeMarkdownInline` for text, `markdownLink` for a URL (labelled by its note, else by
   * itself), and `markdownImage` for the headshot. A blank line opens each list section, since a
   * label directly under a list is otherwise folded into the list's last item.
   */
  format: (result) => {
    const lines: string[] = [
      `**${result.pagination.total_items} legislators** (page ${result.pagination.page}/${result.pagination.max_page}, per page ${result.pagination.per_page}, showing ${result.results.length})`,
    ];
    for (const person of result.results) {
      lines.push('');
      lines.push(`## ${escapeMarkdownInline(person.name)}`);
      lines.push(`**ID:** ${escapeMarkdownInline(person.id)}`);
      lines.push(
        `**Given name:** ${escapeMarkdownInline(person.given_name)} | **Family name:** ${escapeMarkdownInline(person.family_name)}`,
      );
      lines.push(
        `**Party:** ${person.party ? escapeMarkdownInline(person.party) : 'Not available'}`,
      );
      lines.push(
        `**Jurisdiction:** ${escapeMarkdownInline(person.jurisdiction.name)} (${escapeMarkdownInline(person.jurisdiction.id)})`,
      );
      if (person.current_role) {
        const role = person.current_role;
        const district = role.district ? ` — District ${escapeMarkdownInline(role.district)}` : '';
        lines.push(
          `**Role:** ${escapeMarkdownInline(role.title)} (${escapeMarkdownInline(role.org_classification)})${district}`,
        );
        if (role.division_id) lines.push(`**Division:** ${escapeMarkdownInline(role.division_id)}`);
      } else lines.push('**Role:** none on record');
      if (person.email) lines.push(`**Email:** ${escapeMarkdownInline(person.email)}`);
      if (person.openstates_url)
        lines.push(`**URL:** ${markdownLink(person.openstates_url, person.openstates_url)}`);
      if (person.image) lines.push(`**Photo:** ${markdownImage(person.name, person.image)}`);
      if (person.offices?.length) {
        for (const office of person.offices) {
          const parts: string[] = [
            `${escapeMarkdownInline(office.name)} [${escapeMarkdownInline(office.classification)}]`,
          ];
          if (office.voice) parts.push(`Phone: ${escapeMarkdownInline(office.voice)}`);
          if (office.fax) parts.push(`Fax: ${escapeMarkdownInline(office.fax)}`);
          if (office.address) parts.push(`Address: ${escapeMarkdownInline(office.address)}`);
          lines.push(`**Office:** ${parts.join(' | ')}`);
        }
      }
      if (person.links?.length) {
        lines.push(
          `**Links:** ${person.links.map((l) => markdownLink(l.note || l.url, l.url)).join(', ')}`,
        );
      }
      if (person.other_names?.length) {
        lines.push('', '**Other names:**');
        for (const n of person.other_names) {
          const note = n.note ? ` _(${escapeMarkdownInline(n.note)})_` : '';
          lines.push(`- ${escapeMarkdownInline(n.name)}${note}`);
        }
      }
      if (person.other_identifiers?.length) {
        lines.push('', '**Other identifiers:**');
        for (const oi of person.other_identifiers) {
          lines.push(
            `- ${escapeMarkdownInline(oi.identifier)} (${escapeMarkdownInline(oi.scheme)})`,
          );
        }
      }
      if (person.sources?.length) {
        lines.push('', '**Sources:**');
        for (const s of person.sources) {
          lines.push(`- ${markdownLink(s.note || s.url, s.url)}`);
        }
      }
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
