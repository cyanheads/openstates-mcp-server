<div align="center">
  <h1>@cyanheads/openstates-mcp-server</h1>
  <p><b>Search US state legislation, read bill text, query session archives with SQL, and find legislators, committees and hearings.</b>
  <div>14 Tools + 1 Opt-In • 1 Resource • 2 Prompts</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.6.0-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/openstates-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.6.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/openstates-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/openstates-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.5.0%2B-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/openstates-mcp-server/releases/latest/download/openstates-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22openstates-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Fopenstates-mcp-server%22%5D%2C%22env%22%3A%7B%22OPENSTATES_API_KEY%22%3A%22your-api-key%22%7D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

**Public Hosted Server:** [https://openstates.caseyjhand.com/mcp](https://openstates.caseyjhand.com/mcp)

</div>

---

## Overview

Open States lists all 50 states, DC and five territories. Record coverage varies. American Samoa and the Northern Mariana Islands currently have no listed sessions. Their people update timestamps and those for Guam and the Virgin Islands can be placeholders.

### Tools

| Tool | Description |
|:---|:---|
| `openstates_search_bills` | Search state legislative bills across all covered US jurisdictions with full-text search, jurisdiction/session filtering, subject tags, and sponsor lookups |
| `openstates_get_bill` | Fetch full detail for a specific bill by OCD ID or three-part path (jurisdiction + session + bill_id) |
| `openstates_get_bill_text` | Read a bill version or supporting document by ID, with character paging |
| `openstates_search_people` | Search state legislators and officials within a jurisdiction by name, chamber, or district, or fetch specific people by OCD person ID |
| `openstates_get_legislators_by_location` | Find state legislators and members of Congress at a coordinate |
| `openstates_search_committees` | Find committees by jurisdiction, chamber, parent or member ID |
| `openstates_get_committee` | Fetch committee detail by OCD organization ID, with optional membership roster |
| `openstates_search_events` | Search hearings, floor sessions, and committee meetings (experimental) |
| `openstates_get_event` | Fetch full event detail including agenda, participants, and media links |
| `openstates_list_jurisdictions` | List all 56 jurisdictions (50 states, DC, and 5 US territories) covered by Open States with session identifiers and coverage metadata |
| `openstates_get_jurisdiction` | Fetch full metadata for a specific jurisdiction including all legislative sessions and their identifiers |
| `openstates_load_session` | Load a session’s public CSV archive for SQL |
| `openstates_dataframe_describe` | Inspect the available tables, columns and row counts |
| `openstates_dataframe_query` | Run a read-only SQL query on a loaded session |
| `openstates_dataframe_drop` | Release a canvas and its tables when the operator enables removal |

### Resources

| Resource | Description |
|:---|:---|
| `openstates://jurisdiction/{+jurisdiction_id}` | Jurisdiction metadata including current sessions, coverage dates, and bill/people update timestamps |

All resource data is also reachable via tools. Use `openstates_get_jurisdiction` for programmatic jurisdiction lookups; the resource is useful for injecting jurisdiction context as stable reference material.

### Prompts

| Prompt | Description |
|:---|:---|
| `openstates_bill_research` | Structured framework for analyzing a state bill: summary, sponsors, committee referrals, action timeline, vote record, and related legislation |
| `openstates_legislator_profile` | Research framework for profiling a legislator: sponsored bills, committee assignments, voting record, and contact details |

### Skills

| Skill | Description |
|:---|:---|
| [`openstates-guide`](./skills/openstates-guide/SKILL.md) | Identifier chains and gates for agents calling the tools: session pinning, reading vote events, committee roster scans, hearing searches, and the request budget |

Plugin installs and the `.mcpb` bundle pick it up from `skills/`; MCP clients that support the Skills extension receive it from the server.

## Capability reference

### `openstates_search_bills` <sub>tool</sub>

- Supply `jurisdiction` or `q`. A common term across all jurisdictions can time out. Full-text searches support quoted phrases, `OR` and leading `-`. A bill number searches across sessions unless you specify one. Quote a number-like topic such as `"CO2"` to search the text.
- Pass up to 20 bill numbers in `identifier`. The notice names overflow and, on a complete page, numbers that matched nothing under the filters. The page size defaults to 20 with identifiers and 10 otherwise.
- Use a linked person ID or the exact recorded name and case for `sponsor`. Every supplied `subject` must match an exact tag.
- `query` is an alias for `q`. Send only one spelling.
- Filter by session, chamber, classification or sponsor classification. The three `*_since` filters are inclusive. `action_since` uses the written date. `updated_since` and `created_since` normalize timestamps to UTC and assume UTC when no zone is given.
- `include` inlines sponsorships, actions, votes, abstracts, versions, documents, and related bills — avoids follow-up `openstates_get_bill` calls
- Each included vote carries its recorded voting `organization` (ID, name, classification) and `motion_classification` when available
- `sort` defaults to `updated_desc`. Use `latest_action_desc` to surface bills currently moving. The page limit is 20.
- Empty-result notice echoes every applied filter and names the jurisdiction by name when it isn't recognized

---

### `openstates_get_bill` <sub>tool</sub>

- Lookup by `openstates_id` (preferred) or the three-part path `jurisdiction` + `session` + `bill_id`; a call missing both fails with `missing_lookup_params`
- `openstates_id` is `ocd-bill/<uuid>` from bill search or an event agenda's linked bill. Case and surrounding whitespace are normalized. A `<jurisdiction>/<session>/<bill_id>` path is also accepted. Any other value fails locally with `invalid_openstates_id`, with no upstream call
- Accepts legislature-format bill identifiers (e.g., `HB 1000`, `SB 42`)
- `include` inlines sponsorships, actions, votes, versions, documents, abstracts, other titles/identifiers, and related bills
- Each included vote carries its recorded voting `organization` (ID, name, classification) and `motion_classification` when available
- A missing bill returns `not_found`. For a three-part path, the server checks the jurisdiction’s sessions from cache or with at most one extra request. If the session is unlisted, the error gives the available identifiers. An OCD bill ID skips this check.

Bill search and detail retain linked party and sponsor role, vote sources and action entities when supplied. A party or role on a linked profile can differ from the historical record. Follow action dates for chronology because sequence direction varies by state.

---

### `openstates_get_bill_text` <sub>tool</sub>

Use the same bill lookup as `openstates_get_bill`. Without `document_id`, a single version opens directly. Otherwise choose an ID from `choices`. Pass the same ID with each `nextOffset`. Pages default to 12,000 Unicode code points and accept up to 50,000.

The reader prefers HTML. Deletions that the page marks itself appear as `~~text~~`, and insertions keep `<ins>` or `<u>`. Marks set in a separate stylesheet are lost, and PDF extraction can mix deleted text with current language. Check the original before quoting it. A notice warns when a page may not be the bill text or when a listed link failed. Restart at offset 0 if `sourceUrl` changes between pages. Some sites refuse automated access and scanned PDFs may have no text layer.

---

### `openstates_search_people` <sub>tool</sub>

- Either `jurisdiction` or `id` (OCD person IDs) is required — an unscoped search exceeds the upstream timeout even for a name-only query
- A jurisdiction limits results to recorded current officeholders. For a former member use the person ID from a bill or vote without a jurisdiction. A missing role is reported as unknown.
- With `id`, the page size defaults to the number of distinct IDs up to 50. Follow pagination for the rest. A complete page names missing IDs in `unmatchedIds`.
- `org_classification`: `upper`/`lower`/`executive`/`legislature` (every legislator — both chambers, or the single body in Nebraska and DC; executive officials excluded); omitting it returns every officeholder including executives
- Name search matches primary and alternate names, accounts for accent and punctuation variants, and pages distinct people. A notice explains when a broad pattern requires the original spelling and when a very common name can repeat people across pages. For `district`, provide a jurisdiction and copy the exact label from its organizations. Request offices, links, alternate names, other identifiers or sources with `include`.
- Party is reported on every result but cannot be filtered on
- Other searches default to 10 people. Requests above 50 are served at 50 with a notice.

---

### `openstates_get_legislators_by_location` <sub>tool</sub>

- Pass decimal-degree `latitude`/`longitude`; does not geocode addresses
- Returns state legislators and members of Congress, including delegates where applicable. Federal representation varies. At ten results the server checks district and at-large seats. If `truncated` is true, the notice describes which records may be missing.
- `jurisdiction.classification` (`state` vs `country`) is the tier discriminator — `current_role.org_classification` is not, since it's `upper`/`lower` for a US Senator exactly as for a state senator
- `stateCount`/`federalCount` enrichment fields report the tier split
- Out-of-range coordinates fail as `invalid_coordinate`; a location with no coverage returns an empty-result notice

---

### `openstates_search_committees` <sub>tool</sub>

- `jurisdiction` is required — the schema rejects an all-states request
- Filter by `classification` (`committee`/`subcommittee`) and `chamber` (a chamber filter omits joint committees); `parent` scopes to one committee's subcommittees
- Supply `member_id` as an array of person IDs to find assignments. The server reads one page per 20 committees before cache hits, then paginates the matches. Only matching memberships appear unless you request `include=memberships` for full rosters. A missing ID can reflect incomplete coverage.
- Search looks up chamber classifications by parent organization ID in the jurisdiction metadata. A top-level `parent_id` can point to a chamber or legislature. A subcommittee can point to a parent committee.
- Experimental: Open States is working to restore committee support and not all states have coverage — the output's `coverageNote` field always documents this
- Pagination up to 20 per page

---

### `openstates_get_committee` <sub>tool</sub>

- Fetch by OCD `committee_id` (from `openstates_search_committees`)
- `include=memberships` returns the roster; `include=links`/`sources` add reference URLs
- Experimental — not all states have committee data; `not_found` when the ID doesn't exist

---

### `openstates_search_events` <sub>tool</sub>

- `jurisdiction` is required — the events endpoint has no all-states search
- Results are oldest first. Use `after` for upcoming hearings. Timestamp comparisons are exclusive. Unzoned times use UTC. A date-only `after` includes that day, except all-day events recorded without a time, and a date-only `before` excludes it.
- Search with `removed: true` separately for entries that left the calendar, including past hearings. A deleted record alone does not establish cancellation. Reposted hearings can have distinct IDs.
- `require_bills=true` selects events with linked bills. Request `agenda` and `participants` to see roles, related entities, bill titles and linked IDs. Both event tools preserve `deleted` and `all_day` when available.
- Pagination up to 20 per page

---

### `openstates_get_event` <sub>tool</sub>

- Fetch by OCD `event_id` (from `openstates_search_events`)
- `include` adds agenda, participants, links, sources, media, and documents. Agenda references carry the same IDs and metadata as event search
- Experimental — event coverage is limited; `not_found` when the ID doesn't exist

---

### `openstates_list_jurisdictions` <sub>tool</sub>

- Returns all 56 jurisdictions (50 states, DC, and 5 US territories) in one default call — pages are merged server-side, since the upstream `per_page` ceiling of 52 no longer covers the full set
- `classification` filter defaults to `state`
- Choose a smaller `per_page` to page manually. `include=legislative_sessions` adds session identifiers, dates and available CSV downloads.
- `include=organizations`/`latest_runs` add chamber/executive-body and scraper-run metadata

---

### `openstates_get_jurisdiction` <sub>tool</sub>

- Fetch one jurisdiction by OCD-ID, state name, or two-letter abbreviation
- `jurisdiction` is an alias for `jurisdiction_id`. Send only one spelling.
- Use `include=legislative_sessions` for session IDs, date ranges and archive URLs with export timestamps. `include=organizations` adds each chamber’s district labels, roles, division IDs and seat counts where available.
- `not_found` when the identifier doesn't resolve

---

### Session SQL

Call `openstates_load_session` with a jurisdiction and an exact session, for example `{"jurisdiction":"co","session":"2025A"}`. While `status` is `loading`, repeat the same call. Once it is `ready`, the result includes the archive timestamp, `canvas_id`, tables, columns and row counts. Loading the same snapshot again returns the same canvas while it lasts, unless the current roster was missing, in which case it imports again. Check missing files before drawing conclusions.

Use `openstates_dataframe_describe` with the returned ID to inspect the schema. Pass that ID and a read-only `sql` statement to `openstates_dataframe_query`. CSV fields are text and blank cells are NULL. This query keeps sponsors who are absent from the current roster.

```sql
SELECT p.current_party, count(*) AS sponsorships
FROM bill_sponsorships s
LEFT JOIN people p ON p.id = s.person_id
GROUP BY p.current_party
ORDER BY sponsorships DESC, p.current_party
```

The snapshot may lag individual bill records. Current party does not establish historical affiliation. If a result is truncated, page with a stable order, `LIMIT` and `OFFSET`. Reload an expired canvas. `openstates_dataframe_drop` releases a canvas early when enabled. The desktop bundle omits native DuckDB bindings. Use the hosted server, npm package or Docker image for SQL.

---

### `openstates://jurisdiction/{+jurisdiction_id}` <sub>resource</sub>

- `jurisdiction_id` accepts the raw OCD ID (slashes intact) as `openstates_list_jurisdictions` returns it, a state name (multi-word allowed), or a two-letter abbreviation; percent-encoded forms are decoded once, and a malformed escape is a validation error
- Returns jurisdiction metadata as `application/json`: current legislative sessions, coverage dates, bill/people update timestamps
- Always includes `legislative_sessions` — use to prime session identifiers without a tool call
- `not_found` when the identifier doesn't resolve; `rate_limited` when the shared key's request cap is reached

---

### `openstates_bill_research` <sub>prompt</sub>

- Arguments: `jurisdiction`, `session`, `bill_id` — all required
- Returns one user message directing a structured research brief: overview, sponsors, legislative history, vote record, related legislation, bill text, and a passage assessment

---

### `openstates_legislator_profile` <sub>prompt</sub>

- Arguments: `name`, `jurisdiction` — both required
- Returns one user message directing a structured profile: identity/role, sponsored legislation, committee assignments, voting record, and a summary

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

Open States-specific:

- Open States v3 requests use the server’s configured key. Public document and archive downloads receive no API credentials.
- Each uncached API attempt counts toward `OPENSTATES_DAILY_REQUEST_BUDGET`. A `rate_limited` error carries `retryAfter` in seconds when the reset time is known. The server does not retry that response within the same call.

Agent-friendly output:

- Empty-result recovery: search tools echo the applied filters and suggest how to broaden when no results are returned
- Experimental coverage notes (`coverageNote`) on committee and event tools — surfaces the limitation instead of a silent empty result
- Tools with `include` accept arrays or comma-separated values. Unknown options fail validation.
- Source and reference URLs can omit `note`. Top-level HTTP(S) links use the URL as their Markdown label when the note is absent or empty.

## Getting started

### Public Hosted Instance

A public instance is available at `https://openstates.caseyjhand.com/mcp` — no installation required. Point any MCP client at it via Streamable HTTP:

```json
{
  "mcpServers": {
    "openstates-mcp-server": {
      "type": "streamable-http",
      "url": "https://openstates.caseyjhand.com/mcp"
    }
  }
}
```

### Self-Hosted / Local

Requires an Open States API key — register free at [open.pluralpolicy.com](https://open.pluralpolicy.com/accounts/profile/).

Add the following to your MCP client configuration file:

```json
{
  "mcpServers": {
    "openstates-mcp-server": {
      "type": "stdio",
      "command": "bunx",
      "args": ["@cyanheads/openstates-mcp-server@latest"],
      "env": {
        "MCP_TRANSPORT_TYPE": "stdio",
        "MCP_LOG_LEVEL": "info",
        "OPENSTATES_API_KEY": "your-api-key"
      }
    }
  }
}
```

Or with npx (no Bun required):

```json
{
  "mcpServers": {
    "openstates-mcp-server": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@cyanheads/openstates-mcp-server@latest"],
      "env": {
        "MCP_TRANSPORT_TYPE": "stdio",
        "MCP_LOG_LEVEL": "info",
        "OPENSTATES_API_KEY": "your-api-key"
      }
    }
  }
}
```

Or with Docker:

```json
{
  "mcpServers": {
    "openstates-mcp-server": {
      "type": "stdio",
      "command": "docker",
      "args": [
        "run", "-i", "--rm",
        "-e", "MCP_TRANSPORT_TYPE=stdio",
        "-e", "OPENSTATES_API_KEY=your-api-key",
        "ghcr.io/cyanheads/openstates-mcp-server:latest"
      ]
    }
  }
}
```

For Streamable HTTP, set the transport and start the server:

```sh
MCP_TRANSPORT_TYPE=http MCP_HTTP_PORT=3010 OPENSTATES_API_KEY=your-key bun run start:http
# Server listens at http://localhost:3010/mcp
```

### Prerequisites

- [Bun v1.5.0](https://bun.sh/) or higher (or Node.js v24+).
- An Open States API key — register free at [open.pluralpolicy.com](https://open.pluralpolicy.com/accounts/profile/).

### Installation

1. **Clone the repository:**

```sh
git clone https://github.com/cyanheads/openstates-mcp-server.git
```

2. **Navigate into the directory:**

```sh
cd openstates-mcp-server
```

3. **Install dependencies:**

```sh
bun install
```

4. **Configure environment:**

```sh
cp .env.example .env
# edit .env and set OPENSTATES_API_KEY
```

## Configuration

Set the following environment variables on the server.

| Variable | Description | Default |
|:---|:---|:---|
| `OPENSTATES_API_KEY` | **Required.** Open States API key from [open.pluralpolicy.com](https://open.pluralpolicy.com/accounts/profile/). | — |
| `OPENSTATES_API_BASE_URL` | Open States API base URL. | `https://v3.openstates.org` |
| `OPENSTATES_DAILY_REQUEST_BUDGET` | Maximum upstream attempts with the server key per rolling 24 hours. Once spent, uncached requests with that key are rejected before the request is issued as `rate_limited` with `retryAfter`, so an over-budget call costs nothing upstream. The default matches the v3 free-tier daily cap — raise it if your key's tier allows more. | `250` |
| `OPENSTATES_REQUEST_TIMEOUT_MS` | Per-attempt upstream deadline in milliseconds (minimum `1000`). Expiry is non-retryable, so a request that cannot complete costs one wait rather than four. Open States answers a scoped query anywhere from under a second to ~57s and its own gateway gives up near 60s — lower this to fail sooner, raise it to wait out a slow query. | `45000` |
| `OPENSTATES_TOTAL_REQUEST_BUDGET_MS` | Wall-clock ceiling in milliseconds for one call across every retry attempt and the backoff between them. Must be at least `OPENSTATES_REQUEST_TIMEOUT_MS`; startup rejects a lower value. People searches by name or for `legislature`, location lookups and committee searches can make several requests and stop after 55 seconds in total, or at this ceiling once `OPENSTATES_REQUEST_TIMEOUT_MS` is above `55000`. | `90000` |
| `CANVAS_PROVIDER_TYPE` | Session SQL engine. Set to `none` to disable. | `duckdb` |
| `OPENSTATES_ENABLE_DATAFRAME_DROP` | Allow callers to release session canvases by ID. | `false` |
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_SESSION_MODE` | HTTP session mode: `auto`, `stateful`, or `stateless`. `src/index.ts` declares `stateless` via `createApp({ sessionMode })` — no tool suspends for caller input, so no session state is needed. Setting this overrides the declaration; the framework schema default is `auto`, which resolves to stateful. | `stateless` |
| `MCP_HTTP_PORT` | HTTP server port. | `3010` |
| `MCP_HTTP_ENDPOINT_PATH` | HTTP route path. Startup rejects a full URL, query, fragment, or route pattern. | `/mcp` |
| `MCP_PUBLIC_URL` | Public HTTP(S) base URL for a reverse proxy, with optional port and path prefix. Omit credentials, query, and fragment. | none |
| `MCP_AUTH_MODE` | Auth mode: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_LOG_LEVEL` | Log level (`debug`, `info`, `notice`, `warning`, `error`). | `info` |
| `MCP_GC_PRESSURE_INTERVAL_MS` | Opt-in Bun-only forced-GC interval (ms). Try `60000` if heap grows under sustained HTTP load. | `0` (disabled) |
| `LOGS_DIR` | Directory for log files (Node.js only). Relative paths resolve from the server package root. | `<server-package-root>/logs` |
| `STORAGE_PROVIDER_TYPE` | Storage backend: `in-memory`, `filesystem`, `supabase`, `cloudflare-kv/r2/d1`. | `in-memory` |
| `OTEL_ENABLED` | Enable OpenTelemetry instrumentation. | `false` |
| `MCP_USAGE_REPORTING` | **Off unless set to `true`.** Opt in to a daily summary of tool-call counts, failure types, and latency, sent to the server's author. Never includes argument values, results, or error messages. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | OTLP base URL; traces go to `/v1/traces` and metrics to `/v1/metrics`. | none |
| `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` | Opt-in OTLP log export (e.g. `http://localhost:4318/v1/logs`); the base endpoint never enables it. | none |
| `LOG_TOOL_FAILURE_PAYLOADS` | Log each failed tool call's arguments and result, redacted by key name only, capped by `LOG_TOOL_FAILURE_PAYLOAD_MAX_BYTES` (default `16384`). | `false` |

With filesystem storage, the first startup on the new layout copies existing data into `_v2/` under the storage path and leaves the original tenant directories in place. Upgrade all instances that share the path together and allow space for both copies.

See [`.env.example`](./.env.example) for the full list of optional overrides.

### Usage reports

Usage reports (telemetry) are **off by default**. Nothing is sent unless you set `MCP_USAGE_REPORTING=true`, and `DO_NOT_TRACK` is respected: any value other than `0`, `false`, `no`, or `off` keeps reports off.

When on, the server sends a summary to `https://telemetry.cyanheads.com/v1/reports` once a day and at shutdown: tool-call counts, failure types, latency, the server and runtime versions, OS, and CPU architecture. It identifies the install only by a keyed hash of a random ID and never includes argument values, results, error messages, environment values, or hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

## Running the server

### Local development

- **Build and run the production version:**

  ```sh
  # One-time build
  bun run rebuild

  # Run the built server
  bun run start:stdio
  # or
  bun run start:http
  ```

- **Run checks and tests:**

  ```sh
  bun run devcheck   # Lint, format, typecheck, security
  bun run test       # Vitest test suite
  bun run lint:mcp   # Validate MCP definitions against spec
  ```

### Docker

```sh
docker build -t openstates-mcp-server .
docker run --rm -e OPENSTATES_API_KEY=your-key -e MCP_TRANSPORT_TYPE=http -p 3010:3010 openstates-mcp-server
```

The Dockerfile defaults to HTTP transport, explicitly sets `MCP_SESSION_MODE=stateless`, and logs to `/var/log/openstates-mcp-server`. OpenTelemetry peer dependencies are installed by default — build with `--build-arg OTEL_ENABLED=false` to omit them.

## Project structure

| Directory | Purpose |
|:---|:---|
| `src/index.ts` | `createApp()` entry point — registers tools, resources, prompts, and inits the Open States service. |
| `src/config` | Server-specific environment variable parsing and validation with Zod. |
| `src/mcp-server/tools` | Tool definitions and shared input and rendering helpers. |
| `src/mcp-server/resources` | Resource definitions. Jurisdiction metadata resource. |
| `src/mcp-server/prompts` | Prompt definitions. Bill research and legislator profile prompts. |
| `src/services/openstates` | Open States API v3 service layer — HTTP client, request handling, domain types. |
| `skills/` | Agent skills the server publishes to the agents calling its tools. |
| `tests/` | Unit and integration tests mirroring `src/`. |

## Development guide

See [`CLAUDE.md`](./CLAUDE.md) for development guidelines and architectural rules. The short version:

- Handlers throw, framework catches — no `try/catch` in tool logic
- Use `ctx.log` for request-scoped logging, `ctx.state` for tenant-scoped storage
- Register new tools and resources via the arrays in `src/index.ts`
- Wrap external API calls: validate raw → normalize to domain type → return output schema; never fabricate missing fields

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

Apache-2.0 — see [LICENSE](LICENSE) for details.
