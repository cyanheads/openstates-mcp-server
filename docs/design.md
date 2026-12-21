# openstates-mcp-server — Design

## MCP Surface

All tools are read-only, idempotent, and query an external API.
Annotations on every tool: `readOnlyHint: true`, `idempotentHint: true`, `openWorldHint: true`.

### Tools

| Name | Description | Key Inputs | Annotations |
|:-----|:------------|:-----------|:------------|
| `openstates_search_bills` | Search bills by full-text query or jurisdiction/session/filter combination. | `jurisdiction`, `q`, `session`, `chamber`, `subject`, `sponsor`, `sort`, `include` | readOnly, idempotent, openWorld |
| `openstates_get_bill` | Fetch full bill detail including actions, sponsorships, votes, documents, and versions. | `jurisdiction`, `session`, `bill_id` (or `openstates_id`) | readOnly, idempotent, openWorld |
| `openstates_search_people` | Search legislators by name, jurisdiction, chamber, or district, or fetch specific people by OCD person ID. | `jurisdiction`, `id`, `name`, `org_classification`, `district`, `include` | readOnly, idempotent, openWorld |
| `openstates_get_legislators_by_location` | Find legislators representing a geographic coordinate. | `latitude`, `longitude`, `include` | readOnly, idempotent, openWorld |
| `openstates_search_committees` | List committees for a jurisdiction, optionally filtered by chamber or parent. **Experimental — not all states have committee data.** | `jurisdiction`, `classification`, `chamber`, `include` | readOnly, idempotent, openWorld |
| `openstates_get_committee` | Fetch committee detail including membership roster. **Experimental — not all states have committee data.** | `committee_id` | readOnly, idempotent, openWorld |
| `openstates_search_events` | Search hearings, floor sessions, and committee meetings in a jurisdiction. **Experimental — most states lack event data.** | `jurisdiction`, `after`, `before`, `require_bills`, `include` | readOnly, idempotent, openWorld |
| `openstates_get_event` | Fetch event detail including agenda, participants, and associated bills. **Experimental — most states lack event data.** | `event_id` | readOnly, idempotent, openWorld |
| `openstates_list_jurisdictions` | List all covered jurisdictions with session metadata and coverage dates. | `classification`, `include` | readOnly, idempotent, openWorld |
| `openstates_get_jurisdiction` | Fetch full jurisdiction detail including all legislative sessions and their identifiers. | `jurisdiction_id` | readOnly, idempotent, openWorld |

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

