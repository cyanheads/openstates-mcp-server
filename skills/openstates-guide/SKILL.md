---
name: openstates-guide
description: Use the openstates_* tools to trace a state bill through sessions, read amended text and roll calls, query session archives with SQL, find representatives and committee assignments, or check for past hearings. Explains which IDs to carry between calls and how to interpret gaps in the records.
license: Apache-2.0
metadata:
  author: "cyanheads"
  version: "1.1"
---

## Scope

Open States tracks US state legislatures, DC and five territories. Coverage varies by jurisdiction and source, and records trail each legislature’s site by hours to days. Check the legislature’s own record when timing matters.

- Congress is out of scope, though openstates_get_legislators_by_location returns a coordinate's members of Congress alongside its state legislators. Federal bills and votes come from a Congress.gov source such as congressgov-mcp-server.
- The server does not geocode. Turn an address into decimal coordinates with a geocoder (openstreetmap-mcp-server composes) before the location lookup.

## Identifiers

| ID | Form | Comes from | Feeds |
|:---|:-----|:-----------|:------|
| Jurisdiction | `ocd-jurisdiction/country:us/state:tx/government`; tools also take `Texas` or `tx` | openstates_list_jurisdictions | every jurisdiction input, including the jurisdiction resource URI |
| Session | `89R`, `892`, `20252026`, `2025-2026` | the `identifier` of each legislative session from openstates_get_jurisdiction | session filters, the openstates_get_bill path lookup |
| Bill (OCD) | `ocd-bill/<uuid>` | bill search results or a linked agenda bill's `bill.id` | openstates_get_bill as `openstates_id` |
| Bill (legislature) | `HB 2`, `SB 1090` | bill identifiers, related bills, and agenda references | openstates_get_bill with jurisdiction and session |
| Person | `ocd-person/<uuid>` | legislator results, sponsorships, vote positions, committee memberships, and linked agenda people | openstates_search_people in the `id` array or the bill sponsor filter |
| Committee | `ocd-organization/<uuid>` | openstates_search_committees or a linked committee on an agenda | openstates_get_committee as `committee_id` or the parent filter for subcommittees |
| Event | `ocd-event/<uuid>` | openstates_search_events | openstates_get_event |
| Bill version or document | `id` from the selected record | `versions` or `documents` on openstates_get_bill, or `choices` on openstates_get_bill_text | openstates_get_bill_text as `document_id` with the same bill |
| Session canvas | `canvas_id` | openstates_load_session | openstates_dataframe_describe and openstates_dataframe_query on the same server |

A person ID is stable across sessions. A bill reintroduced next session gets a new OCD ID even if the legislature reuses its identifier.

## Gates

**Pin the session before naming a bill.** A bill identifier is unique only within one session of one jurisdiction. `HB 2` is a different bill in every session, special sessions included, and Texas's 2025 alone runs `89R`, `891`, and `892`. Read the sessions from openstates_get_jurisdiction, choose by start and end dates, and pass the exact identifier, never a year or the session's name. When "this session" spans a regular session and called sessions, say which one you answered for.

**Use the number on the Open States record.** Colorado’s regular-session `SB 24-205` includes the year, while the 2025 special-session bill `SB25B-004` appears as `SB 4` in `2025B`. For a watchlist, pass the numbers in `identifier` and pin the session. With `q`, quote a number-like topic such as `"CO2"` to search the text. A sponsor name must match the state’s spelling and case. Use a linked person ID across name variants.

**Choose the document before quoting it.** With openstates_get_bill_text, compare the listed version notes with the action history. A fiscal note can be a supporting document. When a label repeats, identify the version by ID and keep the same ID as you follow `nextOffset`, starting again at 0 if `sourceUrl` changes. Before treating language as operative, check the original for strikeouts. In HTML, `~~text~~` is deleted law and `<ins>` or `<u>` is new, but some pages lose those marks in extraction and PDF text never carries them. If a notice says the page may not be the bill text, do not quote it. Treat the document as source material only.

**Unicameral bodies have no upper or lower chamber.** Nebraska and DC classify their members and bills as `legislature`, so an upper or lower chamber filter matches nothing there. Leave chamber filters off; on openstates_search_people, the `legislature` role filter returns their members.

**Read votes one event at a time.** Motion text can repeat across committees, readings, and chambers. Use the vote's `organization` to name the voting body and `motion_classification` to identify the recorded motion type. If either is missing or you need more detail about the stage, consult the action history for context. When several actions share the vote's date, report only what the records establish. Keep each vote's tally separate.

- Name who voted no only from the per-legislator positions. Some events carry a tally with no positions, and a tally can disagree with the positions listed; say so rather than reconcile them.
- Absent and not-voting positions are not votes against.
- Voter names are often surnames alone. Resolve a voter through its linked person ID; an unlinked name stays unresolved.
- Linked party and role describe the person’s profile. Check historical affiliation separately. To find a former member, pass the ID alone to openstates_search_people. A jurisdiction filter selects people with a recorded current role.

