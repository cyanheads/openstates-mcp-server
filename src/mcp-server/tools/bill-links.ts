/**
 * @fileoverview Linked profile and action metadata shared by bill search and detail.
 * @module mcp-server/tools/bill-links
 */
import { z } from '@cyanheads/mcp-ts-core';
import { escapeMarkdownInline as esc } from '@cyanheads/mcp-ts-core/utils';

/** The linked profile describes the person at lookup time. */
export const profileParty = z
  .string()
  .optional()
  .describe(
    'Profile party, which may differ from the party at the time of the vote or sponsorship.',
  );

/** Role fields are supplied independently of party. */
export const currentRole = z
  .object({
    title: z.string().optional().describe('Office title.'),
    org_classification: z.string().optional().describe('Chamber or organization classification.'),
    district: z
      .union([
        z.string().describe('District label.'),
        z.number().describe('District number.'),
        z.null().describe('No district recorded.'),
      ])
      .optional()
      .describe('District when recorded.'),
  })
  .nullish()
  .describe('Current profile role, which may differ from the role at sponsorship.');

/** All related entities in upstream order, including non-committees. */
export const relatedEntities = z
  .array(
    z
      .object({
        name: z.string().describe('Recorded entity name.'),
        entity_type: z.string().describe('Entity type, such as organization or person.'),
      })
      .describe('Entity linked to this action.'),
  )
  .optional()
  .describe('Related entities, including named committees.');

/** Label the profile separately from historical vote and sponsorship facts. */
export function profileText(person: {
  party?: string | undefined;
  current_role?: z.infer<typeof currentRole>;
}) {
  const fields = [];
  if (person.party !== undefined) fields.push(`party: ${esc(person.party) || '""'}`);
  if (person.current_role !== undefined) {
    const role = Object.entries(person.current_role ?? {}).map(
      ([key, value]) => `${key}: ${typeof value === 'string' ? esc(value) || '""' : String(value)}`,
    );
    fields.push(`current role: ${role.join(', ') || JSON.stringify(person.current_role)}`);
  }
  return fields.length ? ` — Profile ${fields.join(' · ')}` : '';
}

/** Append linked entities to the action they belong to. */
export function actionLinks(entities: z.infer<typeof relatedEntities>) {
  if (!entities?.length) return '';
  return ` — Related: ${entities.map((entity) => `${esc(entity.name)} (${esc(entity.entity_type)})`).join(', ')}`;
}