An MCP server wrapping the [Open States API v3](https://v3.openstates.org/) — a comprehensive source for US state legislative data maintained by Open States (formerly Sunlight Labs). Covers all 50 states, DC, and 5 US territories (American Samoa, Guam, Northern Mariana Islands, Puerto Rico, and the US Virgin Islands): bills, legislators, committees, events, and jurisdictions.

**Target users:** Agents performing state-level policy research, civic technology, constituent-to-legislator matching, legislative tracking, journalism, and advocacy.

**State-level complement to `congressgov-mcp-server`:** This server covers state legislatures; congressgov covers the US Congress. Tool naming follows the same `{server}_{verb}_{noun}` pattern. Both are read-only, browse-and-filter APIs with no destructive surface.

**Key API characteristics:**
- API key required via `X-API-KEY` header (free registration at open.pluralpolicy.com)
- Full-text search (`q`) available on bills — this distinguishes it from the Congress.gov API
- Bills search requires either a `jurisdiction` or a full-text `q` parameter
- Data sourced from legislative scrapers — may lag official source by hours/days
- Committees and events support is described as "experimental" in docs; not all states have coverage
- Pagination: page/per_page (1-indexed), API default per_page=10, max per_page=20; response includes `max_page` and `total_items`
- Jurisdiction IDs follow the OCD-ID format: `ocd-jurisdiction/country:us/state:wa/government`
- Session identifiers vary by state: `2025`, `2025-2026`, `2025rs`, `2025s1`, etc.

---

## Requirements

- Read-only access to all Open States endpoints
- API key authentication via `X-API-KEY` header (free; the default tier allows 10 requests/minute and 250/day, counted in fixed UTC windows with rejected requests included)
- Page/per_page pagination (1-indexed; responses return `max_page` and `total_items`)
- `include` parameter support to request related data inline (avoid N+1 patterns)
- Geo-to-legislator lookup (`/people.geo`) — high-value constituent feature
- Jurisdiction and session ID handling — guide agents toward valid identifiers via `openstates_list_jurisdictions` / `openstates_get_jurisdiction`
- Graceful handling of experimental committee/event coverage — note in descriptions that not all states have data
- Committees and events: flag in tool descriptions that state coverage is partial

---

## Domain Mapping

| Noun | Operations Available | API Endpoint |
|:-----|:--------------------|:-------------|
| Bill | search (full-text + filters), get-by-path, get-by-ocd-id | `GET /bills`, `GET /bills/{jur}/{session}/{id}`, `GET /bills/ocd-bill/{id}` |
| Person | search (name/jurisdiction/chamber/district), lookup by ID, geo-lookup | `GET /people`, `GET /people.geo` |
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
| "What committees is Senator Smith on?" | `openstates_search_people` (name + jurisdiction) → `openstates_search_committees` |
| "What's on the committee agenda this week?" | `openstates_search_events` (jurisdiction + after=today + require_bills=true) |
| "Track bills mentioning 'climate' in WA" | `openstates_search_bills` (jurisdiction=wa + q="climate") |
| "What sessions does Oregon have?" | `openstates_get_jurisdiction` (ocd-id for Oregon) → legislative_sessions |
| "Who are the senators in Texas?" | `openstates_search_people` (jurisdiction=tx + org_classification=upper) |
| "What committees exist in the WA House?" | `openstates_search_committees` (jurisdiction=wa + chamber=lower) |

---

## Tool Designs

Dispatch accepts `query` for `openstates_search_bills.q` and `jurisdiction` for `openstates_get_jurisdiction.jurisdiction_id`. Each alias has one target. Only the canonical name appears in `tools/list`, and sending both spellings fails validation even when the values match.

### 1. `openstates_search_bills`

The primary entry point. Supports both full-text and structured filtering.

**Description:** Search state legislative bills across all covered US jurisdictions. Supports full-text search, jurisdiction/session filtering, subject tags, sponsor lookups, and sort order. Either `jurisdiction` or `q` (full-text) is required — combining both is common and recommended for precision. Include `actions`, `sponsorships`, or `votes` via the `include` parameter to avoid follow-up calls for the most common enrichments.

**Input schema:** either `jurisdiction` or `q` is required — enforced by a cross-field refinement on the input object, so a call carrying neither fails input validation. Field *shape* stays in the schema too: `.min(1)` on both rejects an empty string, which `!== undefined` would otherwise let through the refinement and into an unscoped upstream query.

| Param | Type | Description |
|:------|:-----|:------------|
| `jurisdiction` | `string` optional (`.min(1)`) | State name or OCD-ID (e.g., `"Washington"`, `"wa"`, or `"ocd-jurisdiction/country:us/state:wa/government"`). Required unless `q` is provided. |
| `q` | `string` optional (`.min(1)`) | Full-text search across bill titles, abstracts, and text. Required unless `jurisdiction` is provided. |
| `session` | `string` optional | Session identifier (e.g., `"2025"`, `"2025-2026"`). Use `openstates_get_jurisdiction` to discover valid session identifiers for a state. Omit for all sessions. |
| `chamber` | `z.enum(['upper', 'lower'])` optional | Filter by originating chamber. |
| `classification` | `string` optional | Bill classification: `"bill"`, `"resolution"`, `"constitutional amendment"`, etc. |
| `subject` | `array(string)` optional | Filter to bills tagged with one or more subject categories. |
| `sponsor` | `string` optional | Filter by sponsor name or OCD person ID. |
| `sponsor_classification` | `string` optional | Filter sponsor type: `"primary"`, `"cosponsor"`. |
| `sort` | `z.enum(['updated_asc', 'updated_desc', 'first_action_asc', 'first_action_desc', 'latest_action_asc', 'latest_action_desc'])` default `updated_desc` | Sort order. Use `latest_action_desc` for "what's moving now." |
| `action_since` | `string` optional | ISO 8601 date — only bills with an action after this date. |
| `updated_since` | `string` optional | ISO 8601 date — only bills updated after this date. |
| `created_since` | `string` optional | ISO 8601 date — only bills first entered in Open States after this date. Finds newly-introduced bills, as opposed to recently-updated or recently-acted-on. |
| `include` | `array(z.enum(['sponsorships', 'abstracts', 'other_titles', 'other_identifiers', 'actions', 'sources', 'documents', 'versions', 'votes', 'related_bills']))` optional | Related data to inline. `sponsorships` and `actions` cover most research needs without a separate `openstates_get_bill` call. |
| `page` | `number` default 1 | Page number (1-indexed). |
| `per_page` | `number` default 10 max 20 | Results per page. API default is 10; set to 20 for maximum per-request coverage. |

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

Both bill tools expose the same vote event shape. The voting body and motion classifications come from the vote record. Missing metadata stays missing, and an explicitly empty classification array stays empty.

```ts
type BillVoteEvent = {
  id: string; motion_text: string; start_date: string;
  result: string; identifier: string;
  organization?: { id?: string | null; name?: string | null; classification?: string | null } | null;
  motion_classification?: string[] | null;
  counts: Array<{ option: string; value: number }>;
  votes: Array<{ option: string; voter_name: string; voter?: { id: string; name: string } }>;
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
    when: "The active key hit a minute, hour or day cap, or the server spent its daily budget.",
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

**Empty-result recovery covers every filter.** `appliedFilters` echoes each parameter the query
carried — `jurisdiction`, `q`, `session`, `chamber`, `classification`, `subject`, `sponsor`,
`sponsor_classification`, the three date filters, plus `sort`/`page`/`per_page` — and the notice
enumerates the subset that narrows the result set from that same record, so the two surfaces cannot
disagree. `sort`, `page`, and `per_page` are echoed but left out of the notice (none changes which
bills match), and `include` appears in neither: it selects inline related data rather than
filtering. Paging past the end is a separate, typed `invalid_page` error, not a zero-result case —
upstream 404s with the valid range, which the tool surfaces before the notice path is reached.

---

### 2. `openstates_get_bill`

A path 404 can mean the session identifier is wrong. The server checks the resolved jurisdiction’s `legislative_sessions` from cache, then makes at most one request with the bill lookup’s key and remaining budget. The check gets up to three seconds and stops by 55 seconds from the start of the lookup to leave room for the client to receive the error. A complete, nonempty list that lacks the exact identifier lets the server name the mismatch and list identifiers by descending start date, undated sessions last. A match or an unavailable or malformed list leaves the original bill error intact. The server never guesses a replacement session or repeats the bill lookup to diagnose a miss.

**Description:** Fetch full detail for a specific state bill. Accepts either the three-part path (`jurisdiction` + `session` + `bill_id`) or a direct OCD bill ID. Use `include` to request votes, actions, sponsorships, documents, and versions in one call rather than searching again.

**Input schema:**
| Param | Type | Description |
|:------|:-----|:------------|
| `jurisdiction` | `string` optional | State name or OCD-ID. Required when using path-based lookup (with `session` + `bill_id`). |
| `session` | `string` optional | Session identifier. Required with `jurisdiction` + `bill_id`. |
| `bill_id` | `string` optional | Bill identifier as used in the legislature (e.g., `"HB 1000"`, `"SB 42"`). Required with `jurisdiction` + `session`. |
| `openstates_id` | `string` optional | OCD bill ID: `ocd-bill/` + UUID, copied from `openstates_search_bills` results. Checked locally (case and surrounding whitespace normalized; a `<jurisdiction>/<session>/<bill_id>` path is also accepted) — any other value fails with `invalid_openstates_id` before a request is issued. Alternative to the three-part path. Provide either `openstates_id` OR the (`jurisdiction` + `session` + `bill_id`) triple. |
| `include` | `array(enum)` optional | Same options as search: `sponsorships`, `actions`, `votes`, `abstracts`, `other_titles`, `other_identifiers`, `documents`, `versions`, `related_bills`. Default behavior returns core bill fields only. |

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
  openstates_url: string;
  // When included:
  sponsorships?: Array<{
    id: string; name: string; entity_type: string;
    primary: boolean; classification: string;
    person?: CompactPerson;
  }>;
  actions?: Array<{
    id: string; description: string; date: string;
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
    when: "The active key hit a minute, hour or day cap, or the server spent its daily budget.",
    recovery: 'Wait the number of seconds in retryAfter, then retry the same call unchanged.' },
]
```

---

### 3. `openstates_search_people`

**Description:** Search state legislators and officials by name, jurisdiction, chamber, or district, or fetch specific people by OCD person ID. Party is reported on every result but is not a filter — `/people` has no `party` query parameter. Supports name substring matching. Use `org_classification` to target a role type. Returns compact person records; use `include=offices` to get contact information, `include=links` for social/website links.

**Input schema:** either `jurisdiction` or `id` is required — enforced by a cross-field refinement on the input object, so a call carrying neither fails input validation. `.min(1)` on `jurisdiction` and on `id` (and on each of its entries) rejects an empty string or an empty array, neither of which the refinement catches on its own.

| Param | Type | Description |
|:------|:-----|:------------|
| `jurisdiction` | `string` optional (`.min(1)`) | State name or OCD-ID. Required unless `id` is provided — an unscoped search spans all 56 jurisdictions and exceeds the upstream timeout. |
| `id` | `array(string)` optional (`.min(1)`) | OCD person IDs, sent as one repeated `id=` parameter per entry. Required unless `jurisdiction` is provided: it bounds the query by naming records rather than by scanning one, so it needs no jurisdiction alongside it. |
| `name` | `string` optional | Name or partial name to match (case-insensitive substring). |
| `org_classification` | `z.enum(['legislature', 'executive', 'lower', 'upper', 'government'])` optional | Filter by role type. `upper` = Senate/upper chamber; `lower` = House/lower chamber; `executive` = governors and executive officials; `legislature` = every legislator, resolved server-side to the `upper` + `lower` + `legislature` union (see below). Omitting the filter returns every officeholder, executive included — not equivalent to `legislature`. |
| `district` | `string` optional | District label (e.g., `"1"`, `"37"`, `"At-Large"`). District formats vary by state. |
| `include` | `array(z.enum(['other_names', 'other_identifiers', 'links', 'sources', 'offices']))` optional | `offices` includes phone, fax, and address. `links` includes website and social links. |
| `page` | `number` default 1 | Page number. |
| `per_page` | `number` default 10 max 20 | Results per page. API default is 10; set to 20 for maximum per-request coverage. |

**Output:**
```ts
{
  results: Array<{
    id: string;           // OCD person ID
    name: string;
    party: string;        // Primary party label. NOTE: verify against actual API response — upstream
                          // may return a `party` array; normalize to string (primary entry) in service layer.
    current_role: {
      title: string;
      org_classification: string;
      district: string | null;
    } | null;
    jurisdiction: { id, name };
    given_name: string;
    family_name: string;
    email: string;
    openstates_url: string;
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
    when: 'Open States rejected the request as not found — page is past the last page for this query',
    recovery: 'Request a page within the max_page bound returned by a previous call; the error message names the valid range.' },
  { reason: 'rate_limited', code: RateLimited, retryable: true,
    when: "The active key hit a minute, hour or day cap, or the server spent its daily budget.",
    recovery: 'Wait the number of seconds in retryAfter, then retry the same call unchanged.' },
]
// The jurisdiction-or-id rule is an input-schema refinement, not a contract entry — it is rejected
// during input validation, so no `missing_scope` reason exists to declare.
// Empty results are NOT an error — return results: [] with pagination.
// Only throw for invalid inputs or upstream failures.
```

**Decision — person IDs are resolved by a filter on this tool, not by a `get_person` tool.** Person
IDs leave the server through three surfaces — search results, `get_bill` sponsorships, and
`get_committee` memberships — and upstream offers no `/people/{id}` detail route to feed them back
into (verified: it answers 404). `/people` takes `id` as a repeatable query parameter instead —
`?id=A&id=B` returns both people, `?id=A,B` returns none — so the batch is the upstream's own shape
and a per-ID detail tool would wrap the same filter one ID at a time while losing it. An unknown or
malformed ID is HTTP 200 with zero rows rather than an error, and an ID paired with a jurisdiction
that person does not belong to matches nothing, so the empty-result notice names both cases when
`id` is set.

**Decision — `legislature` is a server-side union, not a passthrough.** Upstream accepts
`org_classification=legislature` (it is in the API's own `OrgClassification` enum) but matches
only members of unicameral bodies: in bicameral jurisdictions every legislator's role is
`upper` or `lower`, so the filter returns an empty set, while Nebraska's senators (49) and the
DC Council (13) carry `legislature` roles and have no `upper`/`lower` members. (Guam and the
Virgin Islands are modeled unicameral but return no members.) The service resolves the value
to the `upper` + `lower` + `legislature` union. The `legislature` arm is fetched lazily: for a
jurisdiction-scoped query only when both chamber heads come back empty, so bicameral calls cost
what they did before (two for page 1, at most four deep) and a unicameral one costs three (four
deep); an unscoped `id` lookup, which can span both shapes, fetches all three heads at once.
Always fetching three arms (a request added to 52 of 56 jurisdictions) and a static unicameral
list (which cannot decide an `id` lookup) were rejected. Omitting the filter is **not** a valid alias — measured live
for WA, `upper` (49) + `lower` (98) + `executive` (4) = 151 = exactly the omitted total, so
omitting returns every officeholder including the executive branch, a different set from "all
legislators". The value stays in the enum: it is the natural way to ask the question, and
removing an accepted input would break callers.

**Decision — the union is sliced, and the arm totals are fetched before any page.** Two
upstream constraints (both measured, neither in `openapi.json`) shape this: `per_page` is
capped at 50 (HTTP 400 above it), and any `page` past a chamber's `max_page` is an HTTP 404
(`invalid page, must be in [1, N]`). The 404 rules out mapping a requested window straight onto
each chamber's index space — a chamber's legal page range is unknowable until its total is
known. So page 1 of each arm (`upper` and `lower` always, `legislature` per the lazy rule above; the only always-legal request) is fetched up front; it yields
the totals and doubles as the head of the union, after which every page request is legal by
construction. The caller's window is then sliced out of the *merged* set — never by threading
the caller's `page`/`offset` into each chamber query, which would skip that many records in
both and silently drop legislators as the caller pages. Costs two upstream calls for the common
first page of a bicameral jurisdiction (three for a unicameral one) and at most four for a deep one, rather than draining any arm.

---

### 4. `openstates_get_legislators_by_location`

High-value constituent lookup — no equivalent in congressgov-mcp-server (which uses state/district instead).

**Description:** Find every legislator representing a geographic coordinate. Pass a latitude and longitude to get the state legislators (and potentially governor/executive officials) for that location, plus its two US Senators and its US Representative. Useful for constituent-to-representative matching, address-based policy research, and electoral boundary analysis.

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
    party: string;        // Normalized from upstream (see people search output note on party array)
    current_role: { title, org_classification, district } | null;
    jurisdiction: { id, name, classification? };  // "state" | "country" — the tier discriminator
    given_name: string;
    family_name: string;
    email: string;
    openstates_url: string;
    offices?: Array<{ name, classification, voice?, fax?, address? }>;
    links?: Link[];
    other_names?: Array<{ name, note }>;
    other_identifiers?: Array<{ identifier, scheme }>;
    sources?: Link[];
  }>;
  count: number;
  stateCount: number;      // jurisdiction.classification === "state"
  federalCount: number;    // jurisdiction.classification === "country"
  coverage_note?: string;  // Present when results are empty — explains why (e.g., outside US boundaries)
}
```

**Output note:** When no legislators are found for a valid coordinate (ocean, outside US), return `legislators: [], count: 0` — not an error. Add a `coverage_note` string field to the output to carry context when results are empty (e.g., "No legislators found for this coordinate. Verify the location is within a US state, DC, or one of the 5 US territories.").

**Two tiers, disclosed not filtered.** `/people.geo` answers with the coordinate's federal delegation — two US Senators and one US Representative — alongside its state legislators. `current_role.org_classification` is `upper`/`lower` for both tiers, so only `jurisdiction.classification` (`"state"` vs `"country"`) separates them. That field reaches the output schema, the `stateCount`/`federalCount` enrichment, and a per-legislator label in `format()`; the federal records are the tool's only path to a coordinate's full representation, so nothing is dropped. A caller wanting one tier is better served by an optional `tier` filter than by removing data — not implemented, and not needed for disclosure.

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
    when: "The active key hit a minute, hour or day cap, or the server spent its daily budget.",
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
    memberships?: Array<{
      person_id: string;
      person_name: string;
      role: string;
      person?: CompactPerson;
    }>;
    links?: Link[];
    sources?: Link[];
  }>;
  pagination: { page, per_page, max_page, total_items };
  coverage_note?: string;  // "Committee data is experimental — not all states have coverage."
}
```

