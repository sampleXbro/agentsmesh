/** Native Antigravity `hooks.json` (named groups or the old event lists) -> canonical hooks. */
import { join } from 'node:path';
import type { NativeHandler } from '../../core/generate/native-handlers.js';
import type { HookEntry, ImportResult } from '../../core/types.js';
import { readFileSafe } from '../../utils/filesystem/fs.js';
import { isRecord } from '../../utils/types/guards.js';
import type { TargetLayoutScope } from '../catalog/target-descriptor.js';
import { writeImportedHooks } from '../import/imported-hooks.js';
import { installedByLock } from '../import/installed-hooks.js';
import {
  mergeNativeHooks,
  readNativeHooks,
  type NativeHooks,
} from '../import/native-hook-reader.js';
import { ANTIGRAVITY_TARGET } from './constants.js';
import {
  acceptsAntigravityHook,
  ANTIGRAVITY_HOOK_RULES as RULES,
  decodeHooks,
  hooksFileFor,
  isToolEvent,
  matcherGroups,
  toCanonicalMatcher,
} from './hooks-format.js';

function toEntry(event: string, { handler, matcher }: NativeHandler): HookEntry {
  return {
    type: 'command',
    command: String(handler.command),
    matcher: (isToolEvent(event) ? toCanonicalMatcher(matcher) : matcher) || '*',
    ...(typeof handler.timeout === 'number' && { timeout: handler.timeout }),
  };
}

function readGroup(group: Record<string, unknown>): NativeHooks {
  const events = Object.entries(group).map(([event, entries]) => [
    event,
    matcherGroups(event, entries),
  ]);
  const isOff = group.enabled === false;
  return readNativeHooks(RULES, Object.fromEntries(events), (event, native) =>
    isOff ? null : toEntry(event, native),
  );
}

export async function importAntigravityHooks(
  root: string,
  scope: TargetLayoutScope,
  results: ImportResult[],
): Promise<void> {
  const path = hooksFileFor(scope);
  const fromPath = join(root, path);
  const parsed = decodeHooks((await readFileSafe(fromPath)) ?? '');
  if (!parsed) return;
  const groups = Object.values(parsed).filter(isRecord);
  // Lists of older versions hold matcher groups for every event. Beside named groups they do not run.
  const lists = Object.entries(parsed).filter(([, value]) => Array.isArray(value));
  const old = readNativeHooks(RULES, Object.fromEntries(lists), (event, native) =>
    groups.length > 0 ? null : toEntry(event, native),
  );
  const native = mergeNativeHooks([...groups.map(readGroup), old]);
  const wasInstalled = await installedByLock(root, ANTIGRAVITY_TARGET, path, (event, entry) =>
    acceptsAntigravityHook(event, entry) ? path : undefined,
  );
  await writeImportedHooks(
    root,
    {
      target: ANTIGRAVITY_TARGET,
      fromPath,
      ...native,
      wasInstalled,
      importedMatcher: toCanonicalMatcher,
    },
    results,
  );
}
