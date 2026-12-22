/** Reads Deep Agents hooks, both v2 groups and the older dotted-event lists. */
import { join } from 'node:path';
import type { NativeHandler } from '../../core/generate/native-handlers.js';
import type { HookEntry, ImportResult } from '../../core/types.js';
import { readNonBlankFile } from '../../utils/filesystem/fs.js';
import { isRecord } from '../../utils/types/guards.js';
import { writeImportedHooks } from '../import/imported-hooks.js';
import { installedByRecord, NEVER_INSTALLED } from '../import/installed-hooks.js';
import { readNativeHooks, type NativeHooks } from '../import/native-hook-reader.js';
import {
  DEEPAGENTS_CLI_GLOBAL_HOOKS_FILE as FILE,
  DEEPAGENTS_CLI_HOOK_OWNERSHIP_FILE as OWNERSHIP,
  DEEPAGENTS_CLI_TARGET,
} from './constants.js';
import { deepagentsHooksToCanonical } from './hooks-format.js';
import {
  acceptsDeepagentsHook,
  DEEPAGENTS_HOOK_RULES,
  parseJsonObject,
  toDeepagentsNativeGroups,
} from './native-hooks-format.js';

function toEntry(event: string, { handler, matcher }: NativeHandler): HookEntry | null {
  // Another tool would run a fail-closed hook without its approval rule.
  if (handler.onError === 'deny') return null;
  const { command, timeout } = handler;
  const entry: HookEntry = { matcher, command: String(command), type: 'command' };
  if (typeof timeout === 'number' && timeout > 0) entry.timeout = timeout;
  return acceptsDeepagentsHook(event, entry) ? entry : null;
}

export function importDeepagentsNativeGroups(raw: unknown): NativeHooks {
  return readNativeHooks(DEEPAGENTS_HOOK_RULES, isRecord(raw) ? raw : {}, toEntry);
}

export async function importDeepagentsNativeHooks(
  projectRoot: string,
  results: ImportResult[],
): Promise<void> {
  const fromPath = join(projectRoot, FILE);
  const content = await readNonBlankFile(fromPath);
  const doc = parseJsonObject(content);
  if (content === null || !doc) return;
  const { hooks: raw = {} } = doc;
  if (!isRecord(raw) && !Array.isArray(raw)) return;
  const native = Array.isArray(raw)
    ? { hooks: deepagentsHooksToCanonical(raw), leftOut: new Map() }
    : importDeepagentsNativeGroups(raw);
  // The versions that wrote the older list kept no record.
  const wasInstalled = Array.isArray(raw)
    ? NEVER_INSTALLED
    : await installedByRecord(projectRoot, OWNERSHIP, toDeepagentsNativeGroups);
  await writeImportedHooks(
    projectRoot,
    { target: DEEPAGENTS_CLI_TARGET, fromPath, ...native, wasInstalled },
    results,
  );
}
