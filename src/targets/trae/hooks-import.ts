/** TRAE hook files to canonical `hooks.yaml`. */
import { join } from 'node:path';
import type { ImportResult } from '../../core/types.js';
import { readFileSafe, readNonBlankFile } from '../../utils/filesystem/fs.js';
import { isRecord } from '../../utils/types/guards.js';
import type { TargetLayoutScope } from '../catalog/target-descriptor.js';
import { writeImportedHooks } from '../import/imported-hooks.js';
import { installedByRecord, NEVER_INSTALLED } from '../import/installed-hooks.js';
import { readNativeHooks, type NativeHooks } from '../import/native-hook-reader.js';
import {
  TRAE_HOOK_OWNERSHIP,
  TRAE_HOOKS_FILE,
  TRAE_LEGACY_GLOBAL_HOOKS_FILE,
  TRAE_TARGET,
} from './constants.js';
import {
  acceptsTraeHook,
  importedHook,
  nativeTraeGroups,
  parseHookFile,
  TRAE_HOOK_RULES,
} from './hooks-format.js';

/** Versions up to 0.44 wrote each hook as a flat entry; read it as a group of one. */
function asGroup(row: unknown): unknown {
  return isRecord(row) && !Array.isArray(row.hooks) ? { ...row, hooks: [row] } : row;
}

function readEvents(raw: Record<string, unknown>): NativeHooks {
  const events = Object.entries(raw).map(([event, rows]) => [
    event,
    Array.isArray(rows) ? rows.map(asGroup) : rows,
  ]);
  return readNativeHooks(TRAE_HOOK_RULES, Object.fromEntries(events), (event, native) => {
    const hook = importedHook(native.handler, native.matcher);
    return acceptsTraeHook(event, hook) ? hook : null;
  });
}

export async function importTraeNativeHooks(
  root: string,
  results: ImportResult[],
  scope: TargetLayoutScope,
): Promise<void> {
  const current = await readNonBlankFile(join(root, TRAE_HOOKS_FILE));
  const isOld = current === null && scope === 'global';
  const fromPath = join(root, isOld ? TRAE_LEGACY_GLOBAL_HOOKS_FILE : TRAE_HOOKS_FILE);
  const doc = parseHookFile(isOld ? await readFileSafe(fromPath) : current);
  if (!doc || doc.enabled === false || (doc.version !== undefined && doc.version !== 1)) return;
  if (doc.hooks !== undefined && !isRecord(doc.hooks)) return;
  // A missing file does not tell which hooks the user removed.
  const wasInstalled =
    current === null
      ? NEVER_INSTALLED
      : await installedByRecord(root, TRAE_HOOK_OWNERSHIP, nativeTraeGroups);
  await writeImportedHooks(
    root,
    { target: TRAE_TARGET, fromPath, ...readEvents(doc.hooks ?? {}), wasInstalled },
    results,
  );
}
