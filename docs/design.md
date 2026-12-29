# openstates-mcp-server — Design

## MCP Surface

The server defines 15 tools, one resource template and two prompts. `tools/list` advertises 14 tools by default. Enabling canvas removal adds the fifteenth. Eleven tools read public records. The remaining four work with temporary session tables. No tool writes to Open States.

### Tools

| Name | Description | Key Inputs | Annotations |
|:-----|:------------|:-----------|:------------|
| `openstates_search_bills` | Search bill text, numbers and structured filters. | `jurisdiction`, `q`, `identifier`, `session`, `chamber`, `subject`, `sponsor`, `sort`, `include` | readOnly, idempotent, openWorld |
| `openstates_get_bill` | Fetch full bill detail including actions, sponsorships, votes, documents, and versions. | `jurisdiction`, `session`, `bill_id` (or `openstates_id`) | readOnly, idempotent, openWorld |
| `openstates_search_people` | Search legislators by name, jurisdiction, chamber, or district, or fetch specific people by OCD person ID. | `jurisdiction`, `id`, `name`, `org_classification`, `district`, `include` | readOnly, idempotent, openWorld |
| `openstates_get_legislators_by_location` | Find legislators representing a geographic coordinate. | `latitude`, `longitude`, `include` | readOnly, idempotent, openWorld |
| `openstates_search_committees` | Find committees by chamber, parent or member. Roster coverage varies. | `jurisdiction`, `classification`, `chamber`, `parent`, `member_id`, `include` | readOnly, idempotent, openWorld |
| `openstates_get_committee` | Fetch committee detail including membership roster. **Experimental — not all states have committee data.** | `committee_id` | readOnly, idempotent, openWorld |
| `openstates_search_events` | Search listed or removed hearings and meetings. Coverage varies. | `jurisdiction`, `after`, `before`, `removed`, `require_bills`, `include` | readOnly, idempotent, openWorld |
| `openstates_get_event` | Fetch event detail including agenda, participants, and associated bills. **Experimental — most states lack event data.** | `event_id` | readOnly, idempotent, openWorld |
| `openstates_list_jurisdictions` | List all covered jurisdictions with session metadata and coverage dates. | `classification`, `include` | readOnly, idempotent, openWorld |
| `openstates_get_jurisdiction` | Discover session identifiers, downloads and district labels. | `jurisdiction_id`, `include` | readOnly, idempotent, openWorld |
| `openstates_get_bill_text` | Read a version or supporting document. | Bill lookup, `document_id`, `offset`, `limit` | readOnly, idempotent, openWorld |
| `openstates_load_session` | Import a CSV snapshot for SQL. | `jurisdiction`, `session` | non-destructive write, idempotent, openWorld |
| `openstates_dataframe_describe` | Inspect staged tables. | `canvas_id` | readOnly, idempotent, local |
| `openstates_dataframe_query` | Run a read-only DuckDB query. | `canvas_id`, `sql` | readOnly, non-idempotent, local |
| `openstates_dataframe_drop` | Release the canvas and all its tables (disabled by default). | `canvas_id` | destructive, idempotent, local |

### Resources

| URI Template | Description | Pagination |
|:-------------|:------------|:-----------|
| `openstates://jurisdiction/{+jurisdiction_id}` | Jurisdiction metadata including current sessions, coverage dates, and bill/people update timestamps. Useful as stable reference context before querying bills or people. | No |

### Prompts

| Name | Description | Args |
|:-----|:------------|:-----|
| `openstates_bill_research` | Structured framework for analyzing a state bill: summary, sponsors, committee referrals, action timeline, vote record, and related legislation. | `jurisdiction`, `session`, `bill_id` |
| `openstates_legislator_profile` | Research framework for profiling a legislator: sponsored bills, committee assignments, voting record, and contact details. | `name`, `jurisdiction` |

---

## Overview

