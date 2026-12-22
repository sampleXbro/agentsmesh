/** Kiro hook files, one or more hooks in each, to canonical `hooks.yaml`. */
import { join, relative } from 'node:path';
import { hashOutputContent } from '../../config/core/lock-outputs.js';
import { readLock } from '../../config/core/lock.js';
import type { Hooks, ImportResult } from '../../core/types.js';
import { readDirRecursiveNoSymlinks, readFileSafe } from '../../utils/filesystem/fs.js';
import { logger } from '../../utils/output/logger.js';
import { writeImportedHooks, type InstalledCheck } from '../import/imported-hooks.js';
import { KIRO_HOOKS_DIR, KIRO_TARGET } from './constants.js';
import { kiroHookOutput, parseKiroHookFile } from './hook-format.js';

/** The lock keeps a hash of each file, and one file holds one hook, so the hash proves the hook. */
async function installedKiroHooks(
  root: string,
  unreadable: ReadonlySet<string>,
): Promise<InstalledCheck> {
  const outputs = (await readLock(join(root, '.agentsmesh')))?.outputs ?? {};
  const files = Object.entries(outputs).filter(([path]) => !unreadable.has(path));
  return (event, entry) =>
    files.some(([path, hash]) => {
      const index = /-(\d+)\.json$/.exec(path)?.[1];
      const output = index === undefined ? null : kiroHookOutput(event, entry, Number(index));
      return (
        output !== null &&
        path === `${KIRO_HOOKS_DIR}/${output.name}` &&
        hash === hashOutputContent(path, output.content)
      );
    });
}

export async function importKiroHooks(projectRoot: string, results: ImportResult[]): Promise<void> {
  const fromPath = join(projectRoot, KIRO_HOOKS_DIR);
  const paths = (await readDirRecursiveNoSymlinks(fromPath)).filter((p) => p.endsWith('.json'));
  // Without any file, the generated ones may just not be in this checkout.
  if (paths.length === 0) return;
  const hooks: Hooks = {};
  const leftOut = new Map<string, string[]>();
  const unreadable = new Set<string>();
  for (const absPath of paths) {
    const file = relative(projectRoot, absPath).replaceAll('\\', '/');
    const native = parseKiroHookFile((await readFileSafe(absPath)) ?? '', (index) => {
      logger.warn(
        `Skipping ${file} hooks[${index}]: canonical hooks cannot preserve Kiro confirmation.`,
      );
    });
    if (!native) unreadable.add(file);
    for (const { event, entry } of native?.entries ?? []) (hooks[event] ??= []).push(entry);
    for (const { event, text } of native?.leftOut ?? []) {
      leftOut.set(event, [...(leftOut.get(event) ?? []), text]);
    }
  }
  const wasInstalled = await installedKiroHooks(projectRoot, unreadable);
  await writeImportedHooks(
    projectRoot,
    { target: KIRO_TARGET, fromPath, hooks, leftOut, wasInstalled },
    results,
  );
}
