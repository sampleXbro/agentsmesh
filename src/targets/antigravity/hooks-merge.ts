/** Merge into the user's `hooks.json`: every named group in it belongs to the user, except
 * the reserved generated one. A `null` in the new content removes that top-level entry. */
import { isDeepStrictEqual } from 'node:util';
import { withoutForeignHandlers } from '../../core/generate/native-handlers.js';
import { isRecord } from '../../utils/types/guards.js';
import type { GeneratedOutputMerger } from '../catalog/target-descriptor.js';
import { ANTIGRAVITY_HOOKS_FILE, ANTIGRAVITY_GLOBAL_HOOKS_FILE } from './constants.js';
import { decodeHooks, GENERATED_GROUP, groupHandlers } from './hooks-format.js';

const HOOKS_PATHS = [ANTIGRAVITY_HOOKS_FILE, ANTIGRAVITY_GLOBAL_HOOKS_FILE];

/** Antigravity runs every enabled group, so a handler a user group runs must not repeat. */
function withoutUserHandlers(
  generated: Record<string, unknown>,
  userGroups: readonly unknown[],
): Record<string, unknown> {
  const running = userGroups.filter(isRecord).filter((group) => group.enabled !== false);
  const events: Record<string, unknown> = {};
  for (const [event, rows] of Object.entries(generated)) {
    if (!Array.isArray(rows)) continue;
    const users = running.flatMap((group) => groupHandlers(event, group[event]));
    const left = withoutForeignHandlers(rows, users);
    if (left.length > 0) events[event] = left;
  }
  return events;
}

/** @returns Merged JSON, the base verbatim when it is not a JSON object, or null. */
export function mergeAntigravityHooksContent(
  base: string | null,
  newContent: string,
): string | null {
  if (base === null || base.trim() === '') return null;
  const incoming = decodeHooks(newContent);
  if (incoming === null) return null;
  const baseObject = decodeHooks(base);
  if (baseObject === null) return base;

  const kept = Object.entries(baseObject).filter(
    ([key]) => key !== GENERATED_GROUP && incoming[key] !== null,
  );
  const merged = Object.fromEntries(kept);
  const next = incoming[GENERATED_GROUP];
  const events = isRecord(next) ? withoutUserHandlers(next, Object.values(merged)) : {};
  if (Object.keys(events).length > 0) {
    const previous = baseObject[GENERATED_GROUP];
    // A user can intentionally disable the otherwise generated group.
    const isDisabled = isRecord(previous) && previous.enabled === false;
    merged[GENERATED_GROUP] = isDisabled ? { ...events, enabled: false } : events;
  }
  // Nothing to change: keep the user's own formatting.
  return isDeepStrictEqual(merged, baseObject) ? base : JSON.stringify(merged, null, 2);
}

export const mergeAntigravityHooks: GeneratedOutputMerger = (
  existing,
  pending,
  newContent,
  resolvedPath,
) =>
  HOOKS_PATHS.includes(resolvedPath)
    ? mergeAntigravityHooksContent(pending?.content ?? existing, newContent)
    : null;
