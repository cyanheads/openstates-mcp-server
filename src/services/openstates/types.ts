/**
 * @fileoverview Domain types for the Open States API v3.
 * @module services/openstates/types
 */

// --- Pagination ---

export interface PaginationMeta {
  max_page: number;
  page: number;
  per_page: number;
  total_items: number;
}

// --- Compact / embedded sub-types ---

export interface CompactJurisdiction {
  /**
   * Jurisdiction type — `"state"` for a state legislature, `"country"` for the federal government.
   * Optional: it is the level discriminator every embedded jurisdiction carries upstream, but it is
   * declared optional so a payload that omits it still parses, and so widening this shared shape
   * adds nothing to the tools whose output schemas do not declare it.
   */
  classification?: string;
  id: string;
  name: string;
}

export interface CompactOrganization {
  classification: string;
  name: string;
}

export interface CompactPerson {
  current_role?: {
    title?: string;
    org_classification?: string;
    district?: string | number | null;
  } | null;
  id: string;
  name: string;
  party?: string;
}

/** A link or provenance source as Open States returns it. */
export interface OpenStatesLink {
  note?: string;
  url: string;
}

// --- Bill types ---

export interface BillAbstract {
  abstract: string;
  note: string;
}

export interface BillDocumentLink {
  media_type: string;
  url: string;
}

export interface BillDocument {
  date: string;
  id: string;
  links: BillDocumentLink[];
  note: string;
}

export interface BillAction {
  classification: string[];
  date: string;
  description: string;
  id: string;
  order: number;
  organization: CompactOrganization;
  related_entities?: { name: string; entity_type: string }[];
}

export interface BillSponsorship {
  classification: string;
  entity_type: string;
  id: string;
  name: string;
  person?: CompactPerson;
  primary: boolean;
}

export interface VoteCount {
  option: string;
  value: number;
}

export interface PersonVote {
  id: string;
  option: string;
  voter?: CompactPerson;
  voter_name: string;
}

export interface VoteEvent {
  counts: VoteCount[];
  id: string;
  identifier: string;
  motion_classification?: string[] | null;
  motion_text: string;
  organization?: {
    id?: string | null;
    name?: string | null;
    classification?: string | null;
  } | null;
  result: string;
  sources?: OpenStatesLink[];
  start_date: string;
  votes: PersonVote[];
}

export interface RelatedBill {
  identifier: string;
  legislative_session: string;
  relation_type: string;
}

export interface Bill {
  abstracts?: BillAbstract[];
  actions?: BillAction[];
  classification: string[];
  documents?: BillDocument[];
  first_action_date: string | null;
  from_organization: CompactOrganization;
  id: string;
  identifier: string;
  jurisdiction: CompactJurisdiction;
  latest_action_date: string | null;
  latest_action_description: string | null;
  latest_passage_date: string | null;
  openstates_url?: string;
  /**
   * Cross-system identifiers. `scheme` is optional: unlike the person entity, Open States omits it
   * on bill records, so requiring it here would contradict every payload the `/bills` endpoints return.
   */
  other_identifiers?: Array<{ identifier: string; scheme?: string }>;
  other_titles?: Array<{ title: string; note: string }>;
  related_bills?: RelatedBill[];
  session: string;
  sources?: OpenStatesLink[];
  sponsorships?: BillSponsorship[];
  subject: string[];
  title: string;
  /** Last time Open States touched the record — the field the default `sort=updated_desc` orders by. */
  updated_at?: string;
  versions?: BillDocument[];
  votes?: VoteEvent[];
}

export interface BillListResponse {
  pagination: PaginationMeta;
  results: Bill[];
}

// --- Person types ---

/**
 * Accepted values of the upstream `/people` `org_classification` filter (the API's own
 * `OrgClassification` enum). Upstream `legislature` matches only members of unicameral bodies
 * (Nebraska, the DC Council); the service resolves it to the `upper` + `lower` + `legislature`
 * union so it covers every legislator.
 */
