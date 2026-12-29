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
import { dataframeDescribe } from './mcp-server/tools/definitions/dataframe-describe.tool.js';
import { dataframeDrop } from './mcp-server/tools/definitions/dataframe-drop.tool.js';
import { dataframeQuery } from './mcp-server/tools/definitions/dataframe-query.tool.js';
import { getBill } from './mcp-server/tools/definitions/get-bill.tool.js';
import { getBillText } from './mcp-server/tools/definitions/get-bill-text.tool.js';
import { getCommittee } from './mcp-server/tools/definitions/get-committee.tool.js';
import { getEvent } from './mcp-server/tools/definitions/get-event.tool.js';
import { getJurisdiction } from './mcp-server/tools/definitions/get-jurisdiction.tool.js';
import { getLegislatorsByLocation } from './mcp-server/tools/definitions/get-legislators-by-location.tool.js';
import { listJurisdictions } from './mcp-server/tools/definitions/list-jurisdictions.tool.js';
import { loadSession } from './mcp-server/tools/definitions/load-session.tool.js';
import { searchBills } from './mcp-server/tools/definitions/search-bills.tool.js';
import { searchCommittees } from './mcp-server/tools/definitions/search-committees.tool.js';
import { searchEvents } from './mcp-server/tools/definitions/search-events.tool.js';
import { searchPeople } from './mcp-server/tools/definitions/search-people.tool.js';
import { setCanvas } from './services/canvas-accessor.js';
import {
  initOpenStatesApiService,
  shutdownOpenStatesApiService,
} from './services/openstates/openstates-service.js';
import { shutdownSessionLoads } from './services/session-loads.js';

// DuckDB loads lazily. A blank value means unset. Operators can opt out with CANVAS_PROVIDER_TYPE=none.
process.env.CANVAS_PROVIDER_TYPE ||= 'duckdb';

await createApp({
  name: 'openstates-mcp-server',
  title: 'openstates-mcp-server',
  // Canvases are addressed by ID and do not rely on a transport session.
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
    getBillText,
    searchPeople,
    getLegislatorsByLocation,
    searchCommittees,
    getCommittee,
    searchEvents,
    getEvent,
    listJurisdictions,
    getJurisdiction,
    loadSession,
    dataframeQuery,
    dataframeDescribe,
    dataframeDrop,
  ],
  resources: [jurisdictionResource],
  prompts: [billResearch, legislatorProfile],
  skills: 'skills',
  instructions:
    'Open States lists the 50 US states, DC and five territories. Record coverage varies. Use openstates_get_jurisdiction with include=legislative_sessions for one jurisdiction’s exact session IDs and CSV downloads. Use openstates_list_jurisdictions for the inventory.\n- Scope openstates_search_bills by jurisdiction or q. Use openstates_get_bill for a specific bill and openstates_get_bill_text to read a version. For SQL across a session, repeat openstates_load_session until its status is ready, then pass the canvas_id to openstates_dataframe_query.\n- Scope openstates_search_people by jurisdiction or person ID. Resolve sponsor and voter IDs without a jurisdiction to include former members. Location results distinguish state legislators from Congress by jurisdiction.classification (state or country).\n- Committee and event searches require a jurisdiction. Coverage varies by state. Search removed events separately for past hearings.\n- Request related data with include, as an array or comma-separated list.',
  landing: { requireAuth: false },
  setup(core) {
    setCanvas(core.canvas);
    const serverConfig = getServerConfig();
    initOpenStatesApiService(core.config, core.storage, serverConfig);
  },
  teardown() {
    shutdownSessionLoads();
    setCanvas(undefined);
    shutdownOpenStatesApiService();
  },
});