**Errors:**
```ts
errors: [
  { reason: 'upstream_timeout', code: Timeout,
    when: 'Open States did not answer within the per-request timeout — the query is too broad.',
    recovery: 'Narrow the request: keep the jurisdiction, add chamber or classification, and drop any include values you do not need.' },
  { reason: 'invalid_page', code: NotFound,
    when: 'Open States rejected the request as not found — page is past the last page for this query.',
    recovery: 'Request a page within the max_page bound returned by a previous call; the error message names the valid range.' },
  { reason: 'rate_limited', code: RateLimited, retryable: true,
    when: "The active key hit a minute, hour or day cap, or the server spent its daily budget.",
    recovery: 'Wait the number of seconds in retryAfter, then retry the same call unchanged.' },
]
// Empty results are NOT an error — return results: [] with pagination.
// The coverage_note field in output communicates the experimental coverage gap to the agent.
```

---

### 6. `openstates_get_committee`

**Description:** Fetch full committee detail by OCD organization ID. Returns name, classification, and membership roster when `include=memberships` is requested. Obtain the `committee_id` from `openstates_search_committees`.

**Input schema:**
| Param | Type | Description |
|:------|:-----|:------------|
| `committee_id` | `string` required | OCD organization ID (e.g., from `openstates_search_committees` results). |
| `include` | `array(z.enum(['memberships', 'links', 'sources']))` optional | `memberships` includes the full member roster with roles. |

