/**
 * @fileoverview Search state legislative bills across all covered US jurisdictions.
 * @module mcp-server/tools/definitions/search-bills
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline as esc, markdown, markdownLink } from '@cyanheads/mcp-ts-core/utils';
import { dateFilter, wireDate } from '@/mcp-server/tools/date-filter.js';
import { includeList } from '@/mcp-server/tools/include.js';
import { sourceLinkSchema } from '@/mcp-server/tools/link-schema.js';
import { scopeString } from '@/mcp-server/tools/scope-string.js';
import { isKnownJurisdiction } from '@/services/openstates/jurisdiction-inventory.js';
import { getOpenStatesApiService } from '@/services/openstates/openstates-service.js';
import {
  actionLinks,
  currentRole,
  profileParty,
  profileText,
  relatedEntities,
} from '../bill-links.js';
import { billQuery, normalizedIdentifier } from '../bill-number.js';
import { billVotes, formatVote } from '../bill-votes.js';

/**
 * One bill version or document line: the id in literal brackets, the note and date when present,
 * then each link labeled by its media type. The brackets are escaped because with no note or date
 * the line reads `[id]: <link>`, which CommonMark takes as a link reference definition and drops.
 */
function textRecordLine(record: {
  id: string;
  note: string;
  date: string;
  links: { url: string; media_type: string }[];
}): string {
  const links = record.links.map((l) => markdownLink(l.media_type || l.url, l.url)).join(', ');
  const note = record.note ? ` ${esc(record.note)}` : '';
  const date = record.date ? ` (${esc(record.date)})` : '';
  return `- \\[${esc(record.id)}\\]${note}${date}: ${links}`;
}

const BillIncludeEnum = z.enum([
  'sponsorships',
  'abstracts',
  'other_titles',
  'other_identifiers',
  'actions',
  'sources',
  'documents',
  'versions',
  'votes',
  'related_bills',
]);

const BillSortEnum = z.enum([
  'updated_asc',
  'updated_desc',
  'first_action_asc',
  'first_action_desc',
  'latest_action_asc',
  'latest_action_desc',
]);

/**
 * The `appliedFilters` keys that narrow the result set, in the order the empty-result notice
 * enumerates them. `sort`, `page`, and `per_page` are echoed too but excluded here: neither
 * changes which bills match, so naming them as a cause of zero results would misdirect. `include`
 * is not a filter at all — it selects inline related data — and is echoed by none of the search
 * tools.
 */
const MATCHING_FILTER_KEYS = [
  'jurisdiction',
  'q',
  'identifier',
  'session',
  'chamber',
  'classification',
  'subject',
  'sponsor',
  'sponsor_classification',
  'action_since',
  'updated_since',
  'created_since',
] as const;

