/**
 * `skipped_outputs` in `.agentsmesh/.lock`: files the last run refused to write,
 * with the reason. The canonical content is not installed there, so `check`
 * fails until a run writes them. A full run replaces the map; it is absent when
 * it would be empty.
 */

import type { GenerateResult } from '../../core/result-types.js';
import type { SkippedOutputRecord } from '../../core/config-types.js';
import { isRecord } from '../../utils/types/guards.js';

export type SkippedOutputMap = Record<string, SkippedOutputRecord>;

export function parseSkippedOutputs(raw: unknown): SkippedOutputMap | undefined {
  if (!isRecord(raw)) return undefined;
  const out: SkippedOutputMap = {};
  for (const [path, value] of Object.entries(raw)) {
    if (!isRecord(value) || typeof value.target !== 'string') continue;
    out[path] = { target: value.target, reason: String(value.reason ?? '') };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function buildSkippedOutputs(results: readonly GenerateResult[]): SkippedOutputMap {
  const out: SkippedOutputMap = {};
  for (const r of results) {
    if (r.status !== 'skipped') continue;
    out[r.path.replace(/\\/g, '/')] ??= { target: r.target, reason: r.skipReason ?? '' };
  }
  return out;
}

/**
 * The map after a run. Entries of targets the run left out (`--targets`) stay,
 * because nothing looked at their files again, unless another target wrote the file.
 */
export function nextSkippedOutputs(
  previous: SkippedOutputMap | undefined,
  run: SkippedOutputMap,
  leftOutTargets: readonly string[],
  written: Readonly<Record<string, string>> = {},
): SkippedOutputMap | undefined {
  const carried = Object.entries(previous ?? {}).filter(
    ([path, entry]) => leftOutTargets.includes(entry.target) && !Object.hasOwn(written, path),
  );
  const next = Object.fromEntries(
    [...carried, ...Object.entries(run)].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  return Object.keys(next).length > 0 ? next : undefined;
}