**Output:** Single committee record matching the Committee schema above.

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
    when: "The active key hit a minute, hour or day cap, or the server spent its daily budget.",
    recovery: 'Wait the number of seconds in retryAfter, then retry the same call unchanged.' },
]
```

---

### 7. `openstates_search_events`

**Description:** Search hearings, floor sessions, and committee meetings. Event coverage is experimental — not all states publish event data to Open States. Use `after` and `before` to scope to a date range. Set `require_bills=true` to filter to events with bills on the agenda, which is the most useful filter for tracking legislation through committee.

**Input schema:**
| Param | Type | Description |
|:------|:-----|:------------|
| `jurisdiction` | `string` required (`.min(1)`) | State name or OCD-ID. The API rejects requests that omit it (`400 must provide 'jurisdiction' parameter`) — there is no all-states event search, so the schema rejects a call that omits it. |
| `after` | `string` optional | ISO 8601 datetime — events starting after this time. Use to find upcoming hearings. |
| `before` | `string` optional | ISO 8601 datetime — events starting before this time. |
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
    end_date: string;
    status: string;
    jurisdiction: { id, name };
    location?: { name, url, coordinates };
    links?: Link[];
    sources?: Link[];
    media?: Array<{ note, date, classification, offset?, links: Link[] }>;
    documents?: Array<{ note, date, classification, links: Link[] }>;
    participants?: Array<{ name, entity_type, role?, organization?, person? }>;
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
  bill?: { id: string; identifier?: string; session?: string };
  organization?: { id: string; classification?: string };
  person?: { id: string };
  vote?: { id: string };
};
```

Both event tools keep the agenda reference's name and type even when Open States supplies no linked record. Use a linked bill's ID as `openstates_get_bill.openstates_id`, a person ID in the `openstates_search_people.id` array, or a committee's organization ID as `openstates_get_committee.committee_id`. The vote ID identifies the roll call. Bill tools expose roll calls through `include: ["votes"]`. There is no standalone vote lookup.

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
    when: "The active key hit a minute, hour or day cap, or the server spent its daily budget.",
    recovery: 'Wait the number of seconds in retryAfter, then retry the same call unchanged.' },
]
// jurisdiction is enforced by the input schema, so no handler-level reason is needed for it.
// Empty results are NOT an error — return results: [] with pagination.
// The experimental coverage note belongs in the tool description, not as an error condition.
```

---

### 8. `openstates_get_event`

**Description:** Fetch full event detail by OCD event ID. Returns agenda, participants, media links, and associated documents when requested via `include`. Obtain the `event_id` from `openstates_search_events`.

**Input schema:**
| Param | Type | Description |
|:------|:-----|:------------|
| `event_id` | `string` required | OCD event ID (e.g., from `openstates_search_events` results). |
| `include` | `array(z.enum(['links', 'sources', 'media', 'documents', 'participants', 'agenda']))` optional | `agenda` and `participants` are most useful. |

**Output:** Single event record matching the Event schema from `openstates_search_events`:
```ts
{
  id: string;
  name: string;
  description: string;
  classification: string;
  start_date: string;
  end_date: string;
  status: string;
  jurisdiction: { id: string; name: string };
  location?: { name: string; url?: string; coordinates?: unknown };
  links?: Link[];
  media?: Array<{ note: string; date: string; classification: string; offset?: number; links: Link[] }>;
  documents?: Array<{ note: string; date: string; classification: string; links: Link[] }>;
  sources?: Link[];
  participants?: Array<{ name: string; entity_type: string; role?: string; organization?: unknown; person?: unknown }>;
  agenda?: Array<{
    description: string;
    classification: string[];
    subjects: string[];
    related_entities: AgendaRelatedEntity[];
  }>;
}
```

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
    when: "The active key hit a minute, hour or day cap, or the server spent its daily budget.",
    recovery: 'Wait the number of seconds in retryAfter, then retry the same call unchanged.' },
]
```

---

### 9. `openstates_list_jurisdictions`

**Description:** List all jurisdictions covered by Open States — all 50 states, DC, and 5 US territories (American Samoa, Guam, Northern Mariana Islands, Puerto Rico, and the US Virgin Islands): 56 in total, returned complete in one default call. Returns coverage metadata: latest bill update time, latest people update time, and optionally all legislative sessions with their identifiers. Use this when you need to discover valid session identifiers for a state before calling `openstates_search_bills` with a `session` filter.

**Input schema:**
| Param | Type | Description |
|:------|:-----|:------------|
| `classification` | `z.enum(['state', 'municipality', 'country'])` default `state` | Filter to states only (default), municipalities, or all. Most users want `state`. |
| `include` | `array(z.enum(['organizations', 'legislative_sessions', 'latest_runs']))` optional | `legislative_sessions` includes all session identifiers and date ranges — use this to discover valid `session` values for bill searches. |
| `page` | `number` default 1 | |
| `per_page` | `number` default 52 (upstream max) | Upstream page size. The default call returns the complete 56-jurisdiction inventory in one response — the service fetches and merges the pages when the set exceeds one page, since the upstream `per_page` ceiling of 52 no longer covers all 56. |

**Complete-inventory merge:** The `classification=state` collection (56) has outgrown the upstream `per_page` ceiling of 52 (`per_page=60` → HTTP 400 `invalid per_page, must be in [1, 52]`), so a single page can no longer return the full set. For the default full-inventory request (page 1) whose complete set spans a bounded number of pages, `listJurisdictions` fetches the remaining page(s) and merges them into one synthesized response — the same reassembly the `legislature` chamber union uses. Explicit deep paging (`page > 1`) and collections too large to complete within the bound (municipalities) fall through to plain single-page pagination.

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
    when: "The active key hit a minute, hour or day cap, or the server spent its daily budget.",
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
    when: "The active key hit a minute, hour or day cap, or the server spent its daily budget.",
    recovery: 'Wait the number of seconds in retryAfter, then retry the same call unchanged.' },
]
```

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
| `OpenStatesApiService` | Open States REST API v3 — auth, pagination, response normalization, retry | All tools and the jurisdiction resource |

Single service. The API is one coherent REST API with consistent auth, pagination, and error patterns.

### OpenStatesApiService Design

**Key methods:**
```ts
// Bills
searchBills(params: BillSearchParams): Promise<BillListResponse>
getBillByPath(jurisdiction: string, session: string, billId: string, include?: string[]): Promise<BillDetail>
getBillById(openstatesId: string, include?: string[]): Promise<BillDetail>

