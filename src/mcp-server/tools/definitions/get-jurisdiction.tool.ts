/**
 * @fileoverview Fetch full metadata for a specific Open States jurisdiction.
 * @module mcp-server/tools/definitions/get-jurisdiction
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline, markdown, markdownLink } from '@cyanheads/mcp-ts-core/utils';
import { includeList } from '@/mcp-server/tools/include.js';
import { scopeString } from '@/mcp-server/tools/scope-string.js';
import { downloadLines, sessionDownloads } from '@/mcp-server/tools/session-downloads.js';
import { getOpenStatesApiService } from '@/services/openstates/openstates-service.js';

const JurisdictionIncludeEnum = z.enum(['organizations', 'legislative_sessions', 'latest_runs']);

export const getJurisdiction = tool('openstates_get_jurisdiction', {
  title: 'Get Jurisdiction',
  inputAliases: { jurisdiction: 'jurisdiction_id' },
  description:
    'Fetch full metadata for a specific jurisdiction including all legislative sessions, their identifiers, and coverage dates. Use when you need to know the exact session identifier for a state before filtering bill searches — session formats vary widely (e.g., "2025", "2025rs", "2025s1"). Jurisdiction IDs follow OCD format: ocd-jurisdiction/country:us/state:{abbr}/government (e.g., ocd-jurisdiction/country:us/state:wa/government). State names (e.g., "Washington") and two-letter abbreviations (e.g., "wa") are also accepted.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    jurisdiction_id: scopeString.describe(
      'OCD jurisdiction ID, state name (e.g., "Washington"), or two-letter abbreviation (e.g., "wa").',
    ),
    include: includeList(JurisdictionIncludeEnum).describe(
      'Use "legislative_sessions" for session identifiers, dates and available bulk downloads, "organizations" for chambers, district labels and executive bodies, or "latest_runs" for scraper history.',
    ),
  }),
  output: z.object({
    id: z.string().describe('OCD jurisdiction ID.'),
    name: z.string().describe('Jurisdiction name.'),
    classification: z.string().describe('Jurisdiction type.'),
    url: z.string().describe('Official legislature URL.'),
    latest_bill_update: z.string().describe('ISO 8601 timestamp of most recent bill data update.'),
    latest_people_update: z
      .string()
      .describe('ISO 8601 timestamp of most recent people data update.'),
    legislative_sessions: z
      .array(
        z
          .object({
            downloads: sessionDownloads,
            identifier: z
              .string()
              .describe('Session identifier — use as session= in bill searches.'),
            name: z.string().describe('Human-readable session name.'),
            classification: z
              .string()
              .describe(
                'Session classification: "primary", "special", etc. Empty string when Open States recorded none, which covers 28% of sessions — 13 jurisdictions carry no classification on any session at all.',
              ),
            start_date: z
              .string()
              .describe(
                'Session start date. Empty string when Open States recorded no value; an absent endpoint means unknown, not ongoing.',
              ),
            end_date: z
              .string()
              .describe(
                'Session end date. Empty string when Open States recorded no value; an absent endpoint means unknown, not ongoing.',
              ),
          })
          .describe('Legislative session record.'),
      )
      .optional()
      .describe('All legislative sessions when include=legislative_sessions is requested.'),
    organizations: z
      .array(
        z
          .object({
            id: z.string().optional().describe('OCD organization ID.'),
            districts: z
              .array(
                z
                  .object({
                    label: z
                      .string()
                      .describe('Exact district label for openstates_search_people.'),
                    role: z.string().describe('Office held in the district.'),
                    division_id: z.string().describe('OCD division ID.'),
                    maximum_memberships: z
                      .number()
                      .describe('Maximum members representing this district.'),
                  })
                  .describe('District in this chamber.'),
              )
              .optional()
              .describe('Districts when supplied for this organization.'),
            name: z
              .string()
              .optional()
              .describe('Organization name (e.g., "Washington State Senate").'),
            classification: z
              .string()
              .optional()
              .describe('Organization type (e.g., "upper", "lower", "legislature").'),
          })
          .describe('Organization record.'),
      )
      .optional()
      .describe(
        'Legislative chambers and executive bodies when include=organizations is requested.',
      ),
    latest_runs: z
      .array(
        z
          .object({
            start_time: z.string().describe('ISO 8601 timestamp when the scraper run started.'),
            end_time: z
              .string()
              .optional()
              .describe('ISO 8601 timestamp when the run finished. Absent when unrecorded.'),
            success: z
              .boolean()
              .optional()
              .describe('Whether the run succeeded. Absent when not recorded.'),
          })
          .describe('Scraper run record.'),
      )
      .optional()
      .describe('Recent scraper runs when include=latest_runs is requested.'),
  }),
  errors: [
    {
      reason: 'not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'Jurisdiction ID does not exist in Open States.',
      recovery:
        'Use openstates_list_jurisdictions to discover valid jurisdiction IDs. States use the pattern: ocd-jurisdiction/country:us/state:{2-letter-abbr}/government.',
    },
    {
      reason: 'upstream_timeout',
      code: JsonRpcErrorCode.Timeout,
      when: 'Open States did not answer within the per-request timeout.',
      recovery:
        'Retry the lookup once; if it repeats, request fewer include values — legislative_sessions and latest_runs each enlarge the upstream response.',
      // Raised by the service's `classifyUpstreamFailure`, which owns both timeout clocks — the
      // handler never sees the expiry it would need to throw on.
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
      .getJurisdiction(
        input.jurisdiction_id,
        input.include && input.include.length > 0 ? input.include : undefined,
        ctx,
      )
      .catch((err: unknown) => {
        if (err instanceof McpError && err.code === JsonRpcErrorCode.NotFound) {
          throw ctx.fail('not_found', `Jurisdiction not found: ${input.jurisdiction_id}`);
        }
        throw err;
      });
    ctx.log.info('Fetched jurisdiction', { id: result.id, name: result.name });
    return {
      id: result.id,
      name: result.name,
      classification: result.classification,
      url: result.url,
      latest_bill_update: result.latest_bill_update,
      latest_people_update: result.latest_people_update,
      ...(result.legislative_sessions ? { legislative_sessions: result.legislative_sessions } : {}),
      ...(result.organizations ? { organizations: result.organizations } : {}),
      ...(result.latest_runs ? { latest_runs: result.latest_runs } : {}),
    };
  },

  /**
   * Every upstream string goes through an encoder so a CommonMark parse reads it back as written:
   * `escapeMarkdownInline` for text, `markdownLink` for the URL, and a code span for the session
   * identifier — the value callers copy into `session=`, so it carries no backslashes.
   */
  format: (result) => {
    const lines: string[] = [
      `# ${escapeMarkdownInline(result.name)}`,
      `**ID:** ${escapeMarkdownInline(result.id)}`,
      `**Classification:** ${escapeMarkdownInline(result.classification)}`,
      `**URL:** ${markdownLink(result.url, result.url)}`,
      `**Latest bill update:** ${escapeMarkdownInline(result.latest_bill_update)}`,
      `**Latest people update:** ${escapeMarkdownInline(result.latest_people_update)}`,
    ];
    if (result.legislative_sessions?.length) {
      lines.push('');
      lines.push('## Legislative Sessions');
      for (const s of result.legislative_sessions) {
        /**
         * Classification and both date endpoints are required non-nullable strings that Open
         * States sends as `""` on sessions it never finished scraping. A missing endpoint means
         * unknown, not open-ended — every observed case is a long-concluded session — so nothing
         * here substitutes "present" for an absent date.
         */
        const cls = s.classification ? ` (${escapeMarkdownInline(s.classification)})` : '';
        const start = escapeMarkdownInline(s.start_date);
        const end = escapeMarkdownInline(s.end_date);
        const range =
          start && end ? ` ${start}–${end}` : start ? ` from ${start}` : end ? ` until ${end}` : '';
        const identifier = markdown().inlineCode(s.identifier).build();
        lines.push(`- ${identifier} — ${escapeMarkdownInline(s.name)}${cls}${range}`);
        lines.push(...downloadLines(s.downloads));
      }
    }
    if (result.organizations?.length) {
      lines.push('');
      lines.push('## Organizations');
      for (const o of result.organizations) {
        const cls = o.classification ? ` (${escapeMarkdownInline(o.classification)})` : '';
        const id = o.id ? ` — ${escapeMarkdownInline(o.id)}` : '';
        const name = o.name === undefined ? '(unnamed)' : escapeMarkdownInline(o.name);
        lines.push(`- ${name}${cls}${id}`);
        for (const district of o.districts ?? []) {
          lines.push(
            `  - ${markdown().inlineCode(district.label).build()} — ${escapeMarkdownInline(district.role)} — ${escapeMarkdownInline(district.division_id)} — maximum members: ${district.maximum_memberships}`,
          );
        }
      }
    }
    if (result.latest_runs?.length) {
      lines.push('');
      lines.push('## Latest Runs');
      for (const r of result.latest_runs) {
        const end = r.end_time ? ` → ${escapeMarkdownInline(r.end_time)}` : '';
        lines.push(
          `- ${escapeMarkdownInline(r.start_time)}${end} (success: ${r.success ?? 'n/a'})`,
        );
      }
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