export const searchBills = tool('openstates_search_bills', {
  title: 'Search Bills',
  inputAliases: { query: 'q' },
  description:
    'Search state legislative bills by text, number, session, subject or sponsor. Either jurisdiction or q is required. Pair them when possible — a q-only search spans every jurisdiction with bills and can time out for common terms. American Samoa and the Northern Mariana Islands currently have no listed sessions. Use identifier for several bill numbers. include=sponsorships,actions returns sponsor and action history inline. sort=latest_action_desc surfaces bills currently moving. openstates_get_jurisdiction with include=legislative_sessions returns valid session identifiers.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z
    .object({
      jurisdiction: scopeString
        .optional()
        .describe(
          'State name, two-letter abbreviation, or OCD-ID (e.g., "Washington", "wa", or "ocd-jurisdiction/country:us/state:wa/government"). Required unless q is provided.',
        ),
      q: scopeString
        .optional()
        .describe(
          'Search titles, abstracts and bill text with quoted phrases, OR and leading - to exclude a term. A bill number such as HB 149 matches that number across sessions unless scoped. Quote a number-like term ("CO2") to search as text. Required unless jurisdiction is provided. Pair with jurisdiction to avoid timeouts on common terms.',
        ),
      identifier: z
        .array(scopeString)
        .optional()
        .describe(
          'Match any of these bill identifiers across the selected sessions, in addition to other filters. Only the first 20 are submitted. Any omitted values appear in the notice.',
        ),
      session: z
        .string()
        .optional()
        .describe(
          'Session identifier (e.g., "2025", "2025-2026", "2025rs"). Use openstates_get_jurisdiction with include=legislative_sessions to discover valid values. Omit to search across all sessions.',
        ),
      chamber: z
        .enum(['upper', 'lower'])
        .optional()
        .describe('Filter by originating chamber. "upper" = Senate, "lower" = House/Assembly.'),
      classification: z
        .string()
        .optional()
        .describe('Bill classification: "bill", "resolution", "constitutional amendment", etc.'),
      subject: z
        .array(z.string())
        .optional()
        .describe(
          'Every supplied subject tag must match exactly. Copy tags from a bill in this jurisdiction.',
        ),
      sponsor: z
        .string()
        .optional()
        .describe(
          'Exact, case-sensitive name as recorded by the legislature. Prefer an OCD person ID to match linked sponsorships across spelling variants.',
        ),
      sponsor_classification: z
        .string()
        .optional()
        .describe('Filter sponsor type: "primary", "cosponsor".'),
      sort: BillSortEnum.default('updated_desc').describe(
        'Sort order. Use "latest_action_desc" for bills currently moving through the legislature.',
      ),
      action_since: dateFilter.describe(
        'Latest action on or after this ISO 8601 date. A timestamp uses its written date.',
      ),
      updated_since: dateFilter.describe(
        'Updated on or after this ISO 8601 date or timestamp. Unzoned times use UTC.',
      ),
      created_since: dateFilter.describe(
        'First recorded on or after this ISO 8601 date or timestamp. Unzoned times use UTC.',
      ),
      include: includeList(BillIncludeEnum).describe(
        'Related data to inline. "sponsorships" and "actions" cover most research needs without a separate openstates_get_bill call. "votes" adds full vote tallies and per-legislator positions.',
      ),
      page: z.coerce.number().int().min(1).default(1).describe('Page number (1-indexed).'),
      per_page: z.coerce
        .number()
        .int()
        .min(1)
        .max(20)
        .optional()
        .describe(
          'Results per page. Maximum 20. Defaults to 20 with bill identifiers and 10 otherwise.',
        ),
    })
    /**
     * `jurisdiction` or `q`, the same either/or `openstates_search_people` carries for
     * `jurisdiction` or `id`. A cross-field refinement is the only schema-level form of that rule
     * — JSON Schema `required` takes one field list, not a choice between two — and keeping it in
     * the schema rather than in the handler keeps the rejection an input-validation error, as it
     * is for every other constraint on this tool. The message carries the recovery guidance
     * itself, since a refinement populates no `data.recovery` and leaves the caller nothing else
     * to read. `.min(1)` on both fields is load-bearing under this form: `""` is not `undefined`,
     * so an empty scope value would satisfy the refinement and issue the unscoped upstream query
     * the rule exists to prevent.
     */
    .refine((input) => input.jurisdiction !== undefined || input.q !== undefined, {
      message:
        'Either jurisdiction or q is required. Provide a jurisdiction (state name or OCD-ID) or a full-text search term or bill number via q, or both.',
    }),
  output: z.object({
    results: z
      .array(
        z
          .object({
            id: z.string().describe('OCD bill ID — use as openstates_id in openstates_get_bill.'),
            identifier: z
              .string()
              .describe('Bill identifier as used by the legislature (e.g., "HB 1000").'),
            title: z.string().describe('Bill title.'),
            session: z.string().describe('Legislative session identifier.'),
            jurisdiction: z
              .object({
                id: z.string().describe('OCD jurisdiction ID.'),
                name: z.string().describe('Jurisdiction name.'),
              })
              .describe('Originating jurisdiction.'),
            from_organization: z
              .object({
                name: z.string().describe('Chamber name.'),
                classification: z
                  .string()
                  .describe('Chamber classification (e.g., "lower", "upper").'),
              })
              .describe('Originating chamber.'),
            classification: z.array(z.string()).describe('Bill classifications.'),
            subject: z.array(z.string()).describe('Subject tags assigned by Open States scrapers.'),
            first_action_date: z
              .string()
              .nullable()
              .describe('Date of first recorded action. May be empty or null when unrecorded.'),
            latest_action_date: z
              .string()
              .nullable()
              .describe('Date of most recent action. May be empty or null when unrecorded.'),
            latest_action_description: z
              .string()
              .nullable()
              .describe('Description of most recent action. May be empty or null when unrecorded.'),
            latest_passage_date: z
              .string()
              .nullable()
              .describe(
                'Date bill passed (when applicable). May be empty or null when unrecorded.',
              ),
            updated_at: z
              .string()
              .optional()
              .describe(
                'Timestamp Open States last updated this record — the field the default sort=updated_desc orders by.',
              ),
            openstates_url: z
              .string()
              .optional()
              .describe('Citable Open States page for this bill.'),
            sponsorships: z
              .array(
                z
                  .object({
                    name: z.string().describe('Sponsor name.'),
                    entity_type: z.string().describe('Entity type: "person", "organization".'),
                    primary: z.boolean().describe('Whether this is the primary sponsor.'),
                    classification: z.string().describe('Sponsorship type.'),
                    person: z
                      .object({
                        id: z
                          .string()
                          .describe(
                            "OCD person ID — an exact handle where the sponsor name string is often only a family name. Pass it to openstates_search_people as id for the full legislator record, or back as the sponsor filter to find this legislator's other bills.",
                          ),
                        name: z.string().describe('Person name.'),
                        party: profileParty,
                        current_role: currentRole,
                      })
                      .optional()
                      .describe(
                        'Linked person record when the sponsor resolves to a known legislator.',
                      ),
                  })
                  .describe('Sponsorship record.'),
              )
              .optional()
              .describe('Sponsorships when include=sponsorships is requested.'),
            actions: z
              .array(
                z
                  .object({
                    description: z.string().describe('Action description.'),
                    date: z
                      .string()
                      .describe('Action date. Empty string when Open States recorded no date.'),
                    classification: z.array(z.string()).describe('Action classifications.'),
                    related_entities: relatedEntities,
                    order: z
                      .number()
                      .describe(
                        'Source order. Direction varies by state. Use the date for chronology.',
                      ),
                    organization: z
                      .object({
                        name: z.string().describe('Organization name.'),
                        classification: z.string().describe('Organization classification.'),
                      })
                      .describe('Chamber or committee where action occurred.'),
                  })
                  .describe('Action record.'),
              )
              .optional()
              .describe('Action history when include=actions is requested.'),
            abstracts: z
              .array(
                z
                  .object({
                    abstract: z.string().describe('Plain-language bill summary.'),
                    note: z
                      .string()
                      .describe('Source note. Empty string when Open States recorded no note.'),
                  })
                  .describe('Abstract record.'),
              )
              .optional()
              .describe('Bill abstracts when include=abstracts is requested.'),
            other_titles: z
              .array(
                z
                  .object({
                    title: z.string().describe('Alternate bill title.'),
                    note: z
                      .string()
                      .describe(
                        'Note describing the alternate title. Empty string when Open States recorded no note.',
                      ),
                  })
                  .describe('Alternate title record.'),
              )
              .optional()
              .describe('Alternate titles when include=other_titles is requested.'),
            other_identifiers: z
              .array(
                z
                  .object({
                    identifier: z.string().describe('Alternate bill identifier.'),
                    scheme: z
                      .string()
                      .optional()
                      .describe(
                        'Identifier scheme (the issuing system). Absent for bills — Open States omits it on every bill record observed.',
                      ),
                  })
                  .describe('Alternate identifier record.'),
              )
              .optional()
              .describe('Alternate identifiers when include=other_identifiers is requested.'),
            sources: z
              .array(sourceLinkSchema)
              .optional()
              .describe('Source documents when include=sources is requested.'),
            versions: z
              .array(
                z
                  .object({
                    id: z.string().describe('Version ID.'),
                    note: z
                      .string()
                      .describe('Version note. Empty string when Open States recorded no note.'),
                    date: z
                      .string()
                      .describe(
                        'Version date. Empty string when Open States recorded no date, which is the usual case for bill versions.',
                      ),
                    links: z
                      .array(
                        z
                          .object({
                            url: z.string().describe('Document URL.'),
                            media_type: z.string().describe('MIME type.'),
                          })
                          .describe('Document link.'),
                      )
                      .describe('Document links.'),
                  })
                  .describe('Bill text version record.'),
              )
              .optional()
              .describe('Bill text versions when include=versions is requested.'),
            documents: z
              .array(
                z
                  .object({
                    id: z.string().describe('Document ID.'),
                    note: z
                      .string()
                      .describe('Document note. Empty string when Open States recorded no note.'),
                    date: z
                      .string()
                      .describe(
                        'Document date. Empty string when Open States recorded no date, which is the usual case for bill documents.',
                      ),
                    links: z
                      .array(
                        z
                          .object({
                            url: z.string().describe('Document URL.'),
                            media_type: z.string().describe('MIME type.'),
                          })
                          .describe('Document link.'),
                      )
                      .describe('Document links.'),
                  })
                  .describe('Bill document record.'),
              )
              .optional()
              .describe('Bill documents (fiscal notes, etc.) when include=documents is requested.'),
            votes: billVotes,
            related_bills: z
              .array(
                z
                  .object({
                    identifier: z.string().describe('Related bill identifier.'),
                    legislative_session: z.string().describe('Session of the related bill.'),
                    relation_type: z
                      .string()
                      .describe('Relationship type (e.g., "companion", "identical").'),
                  })
                  .describe('Related bill record.'),
              )
              .optional()
              .describe('Related bills when include=related_bills is requested.'),
          })
          .describe('Bill record.'),
      )
      .describe('Bills matching the search criteria.'),
    pagination: z
      .object({
        page: z.number().describe('Current page.'),
        per_page: z.number().describe('Results per page.'),
        max_page: z.number().describe('Total pages available.'),
        total_items: z.number().describe('Total matching bills.'),
      })
      .describe('Pagination metadata.'),
  }),

  enrichment: {
    totalCount: z.number().describe('Total bills matching the query across all pages.'),
    page: z.number().describe('Current page returned.'),
    maxPage: z.number().describe('Total pages available.'),
    notice: z
      .string()
      .optional()
      .describe(
        'Empty-result guidance and any omitted or unmatched bill identifiers. Missing numbers are reported only when the page covers all matches.',
      ),
    appliedFilters: z
      .object({
        jurisdiction: z.string().optional().describe('Jurisdiction filter as received.'),
        q: z.string().optional().describe('Search query as received.'),
        identifier: z
          .array(z.string())
          .optional()
          .describe('Bill identifiers submitted to Open States.'),
        session: z.string().optional().describe('Session filter as received.'),
        chamber: z.string().optional().describe('Chamber filter as received.'),
        classification: z.string().optional().describe('Classification filter as received.'),
        subject: z
          .array(z.string())
          .optional()
          .describe('Subject tags filtered on, as received. Absent when none were supplied.'),
        sponsor: z.string().optional().describe('Sponsor filter as received.'),
        sponsor_classification: z.string().optional().describe('Sponsor-type filter as received.'),
        action_since: z.string().optional().describe('action_since date filter as received.'),
        updated_since: z.string().optional().describe('updated_since date filter as received.'),
        created_since: z.string().optional().describe('created_since date filter as received.'),
        sort: z.string().describe('Sort order applied.'),
        page: z.number().describe('Page number requested.'),
        per_page: z.number().describe('Results per page requested.'),
      })
      .describe(
        'Filters applied to this query as the server received them, for agent self-verification of zero or unexpected results.',
      ),
  },
  // Caller-echoed values: JSON in a code span reads back exactly, with no escapes to copy along.
  enrichmentTrailer: {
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
        'Narrow the search: add a jurisdiction, a session, or an action_since/updated_since date filter, or use a more distinctive q term.',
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
    const subject = input.subject?.length ? input.subject : undefined;
    const identifier = input.identifier?.length ? input.identifier.slice(0, 20) : undefined;
    const perPage = input.per_page ?? (identifier ? 20 : 10);
    const query = billQuery(input.q);

    const svc = getOpenStatesApiService();
    const result = await svc
      .searchBills(
        {
          jurisdiction: input.jurisdiction,
          q: query.wire,
          identifier,
          session: input.session,
          chamber: input.chamber,
          classification: input.classification,
          subject,
          sponsor: input.sponsor,
          sponsor_classification: input.sponsor_classification,
          sort: input.sort,
          action_since: wireDate('action_since', input.action_since),
          updated_since: wireDate('updated_since', input.updated_since),
          created_since: wireDate('created_since', input.created_since),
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

    ctx.log.info('Searched bills', {
      jurisdiction: input.jurisdiction,
      q: input.q,
      count: result.results.length,
      total: result.pagination.total_items,
    });

    // One record backs both recovery surfaces, so the echo and the notice can never disagree
    // about what was applied.
    const appliedFilters = {
      jurisdiction: input.jurisdiction,
      q: input.q,
      identifier,
      session: input.session,
      chamber: input.chamber,
      classification: input.classification,
      subject,
      sponsor: input.sponsor,
      sponsor_classification: input.sponsor_classification,
      action_since: input.action_since,
      updated_since: input.updated_since,
      created_since: input.created_since,
      sort: input.sort,
      page: input.page,
      per_page: perPage,
    };

    ctx.enrich.total(result.pagination.total_items);
    ctx.enrich({
      page: result.pagination.page,
      maxPage: result.pagination.max_page,
      appliedFilters,
    });

    const notices: string[] = [];
    if (identifier) {
      const omitted = input.identifier?.slice(20);
      if (omitted?.length)
        notices.push(`Omitted after the first 20 identifiers: ${esc(JSON.stringify(omitted))}.`);
      if (result.pagination.total_items === result.results.length) {
        const returned = new Set(result.results.map((bill) => bill.identifier));
        const missing = identifier.filter((id) => !returned.has(normalizedIdentifier(id)));
        if (missing.length)
          notices.push(`No match under these filters for ${esc(JSON.stringify(missing))}.`);
      }
    }
    if (result.results.length === 0) {
      const filters = MATCHING_FILTER_KEYS.flatMap((key) => {
        const value = appliedFilters[key];
        return value === undefined ? [] : [`${key}=${JSON.stringify(value)}`];
      });
      // An unrecognized jurisdiction is indistinguishable from a genuine no-match upstream — both
      // are HTTP 200 with zero rows — so name it when the local inventory does not recognize it
      // rather than pointing the caller at the other filters.
      const hint =
        input.jurisdiction && !isKnownJurisdiction(input.jurisdiction)
          ? 'Open States covers no jurisdiction by that name, two-letter abbreviation, or OCD-ID, and an unrecognized one returns zero bills rather than an error. Use openstates_list_jurisdictions to get a valid identifier.'
          : input.jurisdiction && filters.length === 1
            ? 'Open States returned no bills for this jurisdiction.'
            : `Try broadening the query or removing filters.${
                input.session
                  ? ' If the session filter is the likely cause, use openstates_get_jurisdiction with include=legislative_sessions to list valid session identifiers for this jurisdiction.'
                  : ''
              }`;
      // A notice is authored Markdown, so the caller's filter values inside it are encoded.
      notices.push(`No bills matched ${esc(filters.join(', '))}. ${hint}`);
      if (query.number)
        notices.push(
          'Open States read q as a bill number. Quote it to search as text, for example "CO2".',
        );
      if (input.sponsor && !input.sponsor.startsWith('ocd-person/'))
        notices.push(
          'Sponsor names are exact and case-sensitive. Use openstates_search_people to find an OCD person ID.',
        );
      if (subject)
        notices.push('Every subject must match. Copy exact tags from a broader bill search.');
    }
    if (notices.length) ctx.enrich.notice(notices.join(' '));

    return { results: result.results, pagination: result.pagination };
  },

  /**
   * Every upstream string goes through `esc` (`escapeMarkdownInline`) and every URL field through
   * `markdownLink`, labeled by the record's own note or media type when it has one, so a
   * CommonMark parse of `content[]` reads back the values `structuredContent` carries.
   */
  format: (result) => {
    const lines: string[] = [
      `**${result.pagination.total_items} bills** (page ${result.pagination.page}/${result.pagination.max_page}, per page ${result.pagination.per_page}, showing ${result.results.length})`,
    ];
    for (const bill of result.results) {
      lines.push('');
      lines.push(`## ${esc(bill.identifier)} — ${esc(bill.title)}`);
      lines.push(`**ID:** ${esc(bill.id)}`);
      lines.push(
        `**Session:** ${esc(bill.session)} | **Jurisdiction:** ${esc(bill.jurisdiction.name)} (${esc(bill.jurisdiction.id)})`,
      );
      lines.push(
        `**Chamber:** ${esc(bill.from_organization.name)} (${esc(bill.from_organization.classification)})`,
      );
      if (bill.classification.length > 0)
        lines.push(`**Classification:** ${bill.classification.map(esc).join(', ')}`);
      if (bill.subject.length > 0) lines.push(`**Subjects:** ${bill.subject.map(esc).join(', ')}`);
      if (bill.first_action_date) lines.push(`**First action:** ${esc(bill.first_action_date)}`);
      if (bill.latest_action_date) {
        const description =
          bill.latest_action_description === null ? 'N/A' : esc(bill.latest_action_description);
        lines.push(`**Latest action:** ${esc(bill.latest_action_date)} — ${description}`);
      }
      if (bill.latest_passage_date) lines.push(`**Passed:** ${esc(bill.latest_passage_date)}`);
      if (bill.updated_at) lines.push(`**Updated:** ${esc(bill.updated_at)}`);
      if (bill.openstates_url) {
        lines.push(`**URL:** ${markdownLink(bill.openstates_url, bill.openstates_url)}`);
      }
      if (bill.sponsorships?.length) {
        lines.push('');
        lines.push('**Sponsors:**');
        for (const s of bill.sponsorships) {
          const primary = s.primary ? '**Primary**' : 'Cosponsor';
          const person = s.person
            ? ` [person: ${esc(s.person.name)} (${esc(s.person.id)})${profileText(s.person)}]`
            : '';
          lines.push(
            `- ${primary}: ${esc(s.name)} (${esc(s.classification)}, entity: ${esc(s.entity_type)})${person}`,
          );
        }
      }
      if (bill.abstracts?.length) {
        lines.push('');
        for (const abs of bill.abstracts) {
          lines.push(`*${esc(abs.abstract)}*${abs.note ? ` _(${esc(abs.note)})_` : ''}`);
        }
      }
      if (bill.actions?.length) {
        lines.push('');
        lines.push('**Actions:**');
        for (const a of bill.actions) {
          const cls =
            a.classification.length > 0 ? ` [${a.classification.map(esc).join(', ')}]` : '';
          lines.push(
            `- #${a.order}${a.date ? ` ${esc(a.date)}` : ''}: ${esc(a.description)}${cls} — ${esc(a.organization.name)} (${esc(a.organization.classification)})${actionLinks(a.related_entities)}`,
          );
        }
      }
      if (bill.other_titles?.length) {
        lines.push('');
        lines.push('**Other titles:**');
        for (const t of bill.other_titles) {
          lines.push(`- ${esc(t.title)}${t.note ? ` _(${esc(t.note)})_` : ''}`);
        }
      }
      if (bill.other_identifiers?.length) {
        lines.push('');
        lines.push('**Other identifiers:**');
        for (const oi of bill.other_identifiers) {
          lines.push(`- ${esc(oi.identifier)}${oi.scheme ? ` (${esc(oi.scheme)})` : ''}`);
        }
      }
      if (bill.votes?.length) {
        lines.push('');
        lines.push('**Votes:**');
        for (const vote of bill.votes) lines.push(...formatVote(vote));
      }
      if (bill.versions?.length) {
        lines.push('');
        lines.push('**Bill Text Versions:**');
        for (const v of bill.versions) lines.push(textRecordLine(v));
      }
      if (bill.documents?.length) {
        lines.push('');
        lines.push('**Documents:**');
        for (const d of bill.documents) lines.push(textRecordLine(d));
      }
      if (bill.related_bills?.length) {
        lines.push('');
        lines.push('**Related Bills:**');
        for (const r of bill.related_bills) {
          lines.push(
            `- ${esc(r.identifier)} (${esc(r.legislative_session)}) — ${esc(r.relation_type)}`,
          );
        }
      }
      if (bill.sources?.length) {
        lines.push('');
        lines.push('**Sources:**');
        for (const s of bill.sources) lines.push(`- ${markdownLink(s.note || s.url, s.url)}`);
      }
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
