#!/usr/bin/env node
/**
 * @fileoverview openstates-mcp-server MCP server entry point.
 * @module index
 */

import { createApp } from '@cyanheads/mcp-ts-core';
import { getServerConfig } from './config/server-config.js';
// Prompts
import { billResearch } from './mcp-server/prompts/definitions/bill-research.prompt.js';
import { legislatorProfile } from './mcp-server/prompts/definitions/legislator-profile.prompt.js';
// Resources
import { jurisdictionResource } from './mcp-server/resources/definitions/jurisdiction.resource.js';
// Tools
import { getBill } from './mcp-server/tools/definitions/get-bill.tool.js';
import { getCommittee } from './mcp-server/tools/definitions/get-committee.tool.js';
import { getEvent } from './mcp-server/tools/definitions/get-event.tool.js';
import { getJurisdiction } from './mcp-server/tools/definitions/get-jurisdiction.tool.js';
import { getLegislatorsByLocation } from './mcp-server/tools/definitions/get-legislators-by-location.tool.js';
import { listJurisdictions } from './mcp-server/tools/definitions/list-jurisdictions.tool.js';
import { searchBills } from './mcp-server/tools/definitions/search-bills.tool.js';
import { searchCommittees } from './mcp-server/tools/definitions/search-committees.tool.js';
import { searchEvents } from './mcp-server/tools/definitions/search-events.tool.js';
import { searchPeople } from './mcp-server/tools/definitions/search-people.tool.js';
import {
  initOpenStatesApiService,
  shutdownOpenStatesApiService,
} from './services/openstates/openstates-service.js';

await createApp({
  name: 'openstates-mcp-server',
  title: 'openstates-mcp-server',
  /**
   * Every tool here is a read-through to the Open States API — none suspends on
   * `ctx.requestInput`, so nothing needs a session to resume into. Declaring the posture in
   * source rather than leaving it to the schema default (`auto`, which resolves to stateful)
   * keeps a deployment that never sets `MCP_SESSION_MODE` from standing up a session store it
   * has no use for. `MCP_SESSION_MODE` still overrides when it carries a meaningful value.
   */
  sessionMode: 'stateless',
  usageReporting: { endpoint: 'https://telemetry.cyanheads.com/v1/reports' },
  cacheHints: {
    'tools/list': { ttlMs: 3_600_000, cacheScope: 'public' },
    'prompts/list': { ttlMs: 3_600_000, cacheScope: 'public' },
    'resources/list': { ttlMs: 3_600_000, cacheScope: 'public' },
    'resources/templates/list': { ttlMs: 3_600_000, cacheScope: 'public' },
    'server/discover': { ttlMs: 3_600_000, cacheScope: 'public' },
  },
  tools: [
    searchBills,
    getBill,
    searchPeople,
    getLegislatorsByLocation,
    searchCommittees,
    getCommittee,
    searchEvents,
    getEvent,
    listJurisdictions,
    getJurisdiction,
  ],
  resources: [jurisdictionResource],
  prompts: [billResearch, legislatorProfile],
  skills: 'skills',
  instructions:
    'Open States MCP server — US state legislative data for all 50 states, DC, and 5 US territories.\n' +
    '- Use openstates_list_jurisdictions or openstates_get_jurisdiction (include=legislative_sessions) to discover valid session identifiers before filtering bill searches.\n' +
    '- Either jurisdiction or q is required for openstates_search_bills, and either jurisdiction or id (OCD person IDs) for openstates_search_people.\n' +
    '- jurisdiction is required for openstates_search_committees and openstates_search_events — the schema rejects a call that omits it.\n' +
    '- openstates_search_people with id resolves the person IDs carried by openstates_get_bill sponsorships and openstates_get_committee memberships, several at once.\n' +
    '- openstates_get_legislators_by_location returns a coordinate\'s US Senators and Representative alongside its state legislators; jurisdiction.classification ("state" vs "country") separates the two tiers.\n' +
    '- Committee and event tools are experimental — not all states have coverage.\n' +
    '- All tools accept optional openstatesApiKey to use your own quota when the shared budget runs out. Omit or leave blank for the server key. Only use trusted clients and servers. Clients may retain arguments and the configured API endpoint receives the key. Cache hits spend no quota and do not validate keys.\n- Use include parameter on search and get tools to request related data inline and avoid N+1 follow-up calls.',
  landing: { requireAuth: false },
  setup(core) {
    const serverConfig = getServerConfig();
    initOpenStatesApiService(core.config, core.storage, serverConfig);
  },
  teardown() {
    shutdownOpenStatesApiService();
  },
});