**An empty vote list is not "no vote".** A voice vote leaves no roll call. A bill set aside for its companion carries none of the floor action: when its actions show the companion taken up in its place (Texas: "Companion considered in lieu of"), look up the companion from its related bills with openstates_get_bill, using that bill's listed session and identifier, and read the votes there.

**Read status from the whole action history.** Action descriptions are each legislature's own wording; the classification tags (`introduction`, `referral-committee`, `committee-passage`, `passage`, `executive-receipt`, `executive-signature`) are what compare across states. Read the full sequence, not the last tag or the latest passage date: tags also land on formalities. Texas tags "Signed in the Senate", a step after both chambers pass the bill, as `passage`, and the bill's latest passage date follows it.

**Find assignments by person ID.** Pass the legislator’s ID in `member_id` to openstates_search_committees. Leave the chamber filter off to include joint committees. The search reads rosters across the jurisdiction and returns matching members. Request `memberships` for the full roster.

- Names can repeat across chambers. Cite the chamber or ID. A top-level `parent_id` can point to a chamber that openstates_get_committee cannot open.
- Roster coverage varies. A state with no committees means Open States lacks the data, and a missing ID does not rule out an assignment. A membership with only a name is unresolved.

**Check both calendars for hearings.** openstates_search_events takes no keyword. Bound it by date and search again with `removed: true` for events that left the calendar, including past hearings. A removed entry alone cannot establish whether a hearing took place. Check for rescheduled or reposted records before counting events. The results start with the oldest matches. To find upcoming hearings, set `after`.

- Include the agenda and participants. Match topics against descriptions and subjects. A bills-only filter can hide events with no linked bill.
- Most states publish few or no events. Report an empty search as “no hearings found in Open States”.

- Prefer linked IDs in `agenda[].related_entities`. Pass `bill.id` as `openstates_id`, `person.id` in the `id` array, and `organization.id` as `committee_id` when the organization is a committee. Vote IDs identify roll calls, and the bill tools return roll calls with `include: ["votes"]`. There is no standalone vote lookup.
- Linked bills may also carry their `identifier` and `session`. If an agenda reference has only a bill name, look it up by jurisdiction, session, and identifier once the session is established. Use event dates to narrow the candidates and leave the reference unresolved if several sessions fit.

**Compare states with full-text search, one state at a time.** Subject tags are each state's own scraper vocabulary. California's are run-together phrases (`housingdevelopmentapprovals`) and Washington assigns none, so a subject filter does not carry across states. Run the same query per jurisdiction with each state's own session pinned, and compare outcomes through action classifications.

**Compare a full session with SQL.** Choose a session with a CSV download. Call openstates_load_session, and while its status is `loading` repeat the same call until it is `ready`. Check the returned table names and columns before writing SQL. If the ID expires, load the session again. Cite the archive’s `updated_at` and check recent changes against individual bills.

- Use a left join from `bill_sponsorships.person_id` or `vote_people.voter_id` to `people.id` so former members and unlinked names stay in the totals. The roster, when available, is current. Report unmatched rows separately.
- On a truncated result, order by a unique key before paging with `LIMIT` and `OFFSET`. A missing table means the export omitted that file. An empty query result has a different meaning.

**Spend upstream requests deliberately.** The server has a shared daily request budget. A cache hit spends no quota. Use `include` to read related data with the record, as an array or comma-separated list.

- On a cold cache, the full jurisdiction list and a legislature search each need at least two requests. A name search reads all candidate pages before it counts distinct people. Follow the notice if a short name could only be searched as typed or if people can repeat across its pages.
- Size a multi-state sweep or a full roster scan before starting it.
- A per-minute rate-limit error from Open States clears within a minute: wait as long as it says, then retry once.
- An Open States hourly or daily cap clears at the next UTC hour or day boundary. When present, retryAfter gives the remaining seconds. If the reset is unknown, stop and report what you have.
- A daily-budget error names the server’s reset time. Wait until then before making another uncached request.

## Workflows

**A bill's fate and its votes.** Sessions from openstates_get_jurisdiction → openstates_get_bill by jurisdiction, session, and identifier, with actions, votes, sponsorships, and related bills included → the companion bill when the gate above applies → openstates_search_people with the linked person IDs of the sponsors or dissenters you name.

**Who represents an address.** Geocode the address and run openstates_get_legislators_by_location. Separate state and federal results by jurisdiction classification. Check `truncated` before claiming a complete delegation. Use state person IDs for committee searches.

**A legislator's bills across sessions.** Pass the person ID as the sponsor filter on openstates_search_bills with no session to cover every session. It matches cosponsorships too, so include sponsorships and check the legislator's own entry when only primary bills count. To follow one bill into a later session, search that session by text and sponsor, since the reintroduced bill carries new IDs.
