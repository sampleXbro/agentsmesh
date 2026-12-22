/** Factory hook files to canonical `hooks.yaml`. */
import { join } from 'node:path';
import type { HookEntry } from '../../core/hook-types.js';
import type { ImportResult } from '../../core/types.js';
import type { NativeHandler } from '../../core/generate/native-handlers.js';
import { isRecord } from '../../utils/types/guards.js';
import { readFileSafe, readNonBlankFile } from '../../utils/filesystem/fs.js';
import { writeImportedHooks } from '../import/imported-hooks.js';
import { installedByRecord, NEVER_INSTALLED } from '../import/installed-hooks.js';
import { readNativeHooks } from '../import/native-hook-reader.js';
import {
  FACTORY_DROID_HOOK_OWNERSHIP,
  FACTORY_DROID_HOOKS_FILE,
  FACTORY_DROID_LEGACY_HOOKS_FILE,
  FACTORY_DROID_SETTINGS_FILE,
  FACTORY_DROID_TARGET,
} from './constants.js';
import { acceptsFactoryHook, FACTORY_HOOK_RULES, factoryGroups } from './hooks-format.js';
import { parseSettings } from './settings-file.js';

function effectiveStandalone(root: Record<string, unknown>): Record<string, unknown> {
  const wrapped = root.hooks;
  if (!isRecord(wrapped)) return root;
  const { hooks: _old, ...native } = root;
  // Old AgentsMesh generated a settings-style wrapper in this standalone file.
  // Native fields of mixed documents have precedence.
  return { ...wrapped, ...native };
}

/** Canonical has no field for these, so another tool would run the hook without them. */
function hasFactoryOnlyOption(
  { commandRegex }: Record<string, unknown>,
  { onFailure, preserveRiskLevel }: Record<string, unknown>,
): boolean {
  return [commandRegex, onFailure, preserveRiskLevel].some((v) => v !== null && v !== undefined);
}

function toEntry(event: string, { group, handler, matcher }: NativeHandler): HookEntry | null {
  if (hasFactoryOnlyOption(group, handler)) return null;
  const entry: HookEntry = { matcher, type: 'command', command: String(handler.command) };
  if (typeof handler.timeout === 'number') entry.timeout = handler.timeout;
  return acceptsFactoryHook(event, entry) ? entry : null;
}

export async function importFactoryNativeHooks(
  root: string,
  results: ImportResult[],
): Promise<void> {
  const source = join(root, FACTORY_DROID_HOOKS_FILE);
  const standalone = await readNonBlankFile(source);
  const backup =
    standalone === null ? await readFileSafe(join(root, FACTORY_DROID_LEGACY_HOOKS_FILE)) : null;
  const settingsFile = parseSettings(await readFileSafe(join(root, FACTORY_DROID_SETTINGS_FILE)));
  const settings = settingsFile?.hooks;
  const local = parseSettings(
    await readFileSafe(join(root, '.factory/settings.local.json')),
  )?.hooks;
  const file = parseSettings(standalone ?? backup);
  const effective = { ...(isRecord(settings) ? settings : {}), ...effectiveStandalone(file ?? {}) };
  if (
    (isRecord(local)
      ? (local.hooksDisabled ?? effective.hooksDisabled)
      : effective.hooksDisabled) === true
  )
    return;
  // A missing or broken file does not tell which hooks the user removed.
  const isComplete = standalone !== null && file !== null && settingsFile !== null;
  const other = backup !== null ? FACTORY_DROID_LEGACY_HOOKS_FILE : FACTORY_DROID_SETTINGS_FILE;
  await writeImportedHooks(
    root,
    {
      target: FACTORY_DROID_TARGET,
      fromPath: standalone !== null ? source : join(root, other),
      ...readNativeHooks(FACTORY_HOOK_RULES, effective, toEntry),
      wasInstalled: isComplete
        ? await installedByRecord(root, FACTORY_DROID_HOOK_OWNERSHIP, factoryGroups)
        : NEVER_INSTALLED,
    },
    results,
  );
}