The [Open States API v3](https://v3.openstates.org/) lists 50 states, DC and five territories (American Samoa, Guam, Northern Mariana Islands, Puerto Rico and the US Virgin Islands). The inventory describes jurisdictions. Coverage of bills, people, committees, events and bulk exports varies independently.

**Target users:** Agents performing state-level policy research, civic technology, constituent-to-legislator matching, legislative tracking, journalism, and advocacy.

Use `congressgov-mcp-server` for federal legislation. The Open States location lookup includes congressional representation where available.

**Key API characteristics:**
- API key required via `X-API-KEY` header (free registration at open.pluralpolicy.com)
- Bill search requires `jurisdiction`, `q` or both. `q` accepts a number or text.
- Data sourced from legislative scrapers — may lag official source by hours/days
- Committees and events support is described as "experimental" in docs; not all states have coverage
- List results use one-based `page` and `per_page` with tool-specific limits, `max_page` and `total_items`.
- Jurisdiction IDs follow the OCD-ID format: `ocd-jurisdiction/country:us/state:wa/government`
- Session identifiers vary by state: `2025`, `2025-2026`, `2025rs`, `2025s1`, etc.

---

## Requirements

- Read Open States records, public legislative documents and session CSV snapshots. Keep SQL work on the server in a tenant-scoped canvas.
- API key authentication via `X-API-KEY` header (free; the default tier allows 10 requests/minute and 250/day, counted in fixed UTC windows with rejected requests included)
- Page/per_page pagination (1-indexed; responses return `max_page` and `total_items`)
- `include` parameter support to request related data inline (avoid N+1 patterns)
- Geo-to-legislator lookup (`/people.geo`) — high-value constituent feature
- Jurisdiction and session ID handling — guide agents toward valid identifiers via `openstates_list_jurisdictions` / `openstates_get_jurisdiction`
- Report gaps in committee and event coverage and disclose incomplete geographic results.

---

## Domain Mapping

| Noun | Operations Available | API Endpoint |
|:-----|:--------------------|:-------------|
| Bill | search (full-text + filters), get-by-path, get-by-ocd-id | `GET /bills`, `GET /bills/{jur}/{session}/{id}`, `GET /bills/ocd-bill/{id}` |
| Person | search, lookup by ID, coordinate and district lookup | `GET /people`, `GET /people.geo`, `GET /divisions.geo` |
| Committee | list/search, get-by-id | `GET /committees`, `GET /committees/{id}` |
| Event | list/search (jurisdiction + date range), get-by-id | `GET /events`, `GET /events/{id}` |
| Jurisdiction | list, get-by-id | `GET /jurisdictions`, `GET /jurisdictions/{id}` |

---

## User Goals → Tool Mapping

| User Goal | Primary Tools |
|:----------|:-------------|
| "What bills are moving in WA this session?" | `openstates_search_bills` (jurisdiction + action_since + sort=latest_action_desc) |
| "Find all housing bills in California" | `openstates_search_bills` (jurisdiction + q="housing" OR subject) |
| "Who represents my address?" | `openstates_get_legislators_by_location` (lat/lng → legislators) |
| "How did my legislator vote on HB 1000?" | `openstates_get_bill` (with include=votes) → scan PersonVote |
| "What committees is Senator Smith on?" | `openstates_search_people` → `openstates_search_committees` with jurisdiction and `member_id` |
| "What’s on the agenda this week?" | `openstates_search_events` with jurisdiction, date bounds and `include=["agenda","participants"]` |
| "What changed in the enrolled bill?" | `openstates_get_bill_text` with each selected version ID |
| "Which sponsors had the most bills this session?" | `openstates_load_session` → `openstates_dataframe_describe` → `openstates_dataframe_query` |
| "Track bills mentioning 'climate' in WA" | `openstates_search_bills` (jurisdiction=wa + q="climate") |
| "What sessions does Oregon have?" | `openstates_get_jurisdiction` (ocd-id for Oregon) → legislative_sessions |
| "Who are the senators in Texas?" | `openstates_search_people` (jurisdiction=tx + org_classification=upper) |
| "What committees exist in the WA House?" | `openstates_search_committees` (jurisdiction=wa + chamber=lower) |

---

## Tool Designs

Dispatch accepts `query` for `openstates_search_bills.q` and `jurisdiction` for `openstates_get_jurisdiction.jurisdiction_id`. Each alias has one target. Only the canonical name appears in `tools/list`, and sending both spellings fails validation even when the values match.

### 1. `openstates_search_bills`

Supply `jurisdiction` or `q` (or both). A broad cross-state term can time out. The schema checks the pair after optional blank repair. A watchlist alone does not scope a search.

**Input schema**

| Param | Type | Description |
|:------|:-----|:------------|
| `jurisdiction` | `string` optional (`.min(1)`) | State name or OCD-ID (e.g., `"Washington"`, `"wa"`, or `"ocd-jurisdiction/country:us/state:wa/government"`). Required unless `q` is provided. |
| `q` | `string` optional | A bill number such as `SB24-205`, or text with quoted phrases, uppercase `OR` and leading `-`. Quote `"CO2"` to force text mode. |
| `identifier` | `array(string)` optional | Match any submitted number under the other filters. Pin the session to avoid matching the same number across sessions. |
| `session` | `string` optional | Session identifier (e.g., `"2025"`, `"2025-2026"`). Use `openstates_get_jurisdiction` to discover valid session identifiers for a state. Omit for all sessions. |
| `chamber` | `z.enum(['upper', 'lower'])` optional | Filter by originating chamber. |
| `classification` | `string` optional | Bill classification: `"bill"`, `"resolution"`, `"constitutional amendment"`, etc. |
| `subject` | `array(string)` optional | Every supplied tag must match exactly. Copy tags from a broader search in the same jurisdiction. |
| `sponsor` | `string` optional | Exact case-sensitive recorded name or linked OCD person ID. An ID can match across spelling variants. |
| `sponsor_classification` | `string` optional | Filter sponsor type: `"primary"`, `"cosponsor"`. |
| `sort` | `z.enum(['updated_asc', 'updated_desc', 'first_action_asc', 'first_action_desc', 'latest_action_asc', 'latest_action_desc'])` default `updated_desc` | Sort order. Use `latest_action_desc` for "what's moving now." |
| `action_since` | `string` optional | Latest action on or after the written calendar date. Any time and offset are discarded after validation. |
| `updated_since` | `string` optional | Updated on or after the given date or instant. |
| `created_since` | `string` optional | Entered in Open States on or after the date or instant. This can differ from introduction. |
| `include` | `array(z.enum(['sponsorships', 'abstracts', 'other_titles', 'other_identifiers', 'actions', 'sources', 'documents', 'versions', 'votes', 'related_bills']))` optional | Related data to inline. `sponsorships` and `actions` cover most research needs without a separate `openstates_get_bill` call. |
| `page` | `number` default 1 | Page number (1-indexed). |
| `per_page` | `number` max 20 | Defaults to 20 with a nonempty `identifier` list and 10 otherwise. Explicit values take precedence. |

Open States treats some number-like prefixes as a complete bill query. The server prepends a space on the wire for topics such as `340B drug pricing` and expressions such as `HB 149 OR SB 1` so text search still runs. It preserves complete number searches and the original query in `appliedFilters`.

A watchlist sends the first 20 entries unchanged as repeated `identifier=` pairs. The echo includes only those entries. A notice lists overflow and, only when this page covers every result, submitted numbers without a match under the applied filters. The comparison accounts for spacing, case and leading zeros. An empty list adds no filter.

**Output:**
```ts
{
  results: Array<{
    id: string;            // OCD bill ID for openstates_get_bill follow-up
    identifier: string;    // e.g., "HB 1000"
    title: string;
    session: string;
    jurisdiction: { id, name };
    from_organization: { name, classification };  // chamber
    classification: string[];
    subject: string[];
    first_action_date: string | null;
    latest_action_date: string | null;
    latest_action_description: string | null;
    latest_passage_date: string | null;
    updated_at?: string;
    openstates_url?: string;
    // When requested via include:
    sponsorships?: BillSponsorship[];
    actions?: BillAction[];
    votes?: BillVoteEvent[];
    abstracts?: BillAbstract[];
    versions?: BillDocumentOrVersion[];
    documents?: BillDocumentOrVersion[];
    related_bills?: RelatedBill[];
    other_titles?: Array<{ title: string; note: string }>;
    other_identifiers?: Array<{ identifier: string; scheme?: string }>;
    sources?: Link[];
  }>;
  pagination: {
    page: number;
    per_page: number;
    max_page: number;
    total_items: number;
  };
}
```

Bill search and detail preserve the voting body and motion classifications when recorded. An empty `counts` array stays empty and produces no tally line. Individual positions can disagree with the official tally. A vote source may link to a whole journal.

Linked voter and sponsor party and sponsor `current_role` come from the profile and may differ from historical affiliation or office. Unlinked names survive. Action entities keep the recorded name and type in source order. Use dates for chronology because the direction of `order` varies by state. Bill dates and the latest action description can be empty or null.

```ts
type BillVoteEvent = {
  id: string; motion_text: string; start_date: string;
  result: string; identifier: string;
  organization?: { id?: string | null; name?: string | null; classification?: string | null } | null;
  motion_classification?: string[] | null;
  counts: Array<{ option: string; value: number }>;
  votes: Array<{ option: string; voter_name: string; voter?: { id: string; name: string; party?: string } }>;
  sources?: Link[];
};

type Link = { url: string; note?: string };
```

Top-level `links` and `sources` preserve an omitted or empty note in structured output. The Markdown label for HTTP(S) URLs uses a non-empty note or the URL. Other URL schemes render literally. Event attachment links also accept omitted notes and can use the attachment's note as their label. The note on the attachment record itself remains required, as do notes on bill versions, documents, abstracts, and other titles.

**Errors:**
```ts
errors: [
  { reason: 'upstream_timeout', code: Timeout,
    when: 'Open States did not answer within the per-request timeout — the query is too broad',
    recovery: 'Narrow the search: add a jurisdiction, a session, or an action_since/updated_since date filter, or use a more distinctive q term.' },
  { reason: 'invalid_page', code: NotFound,
    when: 'Open States rejected the request as not found — page is past the last page for this query',
    recovery: 'Request a page within the max_page bound returned by a previous call; the error message names the valid range.' },
  { reason: 'rate_limited', code: RateLimited, retryable: true,
    when: 'Open States rate-limited the server or the server spent its daily budget.',
    recovery: 'Wait the number of seconds in retryAfter, then retry the same call unchanged.' },
]
// The jurisdiction-or-q rule is an input-schema refinement, not a contract entry — it is rejected
// during input validation, so no `missing_scope` reason exists to declare.
// Empty results are NOT an error — return results: [] with pagination so the agent can paginate or
// adjust filters. Only throw for invalid inputs or upstream failures.
// The API does not validate `session` against the jurisdiction: an unrecognized session and a valid
// session with zero matches both return 200 with total_items: 0. There is no signal to tell them
// apart, so a session-filtered empty result gets the empty-result notice, never a throw.
// An unrecognized `jurisdiction` answers the same way (200, total_items: 0). That one IS separable,
// but only locally — the empty-result notice checks the value against the covered inventory and
// names it as the likely cause; the request itself still goes upstream unchanged.
```

The empty-result notice uses the matching subset of `appliedFilters`. It distinguishes an unrecognized jurisdiction, no returned bills for a jurisdiction alone, and filters with no matches. It combines applicable advice about session identifiers, number queries, sponsor names and subject tags. Paging and sort appear only in the echo. `include` selects related data and appears in neither.

---

### 2. `openstates_get_bill`

A path 404 can mean the session identifier is wrong. The server checks the resolved jurisdiction’s `legislative_sessions` from cache, then makes at most one request with the remaining request budget. The check gets up to three seconds and stops by 55 seconds from the start of the lookup to leave room for the client to receive the error. A complete, nonempty list that lacks the exact identifier lets the server name the mismatch and list identifiers by descending start date, undated sessions last. A match or an unavailable or malformed list leaves the original bill error intact. The server never guesses a replacement session or repeats the bill lookup to diagnose a miss.

**Description:** Fetch full detail for a specific state bill. Accepts either the three-part path (`jurisdiction` + `session` + `bill_id`) or a direct OCD bill ID. Use `include` to request votes, actions, sponsorships, documents, and versions in one call rather than searching again.

**Input schema:**
| Param | Type | Description |
|:------|:-----|:------------|
| `jurisdiction` | `string` optional | State name or OCD-ID. Required when using path-based lookup (with `session` + `bill_id`). |
| `session` | `string` optional | Session identifier. Required with `jurisdiction` + `bill_id`. |
| `bill_id` | `string` optional | Bill identifier as used in the legislature (e.g., `"HB 1000"`, `"SB 42"`). Required with `jurisdiction` + `session`. |
| `openstates_id` | `string` optional | OCD bill ID: `ocd-bill/` + UUID, copied from `openstates_search_bills` results. Checked locally (case and surrounding whitespace normalized; a `<jurisdiction>/<session>/<bill_id>` path is also accepted) — any other value fails with `invalid_openstates_id` before a request is issued. Alternative to the three-part path. Provide either `openstates_id` OR the (`jurisdiction` + `session` + `bill_id`) triple. |
| `include` | `array(enum)` optional | Same options as bill search, including `sources`. Default returns core bill fields only. |

**Output:**
```ts
{
  id: string;
  identifier: string;
  title: string;
  session: string;
  jurisdiction: { id, name };
  from_organization: { name, classification };
  classification: string[];
  subject: string[];
  first_action_date: string | null;
  latest_action_date: string | null;
  latest_action_description: string | null;
  latest_passage_date: string | null;
  updated_at?: string;
  openstates_url?: string;
  // When included:
  sponsorships?: Array<{
    name: string; entity_type: string;
    primary: boolean; classification: string;
    person?: { id: string; name: string; party?: string;
      current_role?: { title?: string; org_classification?: string; district?: string | number | null } | null };
  }>;
  actions?: Array<{
    description: string; date: string;
    related_entities?: Array<{ name: string; entity_type: string }>;
    classification: string[]; order: number;
    organization: { name, classification };
  }>;
  votes?: BillVoteEvent[];
  abstracts?: Array<{ abstract: string; note: string }>;
  versions?: Array<{ id: string; note: string; date: string; links: Array<{ url, media_type }> }>;
  documents?: Array<{ id: string; note: string; date: string; links: Array<{ url, media_type }> }>;
  related_bills?: Array<{ identifier: string; legislative_session: string; relation_type: string }>;
  other_titles?: Array<{ title: string; note: string }>;
  other_identifiers?: Array<{ identifier: string; scheme?: string }>;
  sources?: Link[];
}
```

**Errors:**
```ts
errors: [
  { reason: 'missing_lookup_params', code: ValidationError,
    when: 'Neither openstates_id nor the complete jurisdiction+session+bill_id triple was provided.',
    recovery: 'Provide either openstates_id (from openstates_search_bills results) or all three of: jurisdiction, session, and bill_id.' },
  { reason: 'invalid_openstates_id', code: ValidationError,
    when: 'openstates_id is not an Open States bill ID — neither "ocd-bill/" followed by a UUID nor a jurisdiction/session/bill_id path.',
    recovery: 'Copy the id field ("ocd-bill/" followed by a UUID) from an openstates_search_bills result and pass it unchanged, or look the bill up with jurisdiction, session, and bill_id instead.' },
  { reason: 'not_found', code: NotFound,
    when: 'Open States found no bill at this ID or path. For a path, the error lists available sessions if the supplied session is missing from the jurisdiction’s inventory.',
    recovery: 'Find the bill with openstates_search_bills and pass its id as openstates_id. For a jurisdiction + session + bill_id lookup, also confirm the session identifier with openstates_get_jurisdiction (include=legislative_sessions).' },
  { reason: 'upstream_timeout', code: Timeout,
    when: 'Open States did not answer within the per-request timeout.',
    recovery: 'Retry the lookup once; if it repeats, request fewer include values — votes, versions, and documents each enlarge the upstream response.' },
  { reason: 'rate_limited', code: RateLimited, retryable: true,
    when: 'Open States rate-limited the server or the server spent its daily budget.',
    recovery: 'Wait the number of seconds in retryAfter, then retry the same call unchanged.' },
]
```

---

### 3. `openstates_search_people`

**Description:** Search state legislators and officials by name, jurisdiction, chamber, or district, or fetch specific people by OCD person ID. Party is reported on every result but is not a filter — `/people` has no `party` query parameter. Supports name substring matching. Use `org_classification` to target a role type. Returns compact person records; use `include=offices` to get contact information, `include=links` for social/website links.

Supply `jurisdiction` or a nonempty `id` list. An empty list counts as omitted. A jurisdiction filters to people with a recorded current role. To find a former member, try an ID alone from a sponsorship or vote. The text renders `current_role: null` as “Role: none on record”. A missing role does not establish retirement.

| Param | Type | Description |
|:------|:-----|:------------|
| `jurisdiction` | `string` optional (`.min(1)`) | State name or OCD-ID. Required unless `id` is provided — an unscoped search spans all 56 jurisdictions and exceeds the upstream timeout. |
| `id` | `array(string)` optional | OCD person IDs, sent as repeated `id=` parameters. Other filters narrow the matches. |
| `name` | `string` optional | Case-insensitive substring of the primary or an alternate name. |
| `org_classification` | `z.enum(['legislature', 'executive', 'lower', 'upper', 'government'])` optional | Filter by role type. `upper` = Senate/upper chamber; `lower` = House/lower chamber; `executive` = governors and executive officials; `legislature` = every legislator, resolved server-side to the `upper` + `lower` + `legislature` union (see below). Omitting the filter returns every officeholder, executive included — not equivalent to `legislature`. |
| `district` | `string` optional | Requires `jurisdiction` even with IDs. Copy the exact label from `openstates_get_jurisdiction` with `include=["organizations"]`. |
| `include` | `array(z.enum(['other_names', 'other_identifiers', 'links', 'sources', 'offices']))` optional | `offices` includes phone, fax, and address. `links` includes website and social links. |
| `page` | `number` default 1 | Page number. |
| `per_page` | positive integer | Defaults to the number of distinct IDs up to 50, otherwise 10. Larger requests are clamped to 50 with a notice. |

The pagination reports the effective page size and `appliedFilters` retains the requested size. When a page covers every match, `unmatchedIds` and the notice identify missing IDs under these filters, once each in input order. The field is absent when all matched or other pages could hold matches.

**Name queries.** The service broadens the upstream pattern for accent and punctuation variants, fetches alternate names internally and reads all candidate pages at size 50 through `max_page`. It filters locally, treating `%`, `_` and backslash literally, then deduplicates by person ID before counting and paging. A pattern with no remaining literal characters, or one that matches more than five pages, is searched as typed instead: each alternate name adds a row, so a short name would otherwise read most of a large roster against a quota of ten requests a minute. A typed name that also passes five pages gets the caller's own page of the upstream search, where totals count alternate names and a person can repeat across pages. A notice explains when normalization helped, when the search ran as typed and when people can repeat. A whitespace-only name counts as omitted. Only `include=["other_names"]` exposes aliases. A failed candidate read fails the search. Locally paged searches return `invalid_page` outside the valid range. Page one can be empty.

**Output:**
```ts
{
  results: Array<{
    id: string;           // OCD person ID
    name: string;
    party: string;        // Empty when unknown. For an array, prefer a party without an end date.
    current_role: {
      title: string;
      org_classification: string;
      district: string | null;
      division_id?: string | null;
    } | null;
    jurisdiction: { id, name };
    given_name: string;
    family_name: string;
    email: string;
    openstates_url: string;
    image?: string;
    // When included:
    offices?: Array<{ name, classification, voice?, fax?, address? }>;
    links?: Link[];
    other_names?: Array<{ name, note }>;
    other_identifiers?: Array<{ identifier, scheme }>;
    sources?: Link[];
  }>;
  pagination: { page, per_page, max_page, total_items };
}
```

**Errors:**
```ts
errors: [
  { reason: 'upstream_timeout', code: Timeout,
    when: 'Open States did not answer within the per-request timeout — the query is too broad',
    recovery: 'Narrow the search: keep the jurisdiction, add org_classification or district, and drop any include values you do not need.' },
  { reason: 'invalid_page', code: NotFound,
    when: 'The requested page is past the last page for this query.',
    recovery: 'Request a page within the max_page bound returned by a previous call; the error message names the valid range.' },
  { reason: 'rate_limited', code: RateLimited, retryable: true,
    when: 'Open States rate-limited the server or the server spent its daily budget.',
    recovery: 'Wait the number of seconds in retryAfter, then retry the same call unchanged.' },
]
// The jurisdiction-or-id rule is an input-schema refinement, not a contract entry — it is rejected
// during input validation, so no `missing_scope` reason exists to declare.
// Empty results are NOT an error — return results: [] with pagination.
// Only throw for invalid inputs or upstream failures.
```

**Person IDs.** Pass IDs from people, sponsorships, votes, memberships and event links to this tool. Open States accepts repeated `id` parameters on `/people` and has no per-person detail route. Unknown IDs and IDs excluded by the jurisdiction or other filters can all produce an empty page. Check the ID at its source or try it alone. Without IDs, recovery distinguishes an unknown jurisdiction, no returned current officeholders and no matches under the supplied filters.

**Legislature paging.** Upstream `legislature` matches unicameral members only. The service combines `upper`, `lower` and `legislature` in that order. With a jurisdiction it checks the third group only when both chambers return nothing. An ID lookup across jurisdictions checks all three. Omitting the role filter also admits executive officials.

Without a name, the first page of each applicable group supplies its total. The service reads only additional pages needed for the requested window in the combined list. Applying the offset to each chamber separately would skip legislators. A name search requires the full candidate scan described above.

---

### 4. `openstates_get_legislators_by_location`

Find state legislators and members of Congress at a coordinate, including delegates where applicable. Federal representation varies. Geocode the address separately.

**Input schema:**
| Param | Type | Description |
|:------|:-----|:------------|
| `latitude` | `number` required | Latitude in decimal degrees (e.g., `47.6062` for Seattle). |
| `longitude` | `number` required | Longitude in decimal degrees (e.g., `-122.3321` for Seattle). |
| `include` | `array(z.enum(['other_names', 'other_identifiers', 'links', 'sources', 'offices']))` optional | Same include options as people search. Use `offices` to get contact information. |

**Output:**
```ts
{
  legislators: Array<{
    id: string;
    name: string;
    party: string;
    current_role: { title, org_classification, district, division_id? } | null;
    jurisdiction: { id, name, classification? };  // "state" | "country" — the tier discriminator
    given_name: string;
    family_name: string;
    email: string;
    openstates_url: string;
    image?: string;
    offices?: Array<{ name, classification, voice?, fax?, address? }>;
    links?: Link[];
    other_names?: Array<{ name, note }>;
    other_identifiers?: Array<{ identifier, scheme }>;
    sources?: Link[];
  }>;
  count: number;
  stateCount: number;      // jurisdiction.classification === "state"
  federalCount: number;    // jurisdiction.classification === "country"
  truncated?: boolean;
  notice?: string;
}
```

The initial `/people.geo` response stops at ten rows, even when more people represent the coordinate. Shorter responses use a single request. At the limit, the service checks `/divisions.geo` and pages `/people` for legislative districts, at-large seats and federal representation. It verifies additional roles against division IDs, merges by person ID and recomputes both tier counts. Use `jurisdiction.classification` to distinguish tiers because both can have upper and lower chambers.

If completion is inconclusive, verified results carry `truncated: true` and a notice about possible omissions. A valid coordinate with no coverage returns an empty array, zero counts and a notice. Primary lookup failures and caller cancellation propagate.

**Errors:**
```ts
errors: [
  { reason: 'invalid_coordinate', code: ValidationError,
    when: 'Latitude or longitude is outside valid range.',
    recovery: 'Latitude must be between -90 and 90, longitude between -180 and 180. For continental US: lat 24-50, lng -125 to -66. For Alaska: lat 51-72, lng -180 to -130.' },
  { reason: 'upstream_timeout', code: Timeout,
    when: 'Open States did not answer within the per-request timeout.',
    recovery: 'Retry the lookup once; if it repeats, request fewer include values so the district lookup returns a smaller payload.' },
  { reason: 'rate_limited', code: RateLimited, retryable: true,
    when: 'Open States rate-limited the server or the server spent its daily budget.',
    recovery: 'Wait the number of seconds in retryAfter, then retry the same call unchanged.' },
]
```

---

### 5. `openstates_search_committees`

**Description:** List committees for a jurisdiction. Coverage varies — not all states have committee data in Open States. Use `chamber` to scope to upper (senate) or lower (house) committees. Use `classification=subcommittee` to find subcommittees of a parent. Returns membership when `include=memberships` is requested.

**Input schema:**
| Param | Type | Description |
|:------|:-----|:------------|
| `jurisdiction` | `string` required (`.min(1)`) | State name or OCD-ID. An unscoped request exceeds the upstream timeout, so the schema rejects a call that omits it. |
| `classification` | `z.enum(['committee', 'subcommittee'])` optional | Filter to parent committees or subcommittees. Omit for all. |
| `chamber` | `z.enum(['upper', 'lower'])` optional | Filter by chamber. A chamber filter omits joint committees; omit `chamber` to include them. |
| `parent` | `string` optional | OCD organization ID of a parent committee, to retrieve its subcommittees. |
| `member_id` | nonempty array of OCD person IDs, optional | Match any listed ID across all rosters under the other filters. Omit `chamber` for joint committees. |
| `include` | `array(z.enum(['memberships', 'links', 'sources']))` optional | `memberships` includes the full roster with member roles. |
| `page` | `number` default 1 | |
| `per_page` | `number` default 10 max 20 | |

**Output:**
```ts
{
  results: Array<{
    id: string;            // OCD organization ID
    name: string;
    classification: 'committee' | 'subcommittee';
    parent_id: string | null;
    chamber?: 'upper' | 'lower' | 'legislature';
    memberships?: Array<{
      person_id: string;
      person_name: string;
      role: string;
      party?: string;
    }>;
    links?: Link[];
    sources?: Link[];
  }>;
  pagination: { page, per_page, max_page, total_items };
  coverageNote: string;
  notice?: string;
}
```

With `member_id`, the service reads one roster page per 20 committees before cache hits. It matches linked person IDs, preserves distinct committee IDs even for namesakes and pages the matching committees only after the scan. `memberships` contains just matching members unless explicitly requested for full rosters. `appliedFilters` echoes the IDs. A notice lists those absent across all scanned rosters under the filters. Missing coverage can explain a miss. Incomplete scans fail, including when a required read times out or hits a rate cap. Pages that disagree return `incomplete_rosters` and leave the cache, so a repeat of the call reads them again.

A direct `parent_id` may identify a chamber, legislature or committee. Null means unknown. When needed, one cacheable jurisdiction lookup maps direct parent IDs to `chamber`. The field stays absent for unmatched IDs and committee parents. If the lookup is unavailable, the search returns the records with a notice. On both committee tools, party comes from the linked profile and can differ from affiliation during service. An unlinked membership can have an empty `person_id`.

**Errors:**
```ts
errors: [
  { reason: 'upstream_timeout', code: Timeout,
    when: 'Open States did not answer within the per-request timeout — the query is too broad.',
    recovery: 'Narrow the request: keep the jurisdiction, add chamber or classification, and drop any include values you do not need.' },
  { reason: 'invalid_page', code: NotFound,
    when: 'Open States rejected the request as not found — page is past the last page for this query.',
    recovery: 'Request a page within the max_page bound returned by a previous call; the error message names the valid range.' },
  { reason: 'incomplete_rosters', code: ServiceUnavailable, retryable: true,
    when: 'A member_id scan got roster pages that disagree or lack memberships, so a missing match would prove nothing.',
    recovery: 'Repeat the same call, which reads the rosters again. If it fails again, omit member_id, page with include=memberships and match the person ID yourself.' },
  { reason: 'rate_limited', code: RateLimited, retryable: true,
    when: 'Open States rate-limited the server or the server spent its daily budget.',
    recovery: 'Wait the number of seconds in retryAfter, then retry the same call unchanged.' },
]
// Empty results are NOT an error — return results: [] with pagination.
// coverageNote explains why missing records cannot rule out an assignment.
```

---

### 6. `openstates_get_committee`

**Description:** Fetch full committee detail by OCD organization ID. Returns name, classification, and membership roster when `include=memberships` is requested. Obtain the `committee_id` from `openstates_search_committees`.

**Input schema:**
| Param | Type | Description |
|:------|:-----|:------------|
| `committee_id` | `string` required | OCD organization ID (e.g., from `openstates_search_committees` results). |
| `include` | `array(z.enum(['memberships', 'links', 'sources']))` optional | `memberships` includes the full member roster with roles. |

**Output:** A committee record with the same membership projection as search. Detail preserves `parent_id` without the search-only `chamber` lookup. Only committee parents can be opened with this tool.

**Errors:**
```ts
errors: [
  { reason: 'not_found', code: NotFound,
    when: 'Committee ID does not exist in Open States.',
    recovery: 'Use openstates_search_committees to discover valid committee IDs for a jurisdiction. Note that committee data is experimental and not all states have coverage.' },
  { reason: 'upstream_timeout', code: Timeout,
    when: 'Open States did not answer within the per-request timeout.',
    recovery: 'Retry the lookup once; if it repeats, request fewer include values — memberships is the one that enlarges the upstream response.' },
  { reason: 'rate_limited', code: RateLimited, retryable: true,
    when: 'Open States rate-limited the server or the server spent its daily budget.',
    recovery: 'Wait the number of seconds in retryAfter, then retry the same call unchanged.' },
]
```

---

### 7. `openstates_search_events`

Search events oldest first. Use `after` to find upcoming hearings. `coverageNote` describes variable coverage. A search reads one calendar at a time. An empty result suggests the other calendar and, where applicable, relaxing date or linked-bill filters.

**Input schema:**
| Param | Type | Description |
|:------|:-----|:------------|
| `jurisdiction` | `string` required (`.min(1)`) | State name or OCD-ID. The API rejects requests that omit it (`400 must provide 'jurisdiction' parameter`) — there is no all-states event search, so the schema rejects a call that omits it. |
| `after` | `string` optional | Exclusive start timestamp. A date alone includes events on that day. |
| `before` | `string` optional | Exclusive start timestamp. A date alone excludes that day. |
| `removed` | `boolean` default false | False reads listed events. True sends `deleted=true` for removed records only. Both choices appear in `appliedFilters`. |
| `require_bills` | `boolean` default false | When true, only return events with at least one bill on the agenda. Most useful for tracking legislation. |
| `include` | `array(z.enum(['links', 'sources', 'media', 'documents', 'participants', 'agenda']))` optional | `agenda` includes the meeting agenda and related records. `participants` includes the committee/chamber hosting the event. |
| `page` | `number` default 1 | |
| `per_page` | `number` default 10 max 20 | |

**Output:**
```ts
{
  results: Array<{
    id: string;
    name: string;
    description: string;
    classification: string;
    start_date: string;
    end_date?: string;
    deleted?: boolean;
    all_day?: boolean;
    status: string;
    jurisdiction: { id, name };
    location?: { name: string; url?: string };
    links?: Link[];
    sources?: Link[];
    media?: Array<{ note, date, classification, offset?, links: Link[] }>;
    documents?: Array<{ note, date, classification, links: Link[] }>;
    participants?: Array<{ name: string; entity_type: string; role?: string;
      organization?: { id: string; classification?: string }; person?: { id: string } }>;
    agenda?: Array<{
      description: string;
      classification: string[];
      subjects: string[];
      related_entities: AgendaRelatedEntity[];
    }>;
  }>;
  pagination: { page, per_page, max_page, total_items };
}

type AgendaRelatedEntity = {
  name: string;
  entity_type: string;
  note?: string;
  bill?: { id: string; identifier?: string; session?: string; title?: string };
  organization?: { id: string; classification?: string };
  person?: { id: string };
  vote?: { id: string };
};
```

Both event tools keep the agenda reference's name and type even when Open States supplies no linked record. Use a linked bill's ID as `openstates_get_bill.openstates_id`, a person ID in the `openstates_search_people.id` array, or a committee's organization ID as `openstates_get_committee.committee_id`. The vote ID identifies the roll call. Bill tools expose roll calls through `include: ["votes"]`. There is no standalone vote lookup.

Both tools preserve explicit false values for `deleted` and `all_day`. Removal means the event was absent from a later import. It establishes neither cancellation nor attendance. Reposted events may have separate IDs even when times and hosts coincide. Participant `role` uses a recorded role or a nonblank note. Unlinked and roleless entries remain. Only committee organization IDs route to committee detail.

**Errors:**
```ts
errors: [
  { reason: 'upstream_timeout', code: Timeout,
    when: 'Open States did not answer within the per-request timeout — the query is too broad.',
    recovery: 'Narrow the search: bound it with after and before, set require_bills=true, and drop any include values you do not need.' },
  { reason: 'invalid_page', code: NotFound,
    when: 'Open States rejected the request as not found — page is past the last page for this query.',
    recovery: 'Request a page within the max_page bound returned by a previous call; the error message names the valid range.' },
  { reason: 'rate_limited', code: RateLimited, retryable: true,
    when: 'Open States rate-limited the server or the server spent its daily budget.',
    recovery: 'Wait the number of seconds in retryAfter, then retry the same call unchanged.' },
]
// jurisdiction is enforced by the input schema, so no handler-level reason is needed for it.
// Empty results are NOT an error — return results: [] with pagination.
// coverageNote accompanies successful searches, including empty pages.
```

---

### 8. `openstates_get_event`

**Description:** Fetch full event detail by OCD event ID. Returns agenda, participants, media links, and associated documents when requested via `include`. Obtain the `event_id` from `openstates_search_events`.

**Input schema:**
| Param | Type | Description |
|:------|:-----|:------------|
| `event_id` | `string` required | OCD event ID (e.g., from `openstates_search_events` results). |
| `include` | `array(z.enum(['links', 'sources', 'media', 'documents', 'participants', 'agenda']))` optional | `agenda` and `participants` are most useful. |

**Output:** One event with the same flags, participant links, agenda references and optional attachments as a search result.

**Errors:**
```ts
errors: [
  { reason: 'not_found', code: NotFound,
    when: 'Event ID does not exist in Open States.',
    recovery: 'Use openstates_search_events with a jurisdiction and date range to discover valid event IDs. Note that event data is experimental and coverage varies widely by state.' },
  { reason: 'upstream_timeout', code: Timeout,
    when: 'Open States did not answer within the per-request timeout.',
    recovery: 'Retry the lookup once; if it repeats, request fewer include values — agenda and participants each enlarge the upstream response.' },
  { reason: 'rate_limited', code: RateLimited, retryable: true,
    when: 'Open States rate-limited the server or the server spent its daily budget.',
    recovery: 'Wait the number of seconds in retryAfter, then retry the same call unchanged.' },
]
```

---

### 9. `openstates_list_jurisdictions`

The default inventory contains 56 jurisdictions. American Samoa and the Northern Mariana Islands have no listed sessions. Their people update times, and those for Guam and the Virgin Islands, can be placeholders. Use `openstates_get_jurisdiction` for one jurisdiction’s sessions.

**Input schema:**
| Param | Type | Description |
|:------|:-----|:------------|
| `classification` | `z.enum(['state', 'municipality', 'country'])` default `state` | The state inventory includes DC and the five territories. |
| `include` | `array(z.enum(['organizations', 'legislative_sessions', 'latest_runs']))` optional | `legislative_sessions` includes all session identifiers and date ranges — use this to discover valid `session` values for bill searches. |
| `page` | `number` default 1 | |
| `per_page` | `number` default 52 (upstream max) | Upstream page size. The default call returns the complete 56-jurisdiction inventory in one response — the service fetches and merges the pages when the set exceeds one page, since the upstream `per_page` ceiling of 52 no longer covers all 56. |

**Complete-inventory merge.** The service merges two upstream pages only for page one at `per_page=52` when `max_page=2`. Smaller sizes, subsequent pages and larger collections preserve upstream pagination. Request `per_page=30` for disjoint pages of 30 and 26 in the 56-row inventory.

**Output:**
```ts
{
  results: Array<{
    id: string;             // OCD-ID — use as jurisdiction filter in other tools
    name: string;           // e.g., "Washington"
    classification: string;
    url: string;
    latest_bill_update: string;
    latest_people_update: string;
    legislative_sessions?: Array<{
      identifier: string;   // Use as session= in bill searches
      name: string;
      classification: string;
      start_date: string;
      end_date: string;
      downloads?: Array<{ data_type: string; url: string; updated_at: string }>;
    }>;
    organizations?: Array<{ id?: string; name?: string; classification?: string }>;
    latest_runs?: Array<{ start_time: string; end_time?: string; success?: boolean }>;
  }>;
  pagination: { page, per_page, max_page, total_items };
}
```

**Errors:**
```ts
errors: [
  { reason: 'upstream_timeout', code: Timeout,
    when: 'Open States did not answer within the per-request timeout.',
    recovery: 'Retry once; if it repeats, drop the include values and keep classification="state", which is the smallest inventory request.' },
  { reason: 'invalid_page', code: NotFound,
    when: 'Open States rejected the request as not found — page is past the last page for this classification.',
    recovery: 'Request a page within the max_page bound returned by a previous call; the error message names the valid range.' },
  { reason: 'rate_limited', code: RateLimited, retryable: true,
    when: 'Open States rate-limited the server or the server spent its daily budget.',
    recovery: 'Wait the number of seconds in retryAfter, then retry the same call unchanged.' },
]
```

---

### 10. `openstates_get_jurisdiction`

**Description:** Fetch jurisdiction metadata and optionally include legislative sessions, their identifiers and coverage dates. Use this to find the exact `session` identifier before filtering bill searches. Pass an OCD ID such as `ocd-jurisdiction/country:us/state:wa/government`, a state name or a two-letter abbreviation.

**Input schema:**
| Param | Type | Description |
|:------|:-----|:------------|
| `jurisdiction_id` | `string` required | OCD jurisdiction ID, state name (e.g., `"Washington"`), or two-letter abbreviation (e.g., `"wa"`). |
| `include` | `array(z.enum(['organizations', 'legislative_sessions', 'latest_runs']))` optional | `legislative_sessions` returns all historical and current sessions with identifiers and date ranges. `latest_runs` shows last scraper run metadata. |

Both jurisdiction tools keep available downloads under the supplying legislative session. `updated_at` dates the export, which can lag the API. Only detail exposes `organizations[].districts[]` when supplied. Each district carries the exact `label`, `role`, `division_id` and `maximum_memberships` for that organization. Use the label unchanged for people searches.

**Output:**
```ts
{
  id: string;
  name: string;
  classification: string;
  url: string;
  latest_bill_update: string;
  latest_people_update: string;
  organizations?: JurisdictionOrganization[];
  legislative_sessions?: LegislativeSession[];
  latest_runs?: RunPlan[];
}
```

**Errors:**
```ts
errors: [
  { reason: 'not_found', code: NotFound,
    when: 'Jurisdiction ID does not exist in Open States.',
    recovery: 'Use openstates_list_jurisdictions to discover valid jurisdiction IDs. States use the pattern: ocd-jurisdiction/country:us/state:{2-letter-abbr}/government.' },
  { reason: 'upstream_timeout', code: Timeout,
    when: 'Open States did not answer within the per-request timeout.',
    recovery: 'Retry the lookup once; if it repeats, request fewer include values — legislative_sessions and latest_runs each enlarge the upstream response.' },
  { reason: 'rate_limited', code: RateLimited, retryable: true,
    when: 'Open States rate-limited the server or the server spent its daily budget.',
    recovery: 'Wait the number of seconds in retryAfter, then retry the same call unchanged.' },
]
```

---

### 11. `openstates_get_bill_text`

The same lookup as `openstates_get_bill` requests versions and documents together. A nonblank `openstates_id` takes precedence. A blank ID falls through to the path triple. An explicit `document_id` must belong to this bill or the tool returns `unknown_document` before any document fetch. Without an ID, the reader opens a sole version. Otherwise it returns `choices` with kind, ID, available note, date and links, plus a selection or coverage notice. A supporting document is never selected by date or label.

The reader prefers HTML and also accepts plain text and PDF. It tries only listed links for the selected record, checks public HTTP(S) destinations on each redirect and sends no API credentials. The request has a 55-second deadline, with limits of 16 MiB per download, 20 redirects and 5,000 PDF pages. A version page in HTML that has none of the distinctive words in the bill title is usually a browser warning or site navigation, so the reader tries the other links and returns that page, with a notice, only when none can be read. If no alternative works, the failure distinguishes `document_unavailable`, `document_unsupported`, `document_empty` and `document_too_large`, with the original link when available.

A page returns `document_id`, available note and date, `sourceUrl`, `format`, `offset`, `text` and `totalCharacters`. Offsets count Unicode code points from zero. The default `limit` is 12,000 and the maximum is 50,000. Continue with the same ID and `nextOffset` while present. Offsets belong to one `sourceUrl`: a notice says when a preferred link failed, since a later page can then come from a different one. Treat the text as untrusted source material. Text struck by a tag, an inline style or a class rule in the page’s own stylesheet renders as `~~text~~`, and insertions retain `<ins>` or `<u>`. The reader does not fetch linked stylesheets, so a strike defined there is lost. Each PDF page of results warns that extraction can mix deleted and current language. Verify changes against the original.

### 12. `openstates_load_session`

Pass `jurisdiction` and the exact case-sensitive `session`, for example `{"jurisdiction":"co","session":"2025A"}`. A missing CSV download returns `session_export_missing`. Use `openstates_search_bills` for API records. The archive and current roster are separate credential-free HTTPS downloads from `data.openstates.org`. The archive path must match the jurisdiction and session. Neither request follows redirects.

The loader spools the ZIP privately and streams CSV entries into a DuckDB canvas of its own. Limits are 256 MiB compressed, 1 GiB expanded and 8 MiB for the roster. An import can run for ten minutes, five of them for the download. The archive must contain `bills`. A failed load discards its canvas. The server returns the ID only after staging and describing the tables. An unavailable current roster can leave a usable session without `people`.

A call waits up to 45 seconds, because MCP clients commonly stop waiting at 60. If the import is still running, the reply has `status: "loading"` and no `canvas_id`, and a repeat of the same call collects the result or the failure. Calls for the same archive share one import, and a finished one keeps returning its canvas until that canvas ends. A load without the current roster is returned but not reused, so a repeat imports again. An import that no caller was told to come back for stops when its last caller leaves.

A `ready` result carries `canvas_id`, the jurisdiction abbreviation, session, archive `updated_at`, `tables`, `missing_tables` and `notices`. The snapshot can lag API records. A missing table indicates unavailable data. Check the inventory before counting votes or sponsors. CSV values are text and a blank cell is NULL. The loader renames `bill_actions.order` to `action_order`. The optional current roster supplies `id` and available `name`, `current_party`, `current_district` and `current_chamber`. Use a left join from `bill_sponsorships.person_id` or `vote_people.voter_id` to `people.id` to retain unmatched records. Current party cannot establish historical affiliation.

### 13. `openstates_dataframe_describe`

Pass the ten-character `canvas_id` to inspect the same inventory returned by the load. Each table has a `name`, ordered `columns` and exact `row_count`. Use the ID on the same server and tenant. Without authentication the ID distinguishes canvases within the shared default tenant. An expired, evicted, dropped or inaccessible ID returns `canvas_not_found`. Reload the session to get a fresh ID.

### 14. `openstates_dataframe_query`

Pass `canvas_id` and `sql` for one read-only DuckDB SELECT. System catalogs are denied. Use distinct aliases for repeated names and quote reserved column names such as `"primary"`. Results include `canvas_id`, ordered `columns` even on an empty page, `rows`, returned `row_count` and `truncated`. BIGINT values such as counts are strings. For truncated results, use a deterministic `ORDER BY` with a unique tie-breaker, `LIMIT` and `OFFSET`.

### 15. `openstates_dataframe_drop`

When enabled, passing `canvas_id` releases the entire canvas and returns that ID and `dropped: true`. The ID becomes unusable for everyone sharing it. A repeat call returns `canvas_not_found`. The source archive is unchanged.

---

## Resources

### `openstates://jurisdiction/{+jurisdiction_id}`

Exposes jurisdiction metadata as injectable context. Stable URI per jurisdiction — agents can preload session identifiers and coverage dates once per conversation rather than calling `openstates_get_jurisdiction` on every turn.

**The template uses RFC 6570 reserved expansion (`{+…}`).** The SDK compiles `{var}` to `[^/,]+` and `{+var}` to `.+`, so only the reserved form routes the slash-delimited OCD ID `openstates_list_jurisdictions` returns (`openstates://jurisdiction/ocd-jurisdiction/country:us/state:al/government`). The SDK hands the matched value over without decoding it, so the handler percent-decodes it exactly once before the lookup (a `params` transform would break the JSON-Schema serialization `resources/templates/list` needs) — which also covers the percent-encoded form of the OCD ID and multi-word state names (`New%20York`). A malformed escape (`al%ZZ`, a lone `%`) is rejected as a validation error, not a server fault.

Tool coverage: `openstates_get_jurisdiction` covers the same data for tool-only clients.

**Not-found handling matches the tool path.** The resource declares the same `errors: [{ reason: 'not_found', … }]` contract as `openstates_get_jurisdiction` and catches the service-layer `NotFound` (the upstream 404 surfaces as a rejected `McpError`, never a falsy resolution), rethrowing a resource-local typed `not_found` — invalid ID in the message plus recovery pointing at `openstates_list_jurisdictions` — instead of leaking the raw upstream 404. It also declares the shared `rate_limited` entry (see the 429 handling under Services).

---

## Services

| Service | Wraps | Used By |
|:--------|:------|:--------|
| `OpenStatesApiService` | Authenticated v3 requests, pagination, normalization and retries | Record tools, bill and session metadata, jurisdiction resource |
| Bill text reader | Public document retrieval and extraction | `openstates_get_bill_text` |
| Session archive loader | Public CSV archive and optional roster | `openstates_load_session` |
| DataCanvas | Temporary DuckDB tables scoped by tenant and canvas ID | Session load and dataframe tools |

### OpenStatesApiService Design

- The client sends `OPENSTATES_API_KEY` in `X-API-KEY` only to the configured API endpoint. Redirects are refused. Reflected credentials are suppressed in errors and rejected before caching successful payloads.
- Requests use a tenant-scoped URL cache. The default API paths have TTLs of 12 hours for jurisdictions, 24 hours for `/people.geo` and ten minutes otherwise. Cache hits spend no quota.
- Connection and body-read failures retain the underlying cause. The warning reports a safe network code or error class. The public error omits the transport details.
- Pagination uses page/per_page (1-indexed), not offset
- `include` arrays passed as repeated query parameters: `?include=sponsorships&include=actions`
- Use native `fetch` with `withRetry` from `@cyanheads/mcp-ts-core/utils`
- Retry boundary wraps full fetch + parse pipeline
- Backoff: 1.5s base between retries of transient failures (`RateLimited` is excluded from them — see 429 handling)
- Non-OK responses keep the framework's status-based classification: 504 and the service's own deadlines become `upstream_timeout`, a 4xx `detail` from Open States is carried into the message, and 502/503 retry. An HTML body from the JSON API (a block page) is thrown as a non-retryable `ServiceUnavailable`.
- **429 handling.** Upstream quotas use fixed UTC windows including rejected attempts. A 429 returns `rate_limited` with `retryable: true`. The service uses a valid `Retry-After` header or computes seconds to the next UTC minute, hour or day boundary from the reported window. It omits `retryAfter` if the reset is unknown. The local rolling budget uses the same error with seconds until a slot frees up. Neither condition triggers an internal retry.
- All jurisdiction routes, including the decoded resource URI, three-part bill IDs and session checks, map a recognized full name to its abbreviation after trimming and case folding. The API compares names exactly and committee searches can fail when a full name accompanies a chamber. Codes, OCD IDs, `us` and unknown names pass through. Filter echoes preserve the supplied spelling.
- **Jurisdiction inventory merge:** `listJurisdictions` completes the advertised one-call inventory internally (see the `openstates_list_jurisdictions` complete-inventory merge above) — the 56-jurisdiction `state` set exceeds the upstream `per_page` ceiling of 52, so the default page-1 request fetches and merges the bounded set of pages into one synthesized response.

---

## Config

| Env Var | Required | Description |
|:--------|:---------|:------------|
| `OPENSTATES_API_KEY` | Yes | API key from [open.pluralpolicy.com](https://open.pluralpolicy.com/accounts/profile/) (free registration) |
| `OPENSTATES_API_BASE_URL` | No | API base URL. Defaults to `https://v3.openstates.org` |
| `OPENSTATES_DAILY_REQUEST_BUDGET` | No | Maximum upstream attempts with the server key per rolling 24 hours (default 250). |
| `OPENSTATES_REQUEST_TIMEOUT_MS` | No | Per API attempt, including body read. Default 45,000 ms, minimum 1,000 ms. |
| `OPENSTATES_TOTAL_REQUEST_BUDGET_MS` | No | Across API attempts and backoff. Default 90,000 ms, at least the per-attempt timeout. People searches by name or for `legislature`, location lookups and committee searches share one deadline of 55 seconds, because MCP clients commonly stop waiting at 60. A per-attempt timeout above 55,000 ms means clients that wait longer, so this budget then applies instead. |
| `CANVAS_PROVIDER_TYPE` | No | Server default `duckdb`. Set `none` to disable analytics. |
| `OPENSTATES_ENABLE_DATAFRAME_DROP` | No | Defaults to `false`. Set `true` to register the destructive drop tool. |
| `CANVAS_DEFAULT_MEMORY_LIMIT_MB` | No | 1,024 MB per engine by default. |
| `CANVAS_DEFAULT_ROW_LIMIT` | No | 10,000 query rows by default. |
| `CANVAS_TTL_MS` | No | Sliding idle lifetime, default 86,400,000 ms (24 hours). |
| `CANVAS_ABSOLUTE_CAP_MS` | No | Maximum lifetime, default 604,800,000 ms (seven days). |
| `CANVAS_MAX_CANVASES_PER_TENANT` | No | Defaults to 500. At capacity, unauthenticated HTTP can reclaim idle canvases. A refused load returns `canvas_capacity_exhausted`. |

DuckDB loads lazily. The desktop bundle omits its native bindings. Use npm, Docker or a server with DuckDB installed for SQL. If the provider is unavailable, analytics can return `canvas_unavailable`. Record lookups and bill text do not depend on the provider.

---

## Shared input and output rules

The ten tools with `include` advertise arrays. A single option, a JSON array string or a comma-separated string is also accepted. Comma splitting trims parts and discards blanks before enum validation. Unknown values fail. An array element containing a comma stays one invalid element.

Bill and event date filters reject impossible calendar dates, clock values and offsets before any request. Date-only strings pass through. Timestamps other than `action_since` convert to UTC with `+00:00`, assuming UTC for unzoned times. Echoes and notices preserve the original filter values.

Both `content[]` and `structuredContent` carry the result. The record tools escape Markdown text and encode links and images. The bill reader fences literal text to preserve line breaks and markers. Session analytics renders its result as JSON. The output sketches above show the record shapes. Paged lists also carry `totalCount`, `page` and `maxPage`, and searches echo `appliedFilters`.

---

## Workflow Analysis

### `openstates_search_bills` — include pipeline

The `include` parameter fundamentally changes the response shape. A search with `include=sponsorships,actions,votes` replaces 1 search + N detail calls with a single request.

| Include value | Adds to response | When to use |
|:-------------|:-----------------|:------------|
| `sponsorships` | Full sponsor list with person links | "Who sponsored this bill?" |
| `actions` | Full action history | "What stage is this bill at?" |
| `votes` | Vote events with tallies and per-legislator positions | "How did it vote?" |
| `abstracts` | Plain-language bill summaries (when available) | "What does this bill do?" |
| `versions` | Document links for bill text | "Where can I read the full text?" |
| `documents` | Fiscal notes and other documents | "Are there fiscal estimates?" |
| `related_bills` | Companion/identical bills | "Is there a Senate companion?" |
| `other_titles` | Alternative and short titles | "What's the short name?" |

Default behavior (no includes): returns compact bill records only — identifier, title, session, jurisdiction, latest action. Sufficient for listing/browsing.

### Geo-to-legislator flow

```
user: "who represents 123 Main St, Seattle?"
  → geocode to (47.6062, -122.3321) [external — not in this server]
  → openstates_get_legislators_by_location(latitude, longitude, include=offices)
  → separate state and federal records by jurisdiction.classification
  → check truncated and the notice before describing the delegation
```

### Session identifier discovery flow

```
user: "bills in Oregon 2025 session"
  → if session identifier is unknown:
    openstates_get_jurisdiction("Oregon", include=legislative_sessions)
    → reveals: "2025 Regular Session" has identifier "2025rs"
  → openstates_search_bills(jurisdiction="Oregon", session="2025rs")
```

Session identifiers vary significantly: some states use `"2025"`, others `"2025-2026"`, `"2025rs"`, `"2025s1"` (special session). Agents should not guess — always validate via `openstates_get_jurisdiction` first when the session identifier is uncertain.

---

## Design Decisions

### Bill search: full-text + structured filters in one tool

`openstates_search_bills` combines `q` with jurisdiction, session, sponsor, subject and date filters. A cross-state keyword search is valid, but a common term can time out.

### `include` as inline enrichment instead of separate detail tools

The Open States API's `include` mechanism lets callers request related data inline on search results. For the most common patterns (bills + sponsorships, bills + actions, bills + votes), this eliminates a follow-up `get_bill` call. The design exposes `include` on both search and detail tools, guided by documentation about what each value adds.

### Separate search and detail tools

Bills, committees, events and jurisdictions have separate detail routes. Their lookup parameters differ from search filters. People use the repeatable `id` filter on search because the API provides no equivalent person detail route.

### Jurisdictions as first-class tools (not just reference data)

`openstates_list_jurisdictions` and `openstates_get_jurisdiction` are full tools, not just reference resources. They serve a real agent workflow need: discovering valid session identifiers before filtering bill searches. The jurisdiction resource at `openstates://jurisdiction/{+jurisdiction_id}` also exposes this for injectable context.

### No `people.geo` disambiguation tool needed

The location tool already exposes `current_role.district` when recorded. Use the returned tier and division ID for context and check the completion notice before drawing conclusions about representation.

### Committees and events: implement but warn about coverage

Committee and event searches include `coverageNote` on successful pages. Missing records alone cannot establish that an assignment or hearing never existed.

---

## Known Limitations

- **Scraper lag:** Data sourced from scrapers, not live legislative feeds. May be hours to days behind the official source depending on state.
- **Committee coverage gaps:** Not all states have committee data. Some states have committee structure but no membership data.
- **Event coverage gaps.** A removed record may represent a past hearing. Check both calendars.
- **Session identifier variation:** Each state uses its own session identifier scheme. There is no universal "current session" shorthand — agents must look up valid identifiers via `openstates_get_jurisdiction`.
- **Rate caps.** All v3 requests share the configured quota and rolling daily budget. `rate_limited` includes `retryAfter` in seconds when known.
- **Roll calls.** Bill search and detail return recorded vote events with `include=["votes"]`. For a session-wide comparison, check that the export includes `votes` and `vote_people`. An absent file cannot establish that no votes occurred.

---

## API Reference

### Auth

Configure `OPENSTATES_API_KEY` on the server. Only v3 API requests use the `X-API-KEY` header.

### Pagination

Pages start at 1. Bills, committees and events default to 10 and allow 20. Bill watchlists default to 20. People default to 10 or the distinct ID count up to 50. Jurisdictions default to 52 with the bounded merge described above. A typical page reports the following metadata.
```json
{ "per_page": 20, "page": 1, "max_page": 5, "total_items": 87 }
```

### Jurisdiction IDs (OCD-IDs)

States use the pattern `ocd-jurisdiction/country:us/state:{abbr}/government` where `{abbr}` is the lowercase two-letter USPS abbreviation (e.g., `wa`, `ca`, `ny`). The API also accepts plain state names and abbreviations as convenience aliases for most endpoints.

### Include Pattern

Multiple includes passed as repeated query parameters:
```
GET /bills?jurisdiction=wa&include=sponsorships&include=actions
```

### `BillSortOption` Values

| Value | Meaning |
|:------|:--------|
| `updated_desc` | Most recently updated (default) |
| `updated_asc` | Least recently updated |
| `first_action_desc` | Most recently introduced |
| `first_action_asc` | Oldest introduction |
| `latest_action_desc` | Most recent floor/committee action |
| `latest_action_asc` | Oldest recent action |

### OrgClassification Values for People

| Value | Covers |
|:------|:-------|
| `upper` | State senate (upper chamber) |
| `lower` | State house/assembly (lower chamber) |
| `legislature` | Upstream: members of unicameral bodies only (NE, DC). The tool resolves it to the `upper` + `lower` + `legislature` union, so it returns every legislator |
| `executive` | Governors, lieutenant governors, other executive officials |
| `government` | Passed through as a role classification. Omit the filter to include every role. |

---

## Decisions Log

| # | Decision | Rationale | Date |
|:--|:---------|:----------|:-----|
| 1 | One search + one get-by-id per noun (no operation enum) | Parameter sets diverge enough that separate tools are clearer than an operation enum. Search has 10+ filters; get-by-id has 1 required ID. Compare to congressgov where sub-resources share the same congress/billType/billNumber params. | 2026-05-23 |
| 2 | Expose `include` on both search and detail tools | The API's inline enrichment model eliminates N+1 calls for common patterns (bills+sponsorships, bills+actions, bills+votes). More efficient than separate sub-resource tools. | 2026-05-23 |
| 3 | Implement committees and events despite experimental status | Better to expose experimental coverage with explicit warnings than to omit entirely. Agents can communicate limitations accurately when `coverageNote` is in the output. | 2026-05-23 |
| 4 | `openstates_list_jurisdictions` and `openstates_get_jurisdiction` as full tools | Session identifier discovery is a genuine agent workflow need, not just reference data. Tools make this a first-class operation rather than forcing agents to know OCD-IDs upfront. | 2026-05-23 |
| 5 | Separate geo-lookup tool (`openstates_get_legislators_by_location`) | `/people.geo` is a distinct endpoint with lat/lng inputs vs. the text-filter model of `/people`. Combining them into one tool would muddle the input schema significantly. | 2026-05-23 |
| 6 | No built-in address geocoding | Out of scope — this server wraps Open States, which only takes coordinates. Callers can use NWS weather server (already in ecosystem) or other geo tools to get coordinates from an address. | 2026-05-23 |
| 7 | Require a configured API key | Live v3 requests require authentication. Public archive, roster and bill-document downloads use separate credential-free requests. | 2026-05-23 |
| 8 | No SDK dependency | No official JS/TS SDK exists for Open States v3. The API is straightforward REST — native fetch with typed wrappers is sufficient and avoids adding an unmaintained dependency. | 2026-05-23 |
| 9 | `jurisdiction` resource at `openstates://jurisdiction/{+jurisdiction_id}` | Stable, injectable context for jurisdiction metadata. Session identifiers and coverage dates are useful pre-conversation context that clients can inject without a tool call. Same pattern as `congressgov`'s `congress://current`. | 2026-05-23 |
| 10 | Naming aligned with congressgov-mcp-server conventions | `openstates_` prefix, `{server}_{verb}_{noun}` pattern, same annotation set. The two servers are domain peers — consistent naming reduces cognitive load when both are active. | 2026-05-23 |
| 11 | Normalize recognized jurisdiction names to abbreviations | A full state name paired with a chamber can fail on committee search. Other routes compare names case-sensitively, so the same mapping now applies across the service. | 2026-07-16 |
| 12 | `listJurisdictions` merges pages internally to keep the one-call inventory promise | The `state` set (56) outgrew the upstream `per_page` ceiling of 52, so one page can no longer return the full inventory. The default page-1 request fetches and merges the bounded set of pages, mirroring the `legislature` union reassembly; large collections fall through to plain pagination. | 2026-07-16 |
| 13 | Jurisdiction resource declares the same typed `not_found` contract as the tool | The service always throws on a non-OK response, so the resource's `if (!jurisdiction)` guard was dead code — a real 404 bypassed it and leaked upstream. Catching the service `NotFound` and rethrowing via `ctx.fail` aligns the resource's error surface with `openstates_get_jurisdiction`. | 2026-07-16 |
| 14 | `search_bills` builds `appliedFilters` and the empty-result notice from one record | The two surfaces had drifted apart and each omitted filters the query was actually issued with, so a zero-result answer named a cause that was not the cause. Deriving both from a single object makes divergence impossible; the notice takes the subset that narrows matching, since `sort`/`page`/`per_page` cannot explain a zero result and `include` is not a filter. | 2026-07-31 |
| 15 | Unrecognized `jurisdiction` is diagnosed locally against the covered inventory | `/bills` answers an unrecognized jurisdiction with HTTP 200 and zero rows, identical to a genuine no-match, so upstream offers nothing to key on. The abbreviation set behind the existing `/committees` name map already enumerates all 56 jurisdictions, so the check reuses it (plus an OCD-ID pattern) rather than introducing a second inventory. Map and check moved together into `services/openstates/jurisdiction-inventory.ts` — static data and pure predicates, with no reason to sit inside an HTTP client carrying module-level rate-limit and budget state. It only shapes the recovery hint on an already-empty result — the request still goes upstream unchanged, so a form the map does not know is never blocked. | 2026-07-31 |
| 16 | Preserve federal records alongside state legislators | Both tiers can use the same chamber classifications. The upstream jurisdiction classification supplies the tier for labels and counts, including where federal representation varies. | 2026-07-31 |
| 17 | `CompactJurisdiction.classification` is optional and shared | The field is on the wire for every embedded jurisdiction (bill, person, committee, event), so declaring it once is accurate. Optional keeps the widening additive: the tools whose output schemas do not declare it are unchanged, since Zod strips what a schema omits. | 2026-07-31 |
| 18 | `jurisdiction` moved from a handler guard to a required input schema field on `search_people`, `search_committees`, and `search_events` | The requirement was already unconditional, but lived only in the handler, so `tools/list` advertised `required: []` and a schema-reading client had no signal. `z.string().min(1)` puts it in `required` and makes the invalid call unconstructible. The trade is accepted deliberately: the rejection moves from a typed `jurisdiction_required` error carrying `data.reason` and a recovery hint to a plain input-validation error, and the discovery pointer to `openstates_list_jurisdictions` that the removed recovery hint carried now lives in each tool's description, which reaches the client in the same `tools/list` payload. `search_bills` is excluded — its `jurisdiction`-or-`q` rule is a genuine either/or that JSON Schema `required` cannot express. | 2026-07-31 |
| 19 | `search_people` drops the advertised `party` filter from its description instead of gaining one | The description had claimed a `party` filter since before the schema was written, and no such input ever existed — a model constructing `party` had it silently dropped and got an unfiltered page back. Upstream `/people` takes no `party` parameter, so a real filter would have to run over the fetched page, which desyncs the reported `max_page` from what the caller receives. Withdrawing an unimplemented claim is the honest fix; the filter is a separate feature with a pagination decision attached. `party` stays in the output schema — it is a genuine per-record field. | 2026-07-31 |
| 20 | Test files stub the service accessor through `importOriginal` rather than replacing the module | A one-key `vi.mock` factory *is* the module for that file, so every other export of `openstates-service.ts` arrives as `undefined` and any second symbol a definition imports throws at call time — across all eighteen files at once, with a `TypeError` naming the symbol rather than the mock. Spreading the real module and overriding only `getOpenStatesApiService` keeps existing `vi.mocked(...)` assertions intact while leaving the module's other exports reachable. | 2026-07-31 |
| 21 | An empty required string is rendered by omitting its punctuation, never by substituting a placeholder | Open States sends `""` for fields typed as required non-nullable strings — abstract/version/document `note`, version/document `date`, `VoteEvent.start_date`, `BillAction.date`, and a legislative session's `classification`, `start_date`, and `end_date` — so `""` passes output validation and reaches `format()` intact. Each segment therefore composes as a suffix carrying its own separator, and the session range selects a whole value across four cases (`start–end`, `from start`, `until end`, omitted). An absent session endpoint renders as `from`/`until` rather than `–present` or `(ongoing)`: every session Open States leaves without an end date concluded years ago, so the empty value is a scrape gap and a "present" marker would assert something the API never said. `structuredContent` is untouched throughout — `""` is the accurate upstream value. | 2026-07-31 |
| 22 | `search_people` takes `jurisdiction` **or** `id` — narrowing decision 18 for this one tool | Decision 18 made `jurisdiction` unconditional because an unscoped search scans all 56 jurisdictions and exceeds the upstream timeout. An `id` lookup does not scan — it names records — so it bounds the query on its own, and since `/people` has no per-person detail route it is the only way to resolve the person IDs this server already emits. What decision 18 bought and this gives back is the machine-readable half: `required` takes one field list, not a choice, so neither field appears in it and the tool description is the only surface that carries the rule to a client before the call. A top-level `anyOf` of `required` lists could carry it in JSON Schema, and is deliberately not used — strict function-calling bridges reject a top-level `anyOf`, which would cost tool registration for those clients to document a constraint the server still enforces. Which layer enforces it is decision 24. | 2026-07-31 |
| 23 | Fields that arrive as `""` say so in `.describe()`; their types are left alone | Decision 21 fixed how an empty required string *renders*; a client reading `structuredContent` never sees that rendering, and `{"date": ""}` under a description reading `Version date.` is indistinguishable from a malformed record or a dropped field. Every output field Open States sends empty — or that this server's normalization substitutes `''` for when a key is absent — now documents the empty case, with a figure where the rate is high enough to act on (`LegislativeSession.classification` is empty on 299 of 1076 sessions, and 13 jurisdictions carry one on no session at all). Session endpoints additionally say an absent date is unknown rather than ongoing, since every observed one belongs to a session that concluded years ago. Widening the fields to `.nullable()`/`.optional()` and normalizing `""` away was rejected: it discards the difference between a value upstream left blank and a key it never sent, and breaks every client parsing the current contract to fix what is a documentation gap. | 2026-07-31 |
| 24 | Use a typed `missing_scope` handler guard for bill and people searches (superseded by 25) | The guard provided a recovery hint, but clients validating errors against the then success-only output schema could obscure the original input mistake. | 2026-07-31 |
| 25 | Validate both scope pairs with cross-field refinements | Bill search requires `jurisdiction` or `q`. People search requires `jurisdiction` or `id`. The descriptions state each choice because a single JSON Schema `required` list cannot express it. Since mcp-ts-core 0.13.29, read-only dispatch removes an optional `""` when the field rejects that value and accepts omission. People search also treats `id: []` as omitted. The pair is checked after repair, so two blanks still fail with the scope message. Required blanks, blank ID entries and whitespace-only search scopes remain invalid. | 2026-07-31 |
| 26 | A rate cap is `rate_limited` with `retryable: true` and `retryAfter` when the wait is known. | Retrying inside the call can spend more quota or run past the client's timeout. Excluding `RateLimited` from `isTransient` leaves the next attempt to the caller. The server's budget guard supplies the wait in seconds. An upstream 429 can omit the reset time, in which case recovery says the wait is unknown. | 2026-10-28 |
| 27 | The jurisdiction resource template is `{+jurisdiction_id}` and the handler decodes the value once | The SDK compiles `{var}` to `[^/,]+`, which cannot route the slash-delimited OCD ID the list tool returns, and passes matched values undecoded, so percent-encoded forms and multi-word names reached upstream as literal `%2F` / `%20`. Reserved expansion matches `.+`; a single decode in the handler (not a `params` transform, which would break `resources/templates/list` serialization) makes every form the tools accept read the same resource, and a malformed escape fails as a validation issue rather than an internal error. | 2026-10-28 |
| 28 | `get_bill` validates `openstates_id` locally and sends only the canonical route | The value was concatenated into the request path unvalidated, so an incomplete ID spent a shared-key request and returned a `not_found` whose recovery described the other lookup mode. The handler now resolves the value the way the URL builder does, accepts only `ocd-bill/<uuid>` (lowercased) or a three-part `<jurisdiction>/<session>/<bill_id>` path, and rejects the rest as `invalid_openstates_id` with no upstream call; `not_found` is reserved for well-formed IDs and paths upstream does not hold. | 2026-10-28 |
| 29 | Every upstream string in `content[]` goes through the framework Markdown encoders: `escapeMarkdownInline` for text, `markdownLink`/`markdownImage` for URL fields, session identifiers as code spans; `appliedFilters` renders as JSON in an inline code span; the authored `coverageNote` stays prose | Raw interpolation let upstream text change Markdown structure, so `content[]` did not read back what `structuredContent` carries. | 2026-10-28 |
| 30 | `legislature` resolves to the `upper` + `lower` + `legislature` union with a lazy third arm | Upstream `legislature` matches only unicameral members, so passing it through returns nothing for bicameral jurisdictions. Fetching the third arm lazily keeps bicameral cost unchanged; always fetching three arms and a static unicameral list were rejected. | 2026-10-28 |
| 31 | The server publishes `skills/openstates-guide` via `createApp({ skills: 'skills' })` | Identifier chains, session pinning, vote-event reading, roster scans, and request budgeting are cross-tool knowledge no single tool description carries. The skill ships in the npm package, the Docker image, and the `.mcpb`. | 2026-10-28 |
| 32 | Page distinct people and matching committees after filtering | Alternate names can multiply a person across upstream pages. A committee member can appear on any roster page. Counting before filtering misstates totals and can hide matches. | 2026-12-29 |
| 33 | Open a sole bill version automatically and otherwise return choices | Repeated labels and missing dates make automatic version ranking unreliable. An explicit document ID keeps successive pages tied to the selected source. | 2026-12-29 |
| 34 | Give each session archive its own canvas and publish the ID after successful import | Sessions reuse table names. Separate canvases prevent a new load from replacing existing work. A query against a half-loaded session would return wrong counts, so a slow import answers `loading` without an ID. Missing roster data leaves the original vote and sponsorship records usable. | 2026-12-29 |