export type OrgClassification = 'legislature' | 'executive' | 'lower' | 'upper' | 'government';

export interface PersonRole {
  district: string | null;
  /**
   * OCD division the district maps to (e.g. `ocd-division/country:us/state:wa/sldu:37`). Optional
   * and nullable: an undistricted role carries `null`, and the upstream omits the key on some
   * records, so neither form may be treated as a guaranteed value.
   */
  division_id?: string | null;
  org_classification: string;
  title: string;
}

export interface PersonOffice {
  address?: string;
  classification: string;
  fax?: string;
  name: string;
  voice?: string;
}

export interface RawPerson {
  current_role?: PersonRole | null;
  email?: string;
  family_name?: string;
  given_name?: string;
  id: string;
  /** Official headshot URL. Absent for members with no published photo. */
  image?: string;
  jurisdiction?: CompactJurisdiction;
  links?: OpenStatesLink[];
  name: string;
  offices?: PersonOffice[];
  openstates_url?: string;
  other_identifiers?: Array<{ identifier: string; scheme: string }>;
  other_names?: Array<{ name: string; note: string }>;
  party?: string | Array<{ name: string; end_date?: string | null }>;
  sources?: OpenStatesLink[];
}

export interface Person {
  current_role: PersonRole | null;
  email: string;
  family_name: string;
  given_name: string;
  id: string;
  /** Official headshot URL. Omitted when upstream carries no photo for the member. */
  image?: string;
  jurisdiction: CompactJurisdiction;
  links?: OpenStatesLink[];
  name: string;
  offices?: PersonOffice[];
  openstates_url: string;
  other_identifiers?: Array<{ identifier: string; scheme: string }>;
  other_names?: Array<{ name: string; note: string }>;
  party: string;
  sources?: OpenStatesLink[];
}

export interface PersonListResponse {
  nameNotice?: string;
  pagination: PaginationMeta;
  results: Person[];
  truncated?: boolean;
}

// --- Committee types ---

export interface CommitteeMembership {
  party?: string;
  person?: CompactPerson;
  person_id: string;
  person_name: string;
  role: string;
}

export interface Committee {
  chamber?: 'upper' | 'lower' | 'legislature';
  classification: string;
  id: string;
  jurisdiction?: CompactJurisdiction;
  links?: OpenStatesLink[];
  memberships?: CommitteeMembership[];
  name: string;
  parent_id: string | null;
  sources?: OpenStatesLink[];
}

export interface CommitteeListResponse {
  chambersUnavailable?: boolean;
  pagination: PaginationMeta;
  results: Committee[];
  unmatchedMembers?: string[];
}

// --- Event types ---

export interface EventLocation {
  coordinates?: unknown;
  name: string;
  url?: string;
}

export interface EventParticipant {
  entity_type: string;
  name: string;
  note?: string | null;
  organization?: AgendaRelatedEntity['organization'];
  person?: AgendaRelatedEntity['person'];
  role?: string;
}

export interface AgendaRelatedEntity {
  bill?: {
    id?: string | null;
    identifier?: string | null;
    session?: string | null;
    title?: string | null;
  } | null;
  entity_type: string;
  name: string;
  note?: string | null;
  organization?: { id?: string | null; classification?: string | null } | null;
  person?: { id?: string | null } | null;
  vote?: { id?: string | null } | null;
}

export interface AgendaItem {
  classification: string[];
  description: string;
  related_entities: AgendaRelatedEntity[];
  subjects: string[];
}

/**
 * Open States `EventDocument`: the URLs sit in `links[]`, not on the record. `date` and
 * `classification` arrive as `""` when unrecorded.
 */
export interface EventDocument {
  classification: string;
  date: string;
  links: OpenStatesLink[];
  note: string;
}

