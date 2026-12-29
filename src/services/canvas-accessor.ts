/** @fileoverview Share the optional canvas service installed by setup. */
import type { DataCanvas } from '@cyanheads/mcp-ts-core/canvas';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';

let service: DataCanvas | undefined;

/** Bind the framework-managed provider for this server. */
export function setCanvas(canvas: DataCanvas | undefined) {
  service = canvas;
}

/** Only analytics tools require a native engine. */
export function getCanvas(): DataCanvas {
  if (!service) {
    throw serviceUnavailable(
      'Session analytics require CANVAS_PROVIDER_TYPE=duckdb and @duckdb/node-api. Use openstates_search_bills for API records.',
      { reason: 'canvas_unavailable' },
    );
  }
  return service;
}
