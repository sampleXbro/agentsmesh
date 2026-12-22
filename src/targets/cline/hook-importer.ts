/**
 * Import Cline hook scripts from `.cline/hooks/` into canonical hooks.yaml.
 *
 * Project scope resolves this against the project root; global scope
 * resolves the identical relative path against `$HOME` (CLI docs:
 * `~/.cline/hooks`) — a single read covers both.
 *
 * Current dispatchers carry JSON metadata and are never executed on import.
 * Earlier indexed wrappers remain importable via their original metadata:
 *   # agentsmesh-event:   <canonical event name>
 *   # agentsmesh-matcher: <matcher pattern>
 *   # agentsmesh-command: <shell command>
 */

import { join, basename, dirname } from 'node:path';
import type { ImportResult } from '../../core/types.js';
import { readDirRecursiveNoSymlinks, readFileSafe } from '../../utils/filesystem/fs.js';
import { writeImportedHooks } from '../import/imported-hooks.js';
import { installedByLock } from '../import/installed-hooks.js';
import { CLINE_TARGET, CLINE_HOOKS_DIR } from './constants.js';
import { acceptsClineHook, nativeClineEvent, readGeneratedClineHook } from './hook-generator.js';
import type { Hooks } from '../../core/hook-types.js';

function extractMeta(content: string, key: string): string | null {
  const match = content.match(new RegExp(`^# agentsmesh-${key}:\\s*(.+)$`, 'm'));
  return match?.[1]?.trim() ?? null;
}

interface ClineHookFiles {
  readonly hooks: Hooks;
  /** Names of dispatcher files that are not ours any more, so their hooks are unknown. */
  readonly unreadable: ReadonlySet<string>;
}

async function readHookFiles(files: readonly string[]): Promise<ClineHookFiles> {
  const hooks: Hooks = {};
  const unreadable = new Set<string>();
  const nativeEvents = new Set<string>();
  for (const path of files.filter((f) => f.endsWith('.cjs'))) {
    const current = readGeneratedClineHook((await readFileSafe(path)) ?? '');
    if (current && basename(path) === `${nativeClineEvent(current.event)}.cjs`) {
      hooks[current.event] = current.entries;
      nativeEvents.add(current.event);
    } else {
      unreadable.add(basename(path));
    }
  }
  const shFiles = files.filter((f) => basename(f).endsWith('.sh'));
  for (const srcPath of shFiles) {
    const content = await readFileSafe(srcPath);
    if (!content) continue;
    const event = extractMeta(content, 'event');
    const command = extractMeta(content, 'command');
    if (!event || !command || nativeEvents.has(event) || Object.hasOwn(Object.prototype, event))
      continue;
    const matcher = extractMeta(content, 'matcher') ?? '*';
    (hooks[event] ??= []).push({ matcher, command });
  }
  return { hooks, unreadable };
}

/**
 * Import Cline hook scripts into canonical hooks.yaml.
 *
 * @param projectRoot - Project root directory (or homedir() for global mode)
 * @param results - Import results accumulator
 */
export async function importClineHooks(
  projectRoot: string,
  results: ImportResult[],
): Promise<void> {
  const hooksDir = join(projectRoot, CLINE_HOOKS_DIR);
  const files = (await readDirRecursiveNoSymlinks(hooksDir).catch(() => []))
    .filter((f) => dirname(f) === hooksDir)
    .sort();
  // Without any file, the generated ones may just not be in this checkout.
  if (files.length === 0) return;
  const { hooks, unreadable } = await readHookFiles(files);
  const folder = `${CLINE_HOOKS_DIR}/`;
  const wasInstalled = await installedByLock(projectRoot, CLINE_TARGET, folder, (event, entry) => {
    const name = `${nativeClineEvent(event)}.cjs`;
    return acceptsClineHook(event, entry) && !unreadable.has(name) ? folder + name : undefined;
  });
  await writeImportedHooks(
    projectRoot,
    { target: CLINE_TARGET, fromPath: hooksDir, hooks, leftOut: new Map(), wasInstalled },
    results,
  );
}