/** Open States `EventMedia`: an `EventDocument` plus an optional start offset into the recording. */
export interface EventMedia extends EventDocument {
  offset?: number;
}

export interface Event {
  agenda?: AgendaItem[];
  all_day?: boolean;
  classification: string;
  deleted?: boolean;
  description: string;
  documents?: EventDocument[];
  end_date: string | undefined;
  id: string;
  jurisdiction: CompactJurisdiction;
  links?: OpenStatesLink[];
  location?: EventLocation;
  media?: EventMedia[];
  name: string;
  participants?: EventParticipant[];
  sources?: OpenStatesLink[];
  start_date: string;
  status: string;
}

export interface EventListResponse {
  pagination: PaginationMeta;
  results: Event[];
}

// --- Jurisdiction types ---

export interface LegislativeSession {
  classification: string;
  downloads?: { data_type: string; url: string; updated_at: string }[];
  end_date: string;
  identifier: string;
  name: string;
  start_date: string;
}

export interface RunPlan {
  end_time?: string;
  start_time: string;
  success?: boolean;
}

/**
 * An organization within a jurisdiction (a chamber, the legislature, or an executive body),
 * returned by `/jurisdictions` under `include=organizations`. Every field is optional: the
 * upstream embed is undocumented for this endpoint, so a conservative shape avoids rejecting a
 * real payload that omits any of `id`/`name`/`classification`.
 */
export interface JurisdictionOrganization {
  classification?: string;
  districts?: { label: string; role: string; division_id: string; maximum_memberships: number }[];
  id?: string;
  name?: string;
}

export interface Jurisdiction {
  classification: string;
  id: string;
  latest_bill_update: string;
  latest_people_update: string;
  latest_runs?: RunPlan[];
  legislative_sessions?: LegislativeSession[];
  name: string;
  organizations?: JurisdictionOrganization[];
  url: string;
}

export interface JurisdictionListResponse {
  pagination: PaginationMeta;
  results: Jurisdiction[];
}

// --- Request param types ---

export interface BillSearchParams {
  action_since?: string | undefined;
  chamber?: string | undefined;
  classification?: string | undefined;
  created_since?: string | undefined;
  identifier?: string[] | undefined;
  include?: string[] | undefined;
  jurisdiction?: string | undefined;
  page?: number | undefined;
  per_page?: number | undefined;
  q?: string | undefined;
  session?: string | undefined;
  sort?: string | undefined;
  sponsor?: string | undefined;
  sponsor_classification?: string | undefined;
  subject?: string[] | undefined;
  updated_since?: string | undefined;
}

export interface PeopleSearchParams {
  district?: string | undefined;
  /**
   * OCD person IDs. Upstream `/people` takes `id` as a repeatable parameter and has no
   * `/people/{id}` detail route, so this is the only direct lookup path — the array is sent as one
   * `id=` pair per entry (a comma-joined single value matches nothing).
   */
  id?: string[] | undefined;
  include?: string[] | undefined;
  jurisdiction?: string | undefined;
  name?: string | undefined;
  org_classification?: OrgClassification | undefined;
  page?: number | undefined;
  per_page?: number | undefined;
}

export interface CommitteeSearchParams {
  chamber?: string | undefined;
  classification?: string | undefined;
  include?: string[] | undefined;
  jurisdiction?: string | undefined;
  member_id?: string[] | undefined;
  page?: number | undefined;
  parent?: string | undefined;
  per_page?: number | undefined;
}

export interface EventSearchParams {
  after?: string | undefined;
  before?: string | undefined;
  include?: string[] | undefined;
  jurisdiction?: string | undefined;
  page?: number | undefined;
  per_page?: number | undefined;
  removed?: boolean | undefined;
  require_bills?: boolean | undefined;
}

export interface JurisdictionListParams {
  classification?: string | undefined;
  include?: string[] | undefined;
  page?: number | undefined;
  per_page?: number | undefined;
}