// People
searchPeople(params: PeopleSearchParams): Promise<PersonListResponse>
getPeopleByGeo(lat: number, lng: number, include?: string[]): Promise<PersonListResponse>

// Committees
searchCommittees(params: CommitteeSearchParams): Promise<CommitteeListResponse>
getCommittee(committeeId: string, include?: string[]): Promise<CommitteeDetail>

// Events
searchEvents(params: EventSearchParams): Promise<EventListResponse>
getEvent(eventId: string, include?: string[]): Promise<EventDetail>

// Jurisdictions
listJurisdictions(params: JurisdictionListParams): Promise<JurisdictionListResponse>
getJurisdiction(jurisdictionId: string, include?: string[]): Promise<JurisdictionDetail>
```

**Internal concerns:**
- Every tool accepts an optional single-line ASCII `openstatesApiKey`. Omitted and blank values select the required server key, as does the jurisdiction resource. Each upstream attempt uses the selected key in `X-API-KEY`. A supplied key bypasses only the server budget. A 401 on that key raises `invalid_api_key` without fallback. Correct the key or omit it.
- Use trusted clients and servers only. Clients may retain arguments and the configured endpoint receives the key. Redirects are refused. Public results are cached by URL within the tenant, so a hit neither spends quota nor verifies a credential.
- If the service detects a key in the upstream response, it suppresses error detail or rejects the response before caching it. Short keys can overlap with ordinary words in public records, so detection alone cannot establish that an endpoint is trustworthy.
- Pagination uses page/per_page (1-indexed), not offset
- `include` arrays passed as repeated query parameters: `?include=sponsorships&include=actions`
- Use native `fetch` with `withRetry` from `@cyanheads/mcp-ts-core/utils`
- Retry boundary wraps full fetch + parse pipeline
- Backoff: 1.5s base between retries of transient failures (`RateLimited` is excluded from them — see 429 handling)
- Non-OK responses keep the framework's status-based classification: 504 and the service's own deadlines become `upstream_timeout`, a 4xx `detail` from Open States is carried into the message, and 502/503 retry. An HTML body from the JSON API (a block page) is thrown as a non-retryable `ServiceUnavailable`.
- **429 handling:** Open States answers 429 with `{"detail":"exceeded limit of N/min|hour|day: M"}` and no `Retry-After`; the default tier is 10/min and 250/day, counted in fixed UTC windows (the minute, the hour, the UTC day) with rejected requests included. The service throws `RateLimited` with `reason: 'rate_limited'`, `retryable: true`, the `detail` as the message, and `retryAfter` in seconds — the `Retry-After` header when one is sent, otherwise the seconds to the next UTC boundary of the window the `detail` names, and absent when neither is available. The call makes one attempt: `withRetry`'s `isTransient` is the framework default minus `RateLimited`, so a cap is never slept on inside the call (the wait can reach the MCP client's request timeout) and the caller decides whether to wait `retryAfter` and call again. The server's own daily request budget guard throws the same shape, keeping its self-imposed-cap message with `retryAfter` set to the seconds until the limiter frees a slot. Do NOT treat 429 the same as 403 (auth failure).
- **Committee jurisdiction normalization:** `searchCommittees` resolves a full jurisdiction *name* to its abbreviation before calling `/committees` — upstream returns HTTP 500 when a state name is combined with a `chamber` filter, while the abbreviation and OCD-ID forms resolve correctly. A static name→abbreviation map (50 states + DC + 5 territories) keeps this deterministic and adds no request; abbreviations, OCD-IDs, and unrecognized values pass through untouched. Applied only to `searchCommittees` — `/bills`, `/people`, and `/events` return 200 on the same shape and need no normalization.
- **Jurisdiction inventory merge:** `listJurisdictions` completes the advertised one-call inventory internally (see the `openstates_list_jurisdictions` complete-inventory merge above) — the 56-jurisdiction `state` set exceeds the upstream `per_page` ceiling of 52, so the default page-1 request fetches and merges the bounded set of pages into one synthesized response.

---

## Config

| Env Var | Required | Description |
|:--------|:---------|:------------|
| `OPENSTATES_API_KEY` | Yes | API key from [open.pluralpolicy.com](https://open.pluralpolicy.com/accounts/profile/) (free registration) |
| `OPENSTATES_API_BASE_URL` | No | API base URL. Defaults to `https://v3.openstates.org` |
| `OPENSTATES_DAILY_REQUEST_BUDGET` | No | Maximum upstream attempts with the server key per rolling 24 hours (default 250). |

---

## Implementation Order

1. **Config** — `server-config.ts` with Zod schema for `OPENSTATES_API_KEY`, base URL
2. **OpenStatesApiService** — API client with auth, pagination, typed methods, retry
3. **`openstates_list_jurisdictions`** — Check API access on a cold cache. A cached response cannot confirm that a key works.
4. **`openstates_get_jurisdiction`** — Jurisdiction detail; needed to discover session IDs
5. **`openstates_search_bills`** — Core workflow; covers the 80% use case
6. **`openstates_get_bill`** — Bill detail with full include support
7. **`openstates_search_people`** — Legislator discovery
8. **`openstates_get_legislators_by_location`** — Geo lookup; different endpoint shape
9. **`openstates_search_committees`** — Experimental coverage; implement after core is solid
10. **`openstates_get_committee`** — Committee detail
11. **`openstates_search_events`** — Experimental; lowest coverage across states
12. **`openstates_get_event`** — Event detail
13. **Resource** — `openstates://jurisdiction/{+jurisdiction_id}`
14. **Prompts** — `openstates_bill_research`, `openstates_legislator_profile`

Each step is independently testable after the service layer is in place.

**`format()` requirement:** Every tool must implement `format()` returning a markdown twin of `structuredContent`. Different MCP clients forward different surfaces to the model (Claude Code reads `structuredContent`; Claude Desktop reads `content[]` from `format()`). Both must carry the same data — `format()` is not optional and must render all fields the agent needs, not just a count or title. Every upstream string renders through `escapeMarkdownInline`, every URL field through `markdownLink`, and an image URL through `markdownImage`, so a CommonMark parse of `content[]` reads back the value `structuredContent` carries; session identifiers render as a code span.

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
  → returns: state senators and representatives, plus the US Senators and US Representative
    for that coordinate, + contact info — jurisdiction.classification tells the tiers apart
