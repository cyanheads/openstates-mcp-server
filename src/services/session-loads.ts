/**
 * @fileoverview Share one session import among the calls that ask for it. MCP clients commonly stop
 * waiting after 60 seconds, so an import can outlast the call that started it.
 * @module services/session-loads
 */
import type { Context } from '@cyanheads/mcp-ts-core';
import type { DataCanvas } from '@cyanheads/mcp-ts-core/canvas';
import { McpError } from '@cyanheads/mcp-ts-core/errors';
import { type sessionExport, stageSession } from './session-archive.js';

const importDeadlineMs = 10 * 60_000;
const downloadDeadlineMs = 5 * 60_000;
/** How long a failure waits for the repeat call that was told to collect the result. */
const failureLifetimeMs = 10 * 60_000;
const maxRemembered = 500;

type SessionSource = ReturnType<typeof sessionExport>;
type LoadedSession = Awaited<ReturnType<typeof stageSession>> & { canvasId: string };

interface SessionLoad {
  controller: AbortController;
  /** A caller was told to repeat the call, so the import continues with nobody waiting. */
  promised: boolean;
  result: Promise<LoadedSession>;
  settled: boolean;
  waiting: number;
}

/** Canvases exist only in this process, and so does the record of which archive each one holds. */
const loads = new Map<string, SessionLoad>();

function forget(key: string, load: SessionLoad) {
  if (loads.get(key) === load) loads.delete(key);
}

async function importSession(
  canvas: DataCanvas,
  source: SessionSource,
  ctx: Context,
): Promise<LoadedSession> {
  const downloadSignal = AbortSignal.any([ctx.signal, AbortSignal.timeout(downloadDeadlineMs)]);
  const instance = await canvas.acquire(undefined, ctx, { signal: ctx.signal });
  try {
    const coverage = await stageSession(instance, source, ctx.signal, downloadSignal);
    ctx.signal.throwIfAborted();
    return { canvasId: instance.canvasId, ...coverage };
  } catch (error) {
    await canvas.drop(instance.canvasId, ctx);
    throw error;
  }
}

function startLoad(key: string, canvas: DataCanvas, source: SessionSource, ctx: Context) {
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(importDeadlineMs)]);
  const load: SessionLoad = {
    controller,
    promised: false,
    result: importSession(canvas, source, { ...ctx, signal }),
    settled: false,
    waiting: 0,
  };
  loads.set(key, load);
  load.result.then(
    () => {
      load.settled = true;
      if (loads.size <= maxRemembered) return;
      for (const [oldest, { settled }] of loads) {
        if (!settled) continue;
        loads.delete(oldest);
        break;
      }
    },
    () => {
      load.settled = true;
      if (load.waiting || !load.promised) forget(key, load);
      else setTimeout(() => forget(key, load), failureLifetimeMs).unref();
    },
  );
  return load;
}

/** Whether a finished load still has its canvas. Throws the failure of one that has none. */
async function isLive(load: SessionLoad, canvas: DataCanvas, ctx: Context) {
  const { canvasId } = await load.result;
  try {
    await canvas.acquire(canvasId, ctx, { signal: ctx.signal });
    return true;
  } catch (error) {
    if (error instanceof McpError && error.data?.reason === 'canvas_not_found') return false;
    throw error;
  }
}

/**
 * Join the import of this archive, or reuse the canvas that already holds it. Returns `undefined`
 * when `patience` ends first, and the import then continues for a repeat of the call. An import that
 * no caller was told to come back for stops when its last caller leaves.
 */
export async function loadSharedSession(
  canvas: DataCanvas,
  source: SessionSource,
  ctx: Context,
  patience: AbortSignal,
): Promise<LoadedSession | undefined> {
  const key = JSON.stringify([ctx.tenantId, source.url, source.updated_at]);
  const known = loads.get(key);
  if (known?.settled) {
    const live = await isLive(known, canvas, ctx).catch((error: unknown) => {
      forget(key, known);
      throw error;
    });
    if (!live) forget(key, known);
  }
  const load = loads.get(key) ?? startLoad(key, canvas, source, ctx);
  const signal = AbortSignal.any([ctx.signal, patience]);
  const left = Promise.withResolvers<never>();
  const leave = () => left.reject(signal.reason);
  load.waiting += 1;
  signal.addEventListener('abort', leave, { once: true });
  try {
    signal.throwIfAborted();
    const loaded = await Promise.race([load.result, left.promise]);
    // A later call can try the roster again.
    if (loaded.missing_tables.includes('people')) forget(key, load);
    return loaded;
  } catch (error) {
    ctx.signal.throwIfAborted();
    if (!patience.aborted) throw error;
    // The import can finish in the same moment as the wait.
    if (load.settled) return await load.result;
    load.promised = true;
    return;
  } finally {
    signal.removeEventListener('abort', leave);
    load.waiting -= 1;
    if (!load.waiting && !load.promised && !load.settled) {
      forget(key, load);
      load.controller.abort();
    }
  }
}

/** Stop every running import. The canvas service releases the finished ones. */
export function shutdownSessionLoads() {
  for (const load of loads.values()) load.controller.abort();
  loads.clear();
}
