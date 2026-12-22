/**
 * Hook files written by versions up to 0.44. They held one flat entry per hook,
 * which TRAE does not run, and the global file was `~/.trae-cn/hooks.json`, which
 * only the CN edition reads.
 */
import { join } from 'node:path';
import { readLock } from '../../config/core/lock.js';
import { isPristineLockedOutput } from '../../core/generate/pristine-output.js';
import type { GenerateResult } from '../../core/types.js';
import { readFileSafe } from '../../utils/filesystem/fs.js';
import { isRecord } from '../../utils/types/guards.js';
import { TRAE_HOOK_OWNERSHIP, TRAE_LEGACY_GLOBAL_HOOKS_FILE, TRAE_TARGET } from './constants.js';
import { parseHookFile } from './hooks-format.js';

const ENTRY_KEYS = new Set(['matcher', 'type', 'command', 'timeout']);
const MOVED =
  'The global hooks an older agentsmesh version wrote here were removed; agentsmesh now writes ~/.trae/hooks.json, which the CN edition of TRAE does not read';
const EDITED =
  'An older agentsmesh version wrote hooks to ~/.trae-cn/hooks.json and the file was edited since, so it is left as it is; remove the old hooks there yourself';

/** One hook as older versions wrote it. */
export function isOldEntry(value: unknown): value is Record<string, unknown> {
  return (
    isRecord(value) &&
    value.type === 'command' &&
    typeof value.command === 'string' &&
    Object.keys(value).every((key) => ENTRY_KEYS.has(key))
  );
}

async function lockedOutputs(root: string): Promise<Readonly<Record<string, string>>> {
  return (await readLock(join(root, '.agentsmesh')))?.outputs ?? {};
}

/**
 * True when an older version wrote every hook of the file. A lock match alone is
 * not enough: this version also records files that hold flat entries of the user,
 * but then the lock knows the ownership file too.
 */
export async function isOldOutput(
  root: string,
  path: string,
  content: string | null,
  hooks: Record<string, unknown>,
): Promise<boolean> {
  const lists = Object.values(hooks);
  if (content === null || lists.length === 0) return false;
  if (!lists.every((list) => Array.isArray(list) && list.every(isOldEntry))) return false;
  return (
    (await isPristineLockedOutput(root, path, content)) &&
    !Object.hasOwn(await lockedOutputs(root), TRAE_HOOK_OWNERSHIP)
  );
}

/**
 * `results` of the global hooks, plus what happens to the file older versions
 * wrote: its hooks go when nobody edited it, else a notice tells about them.
 */
export async function withOldGlobalHooks(
  root: string,
  results: GenerateResult[],
): Promise<GenerateResult[]> {
  const path = TRAE_LEGACY_GLOBAL_HOOKS_FILE;
  const before = await readFileSafe(join(root, path));
  const file = parseHookFile(before);
  if (before === null || !isRecord(file?.hooks) || Object.keys(file.hooks).length === 0) {
    return results;
  }
  if (await isOldOutput(root, path, before, file.hooks)) {
    // The old hooks stay until the new file holds them, and the lock keeps knowing the file.
    if (results.some(({ status }) => status === 'skipped')) {
      const kept = { content: before, currentContent: before, status: 'unchanged' } as const;
      return [...results, { target: TRAE_TARGET, path, ...kept }];
    }
    const content = JSON.stringify({ ...file, hooks: {} }, null, 2);
    const emptied: GenerateResult = {
      target: TRAE_TARGET,
      path,
      content,
      currentContent: before,
      status: 'updated',
      notices: [MOVED],
      isCleanup: true,
    };
    return [...results, emptied];
  }
  const [first, ...rest] = results;
  if (!first || !Object.hasOwn(await lockedOutputs(root), path)) return results;
  return [{ ...first, notices: [...(first.notices ?? []), EDITED] }, ...rest];
}