```

Note: This server does not geocode addresses. The caller must provide lat/lng. In practice, Claude can geocode using NWS or other geo tools before calling this endpoint.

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

Unlike the Congress.gov API (browse-only), Open States supports full-text search via `q`. The 80% case is `openstates_search_bills(jurisdiction="WA", q="housing")`. The full-power case adds session, subject, sponsor, date filters. One tool covers both — no need for a separate keyword-search shortcut because `q` is already the convenience parameter.

The one constraint: either `jurisdiction` or `q` must be provided. Cross-state keyword search (`q` only) is valid and useful for tracking legislation across all states.

### `include` as inline enrichment instead of separate detail tools

The Open States API's `include` mechanism lets callers request related data inline on search results. For the most common patterns (bills + sponsorships, bills + actions, bills + votes), this eliminates a follow-up `get_bill` call. The design exposes `include` on both search and detail tools, guided by documentation about what each value adds.

This is a different architecture than congressgov-mcp-server's `operation` enum. With Open States, the base bill detail endpoint returns the same object as search — there's no separate "sub-resource" endpoint per relationship. The `include` pattern is more efficient.

### Separate tools for list and detail across all nouns

Each noun gets a search/list tool and a get-by-id tool rather than a single tool with an `operation` enum. Rationale: the parameters diverge significantly (search has 10+ filters; get-by-id has 1 required param), descriptions differ, and the tools are called in distinct agent contexts. The operation-enum pattern is better when parameter sets significantly overlap (as in congressgov where list + sub-resources share congress/billType/billNumber).

### Jurisdictions as first-class tools (not just reference data)

`openstates_list_jurisdictions` and `openstates_get_jurisdiction` are full tools, not just reference resources. They serve a real agent workflow need: discovering valid session identifiers before filtering bill searches. The jurisdiction resource at `openstates://jurisdiction/{+jurisdiction_id}` also exposes this for injectable context.

### No `people.geo` disambiguation tool needed

A separate "what's my district?" tool was considered but declined — `openstates_get_legislators_by_location` already returns the district as part of `current_role.district` on each legislator. The caller gets all legislators + their districts in one response.

### Committees and events: implement but warn about coverage

Both are described as "experimental" in the official docs ("We are currently working to restore experimental support for committees & events"). The API endpoints exist and work for supported states. Rather than omitting them, tool descriptions and `coverage_note` fields in output explicitly flag the coverage gap so agents can communicate limitations accurately.

### Alignment with congressgov-mcp-server patterns

- Same `{server}_{verb}_{noun}` naming convention
- Same annotation set (`readOnlyHint: true`, `idempotentHint: true`, `openWorldHint: true`) on all tools
- Resources expose the same data as tool `get` operations — complementary access paths
- Prompts for structured research workflows
- Single service class wrapping the full API

Key differences reflect genuine API differences:
- Full-text search exists here (not in Congress.gov) — exposed as `q` parameter
- Geo-lookup (`people.geo`) has no federal equivalent
- OCD-IDs as the identifier system instead of bioguideId/congress/billType
- `include` instead of separate sub-resource operations
- Page/per_page instead of offset/limit pagination

### Field testing blocker

The API requires a valid key — the `test` key is rejected with a 401. Field testing requires a real key registered at open.pluralpolicy.com. Note this as a blocker for the `field-test` skill run; the server must be deployed with a real `OPENSTATES_API_KEY` to exercise live behavior.

---

## Known Limitations

- **Scraper lag:** Data sourced from scrapers, not live legislative feeds. May be hours to days behind the official source depending on state.
- **Committee coverage gaps:** Not all states have committee data. Some states have committee structure but no membership data.
- **Event coverage gaps:** Even fewer states have event/hearing data than committee data.
- **Session identifier variation:** Each state uses its own session identifier scheme. There is no universal "current session" shorthand — agents must look up valid identifiers via `openstates_get_jurisdiction`.
- **Rate caps:** The default tier allows 10 requests/minute and 250/day per key. Callers who omit `openstatesApiKey` or leave it blank share the server key and its local budget. A retryable `rate_limited` error identifies the affected key and includes `retryAfter` when the wait is known. Open States returns 403 for a missing key and 401 for a rejected key.
- **per_page max is 20:** The API's per_page maximum is 20 (default 10). High-volume result sets will require multiple pages; the design surfaces `max_page` and `total_items` so callers can plan pagination.
- **No vote rollup tool:** Individual vote events are accessible via `include=votes` on bill detail. There is no separate endpoint to search votes by legislator across all bills — constituent vote-tracking queries require fetching bill lists and inspecting vote arrays.

---

## API Reference

### Auth

API key via `X-API-KEY` header (preferred) or `?apikey=` query parameter. Key must be obtained at open.pluralpolicy.com — free registration, key is emailed after account approval.

### Pagination

Page/per_page (1-indexed). Default per_page is 10 for most endpoints. Maximum is 20. Responses include:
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
| `government` | All of the above |

---

## Decisions Log

