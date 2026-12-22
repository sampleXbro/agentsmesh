/** Native TRAE IDE hooks and explicit ownership of generated matcher groups. */
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { GenerateResult } from '../../core/types.js';
import { computeStatus } from '../../core/generate/feature-loop.js';
import { mergeOwnedHookGroups } from '../../core/generate/hook-group-ownership.js';
import { skippedEvents, skippedHookResults } from '../../core/generate/skipped-hooks.js';
import { readFileSafe, readNonBlankFile } from '../../utils/filesystem/fs.js';
import { isRecord } from '../../utils/types/guards.js';
import type { GlobalEmitter } from '../catalog/target-descriptor.js';
import { TRAE_HOOK_OWNERSHIP, TRAE_HOOKS_FILE, TRAE_TARGET } from './constants.js';
import { importedHook, nativeTraeGroups, parseHookFile, TRAE_HOOK_RULES } from './hooks-format.js';
import { isOldEntry, isOldOutput } from './old-hooks.js';

type EventMap = Record<string, unknown>;

/** The generated group that replaces a flat entry of an older version, if there is one. */
function isReplaced(event: string, entry: unknown, generated: Record<string, unknown[]>): boolean {
  if (!isOldEntry(entry)) return false;
  const hook = importedHook(entry, typeof entry.matcher === 'string' ? entry.matcher : '');
  const group = nativeTraeGroups({ [event]: [hook] })[event]?.[0];
  return group !== undefined && !!generated[event]?.some((item) => isDeepStrictEqual(item, group));
}

/** The user's events without the flat entries that a generated group replaces. */
function withoutReplaced(existing: EventMap, generated: Record<string, unknown[]>): EventMap {
  const events: EventMap = {};
  for (const [event, rows] of Object.entries(existing)) {
    const kept = Array.isArray(rows)
      ? rows.filter((row) => !isReplaced(event, row, generated))
      : rows;
    // An event that held only replaced entries was not an empty list of the user.
    if (!isDeepStrictEqual(kept, []) || isDeepStrictEqual(rows, [])) events[event] = kept;
  }
  return events;
}

function output(path: string, before: string | null, root: EventMap): GenerateResult {
  const unchanged = before !== null && isDeepStrictEqual(parseHookFile(before), root);
  const content = unchanged ? before : JSON.stringify(root, null, 2);
  return {
    path,
    target: TRAE_TARGET,
    content,
    currentContent: before ?? undefined,
    status: computeStatus(before, content),
  };
}

function limitedNotice(event: string): string {
  return `TRAE hooks.json has a canonical ${event} hook that is turned off or has a loop_limit; it is not written a second time`;
}

export const emitTraeNativeHooks: GlobalEmitter = async (canonical, root, features) => {
  const [before, beforeOwnership] = await Promise.all([
    readNonBlankFile(join(root, TRAE_HOOKS_FILE)),
    readFileSafe(join(root, TRAE_HOOK_OWNERSHIP)),
  ]);
  const hooksFile = { target: TRAE_TARGET, path: TRAE_HOOKS_FILE, before };
  const generated = features.has('hooks') ? nativeTraeGroups(canonical.hooks ?? {}) : {};
  const file = parseHookFile(before);
  const ownership = parseHookFile(beforeOwnership);
  const existing = file?.hooks === undefined ? {} : isRecord(file.hooks) ? file.hooks : null;
  const isOld =
    beforeOwnership === null &&
    existing !== null &&
    (await isOldOutput(root, TRAE_HOOKS_FILE, before, existing));
  const isEmpty = (map: EventMap): boolean => Object.keys(map).length === 0;
  const hasNothingOfOurs = before === null || (ownership !== null && isEmpty(ownership) && !isOld);
  if (isEmpty(generated) && hasNothingOfOurs) return [];
  if (!file || !ownership || !existing || (file.version !== undefined && file.version !== 1)) {
    return skippedHookResults({
      ...hooksFile,
      ownershipPath: TRAE_HOOK_OWNERSHIP,
      beforeOwnership,
      reason:
        'The TRAE hooks file or its ownership record is not valid, or its version is not 1. Fix it, then generate again.',
    });
  }
  const users = isOld ? {} : withoutReplaced(existing, generated);
  const merged = mergeOwnedHookGroups(users, generated, ownership, TRAE_HOOK_RULES);
  const notices = merged.limited.map(limitedNotice);
  const skipped = skippedEvents(hooksFile, 'TRAE', users, generated);
  const written = {
    ...output(TRAE_HOOKS_FILE, before, { ...file, version: 1, hooks: merged.groups }),
    ...(notices.length > 0 ? { notices } : {}),
  };
  // Without a result for it, cleanup removes the record.
  if (isEmpty(merged.ownership)) return [{ ...written, isCleanup: true }, ...skipped];
  return [written, output(TRAE_HOOK_OWNERSHIP, beforeOwnership, merged.ownership), ...skipped];
};
