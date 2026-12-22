/** Writes the hooks read from a tool into `hooks.yaml`, beside the ones the tool never had. */
import { dirname, join } from 'node:path';
import { stringify } from 'yaml';
import { parseHooks } from '../../canonical/features/hooks.js';
import { AB_HOOKS } from '../../core/canonical-paths.js';
import { handlerKey } from '../../core/generate/native-handlers.js';
import { getHookText } from '../../core/hook-command.js';
import type { HookEntry, Hooks, ImportResult } from '../../core/types.js';
import { mkdirp, writeFileAtomic } from '../../utils/filesystem/fs.js';
import type { NativeHooks } from './native-hook-reader.js';

/** True when agentsmesh had put this canonical hook into the tool. */
export type InstalledCheck = (event: string, entry: HookEntry) => boolean;

export interface ImportedHooks extends NativeHooks {
  readonly target: string;
  readonly fromPath: string;
  readonly wasInstalled: InstalledCheck;
  /** The matcher an import gives for `matcher`, when the tool has its own tool names. */
  readonly importedMatcher?: (matcher: string) => string;
}

function entriesOf(hooks: Hooks, event: string): readonly HookEntry[] {
  return (Object.hasOwn(hooks, event) ? hooks[event] : undefined) ?? [];
}

/**
 * The canonical hooks after an import. A canonical hook goes only when agentsmesh
 * had installed it in the tool and it is gone there; one that is still there but
 * switched off or limited stays.
 */
function mergeEvent(
  event: string,
  current: readonly HookEntry[],
  args: ImportedHooks,
): HookEntry[] {
  const { hooks, leftOut, wasInstalled, importedMatcher = (matcher) => matcher } = args;
  const key = (entry: HookEntry): string =>
    handlerKey(importedMatcher(entry.matcher || '*'), { ...entry });
  // Tools can drop a timeout, and a user can change it: still the same hook.
  const identity = (entry: HookEntry): string => key({ ...entry, timeout: undefined });

  const imported = entriesOf(hooks, event);
  const known = new Set(imported.map(identity));
  const others = leftOut.get(event);
  const kept = current.filter(
    (entry) =>
      !known.has(identity(entry)) &&
      (!wasInstalled(event, entry) || others === null || !!others?.includes(getHookText(entry))),
  );
  // An unchanged hook keeps its canonical spelling, such as a timeout of 1.5.
  const spelled = imported.map((entry) => current.find((c) => key(c) === key(entry)) ?? entry);
  return [...spelled, ...kept];
}

export async function writeImportedHooks(
  root: string,
  args: ImportedHooks,
  results: ImportResult[],
): Promise<void> {
  const path = join(root, AB_HOOKS);
  const canonical: Hooks = (await parseHooks(path)) ?? {};
  const next: Hooks = {};
  let isChanged = false;
  for (const event of new Set([...Object.keys(args.hooks), ...Object.keys(canonical)])) {
    const current = entriesOf(canonical, event);
    const merged = mergeEvent(event, current, args);
    if (merged.length > 0) next[event] = merged;
    isChanged ||= merged.length !== current.length || !current.every((c) => merged.includes(c));
  }
  if (Object.keys(args.hooks).length === 0 && !isChanged) return;
  // Writing an equal file would only drop the user's comments.
  if (isChanged) {
    await mkdirp(dirname(path));
    await writeFileAtomic(path, stringify(next));
  }
  results.push({
    fromTool: args.target,
    fromPath: args.fromPath,
    toPath: AB_HOOKS,
    feature: 'hooks',
  });
}