| # | Decision | Rationale | Date |
|:--|:---------|:----------|:-----|
| 1 | One search + one get-by-id per noun (no operation enum) | Parameter sets diverge enough that separate tools are clearer than an operation enum. Search has 10+ filters; get-by-id has 1 required ID. Compare to congressgov where sub-resources share the same congress/billType/billNumber params. | 2026-05-23 |
| 2 | Expose `include` on both search and detail tools | The API's inline enrichment model eliminates N+1 calls for common patterns (bills+sponsorships, bills+actions, bills+votes). More efficient than separate sub-resource tools. | 2026-05-23 |
| 3 | Implement committees and events despite experimental status | Better to expose experimental coverage with explicit warnings than to omit entirely. Agents can communicate limitations accurately when `coverage_note` is in the output. | 2026-05-23 |
| 4 | `openstates_list_jurisdictions` and `openstates_get_jurisdiction` as full tools | Session identifier discovery is a genuine agent workflow need, not just reference data. Tools make this a first-class operation rather than forcing agents to know OCD-IDs upfront. | 2026-05-23 |
| 5 | Separate geo-lookup tool (`openstates_get_legislators_by_location`) | `/people.geo` is a distinct endpoint with lat/lng inputs vs. the text-filter model of `/people`. Combining them into one tool would muddle the input schema significantly. | 2026-05-23 |
| 6 | No built-in address geocoding | Out of scope — this server wraps Open States, which only takes coordinates. Callers can use NWS weather server (already in ecosystem) or other geo tools to get coordinates from an address. | 2026-05-23 |
| 7 | API key required — field testing blocked until key is provisioned | The test key is explicitly rejected. Document as blocker in design rather than discovering it during field-test phase. | 2026-05-23 |
| 8 | No SDK dependency | No official JS/TS SDK exists for Open States v3. The API is straightforward REST — native fetch with typed wrappers is sufficient and avoids adding an unmaintained dependency. | 2026-05-23 |
| 9 | `jurisdiction` resource at `openstates://jurisdiction/{+jurisdiction_id}` | Stable, injectable context for jurisdiction metadata. Session identifiers and coverage dates are useful pre-conversation context that clients can inject without a tool call. Same pattern as `congressgov`'s `congress://current`. | 2026-05-23 |
| 10 | Naming aligned with congressgov-mcp-server conventions | `openstates_` prefix, `{server}_{verb}_{noun}` pattern, same annotation set. The two servers are domain peers — consistent naming reduces cognitive load when both are active. | 2026-05-23 |
| 11 | Committee search normalizes a jurisdiction name to its abbreviation before the request | Upstream `/committees` returns HTTP 500 when a full state name is combined with a `chamber` filter; abbreviation and OCD-ID forms resolve. A static name→abbreviation map sidesteps the fault deterministically with no extra request. Scoped to `searchCommittees` — bills/people/events return 200 on the same shape. | 2026-07-16 |
| 12 | `listJurisdictions` merges pages internally to keep the one-call inventory promise | The `state` set (56) outgrew the upstream `per_page` ceiling of 52, so one page can no longer return the full inventory. The default page-1 request fetches and merges the bounded set of pages, mirroring the `legislature` union reassembly; large collections fall through to plain pagination. | 2026-07-16 |
| 13 | Jurisdiction resource declares the same typed `not_found` contract as the tool | The service always throws on a non-OK response, so the resource's `if (!jurisdiction)` guard was dead code — a real 404 bypassed it and leaked upstream. Catching the service `NotFound` and rethrowing via `ctx.fail` aligns the resource's error surface with `openstates_get_jurisdiction`. | 2026-07-16 |
| 14 | `search_bills` builds `appliedFilters` and the empty-result notice from one record | The two surfaces had drifted apart and each omitted filters the query was actually issued with, so a zero-result answer named a cause that was not the cause. Deriving both from a single object makes divergence impossible; the notice takes the subset that narrows matching, since `sort`/`page`/`per_page` cannot explain a zero result and `include` is not a filter. | 2026-07-31 |
| 15 | Unrecognized `jurisdiction` is diagnosed locally against the covered inventory | `/bills` answers an unrecognized jurisdiction with HTTP 200 and zero rows, identical to a genuine no-match, so upstream offers nothing to key on. The abbreviation set behind the existing `/committees` name map already enumerates all 56 jurisdictions, so the check reuses it (plus an OCD-ID pattern) rather than introducing a second inventory. Map and check moved together into `services/openstates/jurisdiction-inventory.ts` — static data and pure predicates, with no reason to sit inside an HTTP client carrying module-level rate-limit and budget state. It only shapes the recovery hint on an already-empty result — the request still goes upstream unchanged, so a form the map does not know is never blocked. | 2026-07-31 |
| 16 | `get_legislators_by_location` discloses the federal tier rather than filtering it out | `/people.geo` returns the coordinate's US Senators and Representative with its state legislators, and the tool described itself as state-only. The federal records are the tool's only path to a coordinate's full representation, so the fix is legibility: `jurisdiction.classification` in the output schema, `stateCount`/`federalCount` in the enrichment, a tier label per legislator in `format()`. Chosen over parsing `jurisdiction.id` — the classification is the upstream's own discriminator and needs no string matching. | 2026-07-31 |
| 17 | `CompactJurisdiction.classification` is optional and shared | The field is on the wire for every embedded jurisdiction (bill, person, committee, event), so declaring it once is accurate. Optional keeps the widening additive: the tools whose output schemas do not declare it are unchanged, since Zod strips what a schema omits. | 2026-07-31 |
| 18 | `jurisdiction` moved from a handler guard to a required input schema field on `search_people`, `search_committees`, and `search_events` | The requirement was already unconditional, but lived only in the handler, so `tools/list` advertised `required: []` and a schema-reading client had no signal. `z.string().min(1)` puts it in `required` and makes the invalid call unconstructible. The trade is accepted deliberately: the rejection moves from a typed `jurisdiction_required` error carrying `data.reason` and a recovery hint to a plain input-validation error, and the discovery pointer to `openstates_list_jurisdictions` that the removed recovery hint carried now lives in each tool's description, which reaches the client in the same `tools/list` payload. `search_bills` is excluded — its `jurisdiction`-or-`q` rule is a genuine either/or that JSON Schema `required` cannot express. | 2026-07-31 |
| 19 | `search_people` drops the advertised `party` filter from its description instead of gaining one | The description had claimed a `party` filter since before the schema was written, and no such input ever existed — a model constructing `party` had it silently dropped and got an unfiltered page back. Upstream `/people` takes no `party` parameter, so a real filter would have to run over the fetched page, which desyncs the reported `max_page` from what the caller receives. Withdrawing an unimplemented claim is the honest fix; the filter is a separate feature with a pagination decision attached. `party` stays in the output schema — it is a genuine per-record field. | 2026-07-31 |
| 20 | Test files stub the service accessor through `importOriginal` rather than replacing the module | A one-key `vi.mock` factory *is* the module for that file, so every other export of `openstates-service.ts` arrives as `undefined` and any second symbol a definition imports throws at call time — across all eighteen files at once, with a `TypeError` naming the symbol rather than the mock. Spreading the real module and overriding only `getOpenStatesApiService` keeps existing `vi.mocked(...)` assertions intact while leaving the module's other exports reachable. | 2026-07-31 |
| 21 | An empty required string is rendered by omitting its punctuation, never by substituting a placeholder | Open States sends `""` for fields typed as required non-nullable strings — abstract/version/document `note`, version/document `date`, `VoteEvent.start_date`, `BillAction.date`, and a legislative session's `classification`, `start_date`, and `end_date` — so `""` passes output validation and reaches `format()` intact. Each segment therefore composes as a suffix carrying its own separator, and the session range selects a whole value across four cases (`start–end`, `from start`, `until end`, omitted). An absent session endpoint renders as `from`/`until` rather than `–present` or `(ongoing)`: every session Open States leaves without an end date concluded years ago, so the empty value is a scrape gap and a "present" marker would assert something the API never said. `structuredContent` is untouched throughout — `""` is the accurate upstream value. | 2026-07-31 |
| 22 | `search_people` takes `jurisdiction` **or** `id` — narrowing decision 18 for this one tool | Decision 18 made `jurisdiction` unconditional because an unscoped search scans all 56 jurisdictions and exceeds the upstream timeout. An `id` lookup does not scan — it names records — so it bounds the query on its own, and since `/people` has no per-person detail route it is the only way to resolve the person IDs this server already emits. What decision 18 bought and this gives back is the machine-readable half: `required` takes one field list, not a choice, so neither field appears in it and the tool description is the only surface that carries the rule to a client before the call. A top-level `anyOf` of `required` lists could carry it in JSON Schema, and is deliberately not used — strict function-calling bridges reject a top-level `anyOf`, which would cost tool registration for those clients to document a constraint the server still enforces. Which layer enforces it is decision 24. | 2026-07-31 |
| 23 | Fields that arrive as `""` say so in `.describe()`; their types are left alone | Decision 21 fixed how an empty required string *renders*; a client reading `structuredContent` never sees that rendering, and `{"date": ""}` under a description reading `Version date.` is indistinguishable from a malformed record or a dropped field. Every output field Open States sends empty — or that this server's normalization substitutes `''` for when a key is absent — now documents the empty case, with a figure where the rate is high enough to act on (`LegislativeSession.classification` is empty on 299 of 1076 sessions, and 13 jurisdictions carry one on no session at all). Session endpoints additionally say an absent date is unknown rather than ongoing, since every observed one belongs to a session that concluded years ago. Widening the fields to `.nullable()`/`.optional()` and normalizing `""` away was rejected: it discards the difference between a value upstream left blank and a key it never sent, and breaks every client parsing the current contract to fix what is a documentation gap. | 2026-07-31 |
| 24 | An either/or input rule is enforced by a handler guard with a typed `missing_scope` contract, never by a cross-field `.refine()` — converging `search_people` onto the shape `search_bills` already used | The two tools carry the same class of rule (`jurisdiction`-or-`q`, `jurisdiction`-or-`id`) and rejected the same violation in two incompatible shapes: a `-32007` domain error carrying `data.reason` and `data.recovery.hint` on one, a bare `-32602` `InvalidParams` message string on the other, so a client that parsed one rejection could not parse the other. Which layer advertises the rule is not the tiebreaker — JSON Schema `required` cannot express a choice, so neither form appears in `inputSchema`, and `errors[]` is not on the wire either: `registerTool` ships only `title`, `description`, `inputSchema`, `outputSchema`, and `annotations`, so a contract entry types `ctx.fail` and populates `data.reason` but advertises nothing. Pre-call, both forms reach a client through the tool description alone. What separates them is the failure the caller gets: the typed contract returns `-32007` with `data.reason` and an actionable `data.recovery.hint`, where a refinement carries a message string and can populate neither. That machine-readable rejection is worth more to an agent than a prose message, so `search_people` moved to the guard rather than `search_bills` moving to a refinement. The benefit is narrower than the shape suggests. An MCP SDK client that called `tools/list` caches a validator built from the advertised `outputSchema` — success-only, since that schema is `output.extend(enrichment)` — and `callTool` runs it against any result carrying `structuredContent` without checking `isError`. The typed error envelope cannot satisfy a success schema, so such a client throws `-32602 "Structured content does not match the tool's output schema"` and the caller never reaches `data.reason` or the recovery hint. This hits `search_bills` and `search_people` identically, and every tool here pairing an `output` schema with a typed error; the convergence holds, the payoff does not reach that client. The schema-refinement rejection this decision replaced was *not* affected — it carries no `structuredContent`, so the cached validator never runs and the caller gets a readable `isError` result. So the choice buys structure for clients that do not pre-validate and costs legibility for those that do. The root cause is upstream in the SDK client, tracked at cyanheads/mcp-ts-core#241 (`blocked-by-sdk`) and locally as #46; nothing in this server can widen the advertised schema without changing what every existing client sees. This does not reintroduce what decision 18 removed: that guard covered an unconditionally-required field the schema rejects first, which left its contract entry unreachable; an either/or guard is reachable, since a call carrying neither field is schema-valid and reaches the handler. Field *shape* stays in the schema — `.min(1)` on `id` keeps `{"id": []}` a validation failure, rather than letting an empty array satisfy `!input.id` and issue the unscoped query the rule exists to prevent. | 2026-07-31 |
| 25 | An either/or input rule is enforced by a cross-field `.refine()` on both tools, and neither declares a `missing_scope` contract entry — reversing decision 24 | Decision 24 rested on two claims that did not survive checking against the running server. First, `errors[]` is not advertised: `registerTool` never forwards `tool.errors`, so a `tools/list` entry carries `name`, `title`, `description`, `inputSchema`, `outputSchema`, `annotations`, and `execution` — the string `missing_scope` appears nowhere in the payload. Pre-call, a guard and a refinement are equally invisible, and the tool description is the only surface carrying the rule either way; both tools' descriptions and both scope fields' `.describe()` prose therefore state it. Second, the typed error does not reach a client that lists tools first. An MCP SDK `Client` caches a validator built from the advertised `outputSchema` during `listTools()` and runs it against any result carrying `structuredContent` without checking `isError`. That schema is success-only (`output` extended with `enrichment`), so the error envelope cannot satisfy it: `callTool()` throws `-32602 Structured content does not match the tool's output schema: data must have required property 'results'…`, naming output fields in place of the input mistake the caller actually made. A refinement rejection carries no `structuredContent`, so the cached validator never runs and the caller reads a message that names the missing fields. Since essentially every client lists before calling, the post-call structure decision 24 traded for is unreachable on the path that matters, and what it cost is legibility. Both tools now enforce the rule at the schema edge, `search_bills` drops its `missing_scope` entry, and each tool's refinement message absorbs the recovery text its entry supplied — a refinement can populate no `data.recovery`, so the message is the caller's only instruction. `.min(1)` on every scope field is load-bearing under this form where it was not under a guard: a guard tests falsiness and catches `""`, a refinement tests `!== undefined` and does not, so without it an empty-string `jurisdiction` or `q` would satisfy the rule and issue the unscoped query. That also settles #47 — `{"jurisdiction": ""}` produces the identical `too_small` issue on both tools, where it previously split between a schema rejection on one and a typed `missing_scope` error on the other. The SDK-client behavior remains a live constraint on every other tool here pairing an `output` schema with a typed error contract, tracked as #46 and upstream at cyanheads/mcp-ts-core#241. | 2026-07-31 |
| 26 | A rate cap is `rate_limited` with `retryable: true` and `retryAfter` when the wait is known. | Retrying inside the call can spend more quota or run past the client's timeout. Excluding `RateLimited` from `isTransient` leaves the next attempt to the caller. The server's budget guard supplies the wait in seconds. An upstream 429 can omit the reset time, in which case recovery says the wait is unknown. | 2026-10-28 |
| 27 | The jurisdiction resource template is `{+jurisdiction_id}` and the handler decodes the value once | The SDK compiles `{var}` to `[^/,]+`, which cannot route the slash-delimited OCD ID the list tool returns, and passes matched values undecoded, so percent-encoded forms and multi-word names reached upstream as literal `%2F` / `%20`. Reserved expansion matches `.+`; a single decode in the handler (not a `params` transform, which would break `resources/templates/list` serialization) makes every form the tools accept read the same resource, and a malformed escape fails as a validation issue rather than an internal error. | 2026-10-28 |
| 28 | `get_bill` validates `openstates_id` locally and sends only the canonical route | The value was concatenated into the request path unvalidated, so an incomplete ID spent a shared-key request and returned a `not_found` whose recovery described the other lookup mode. The handler now resolves the value the way the URL builder does, accepts only `ocd-bill/<uuid>` (lowercased) or a three-part `<jurisdiction>/<session>/<bill_id>` path, and rejects the rest as `invalid_openstates_id` with no upstream call; `not_found` is reserved for well-formed IDs and paths upstream does not hold. | 2026-10-28 |
| 29 | Every upstream string in `content[]` goes through the framework Markdown encoders: `escapeMarkdownInline` for text, `markdownLink`/`markdownImage` for URL fields, session identifiers as code spans; `appliedFilters` renders as JSON in an inline code span; the authored `coverageNote` stays prose | Raw interpolation let upstream text change Markdown structure, so `content[]` did not read back what `structuredContent` carries. | 2026-10-28 |
| 30 | `legislature` resolves to the `upper` + `lower` + `legislature` union with a lazy third arm | Upstream `legislature` matches only unicameral members, so passing it through returns nothing for bicameral jurisdictions. Fetching the third arm lazily keeps bicameral cost unchanged; always fetching three arms and a static unicameral list were rejected. | 2026-10-28 |
| 31 | The server publishes `skills/openstates-guide` via `createApp({ skills: 'skills' })` | Identifier chains, session pinning, vote-event reading, roster scans, and request budgeting are cross-tool knowledge no single tool description carries. The skill ships in the npm package, the Docker image, and the `.mcpb`. | 2026-10-28 |
