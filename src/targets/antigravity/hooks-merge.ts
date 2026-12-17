/** Preserve user hook groups. Only replace the reserved generated group and migrate
 * the old format (recognized event arrays at the top level) when writing a new group. */
import type { GeneratedOutputMerger } from '../catalog/target-descriptor.js';
import { ANTIGRAVITY_HOOKS_FILE, ANTIGRAVITY_GLOBAL_HOOKS_FILE } from './constants.js';

import { decodeHooks, GENERATED_GROUP, isHookEvent } from './hooks-format.js';

const HOOKS_PATHS = [ANTIGRAVITY_HOOKS_FILE, ANTIGRAVITY_GLOBAL_HOOKS_FILE];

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

  const merged = Object.fromEntries(
    Object.entries(baseObject).filter(([key, value]) => {
      if (key === GENERATED_GROUP) return false;
      return !(
        Object.hasOwn(incoming, GENERATED_GROUP) &&
        isHookEvent(key) &&
        Array.isArray(value)
      );
    }),
  );
  const existing = baseObject[GENERATED_GROUP];
  const next = incoming[GENERATED_GROUP];
  if (
    next &&
    typeof next === 'object' &&
    existing &&
    typeof existing === 'object' &&
    'enabled' in existing &&
    existing.enabled === false
  ) {
    // A user can intentionally disable the otherwise generated group.
    incoming[GENERATED_GROUP] = { ...next, enabled: false };
  }
  return JSON.stringify({ ...merged, ...incoming }, null, 2);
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
