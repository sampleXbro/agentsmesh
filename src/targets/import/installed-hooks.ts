/** Proof that agentsmesh had put a canonical hook into a tool's file. */
import { join } from 'node:path';
import { diffOutputChecksums } from '../../config/core/lock-outputs.js';
import { readLock } from '../../config/core/lock.js';
import { AB_HOOKS } from '../../core/canonical-paths.js';
import { ownsHookGroups } from '../../core/generate/hook-group-ownership.js';
import type { HookEntry, Hooks } from '../../core/hook-types.js';
import { hashFile } from '../../utils/crypto/hash.js';
import { readFileSafe } from '../../utils/filesystem/fs.js';
import { isRecord } from '../../utils/types/guards.js';
import type { InstalledCheck } from './imported-hooks.js';

/** No proof, so an import removes nothing. */
export const NEVER_INSTALLED: InstalledCheck = () => false;

function parseRecord(raw: string | null): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw ?? 'null');
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** For a tool with an ownership record; `toGroups` is what its generator writes. */
export async function installedByRecord(
  root: string,
  recordPath: string,
  toGroups: (hooks: Hooks) => Record<string, readonly unknown[]>,
): Promise<InstalledCheck> {
  const record = parseRecord(await readFileSafe(join(root, recordPath)));
  if (record === null) return NEVER_INSTALLED;
  return (event, entry) => ownsHookGroups(record, event, toGroups({ [event]: [entry] })[event]);
}

/**
 * For a tool without a record: `pathOf` names the generated file below `prefix`
 * that a hook goes to, undefined for a hook the tool cannot hold. The lock lists
 * the file but not its hooks, so it proves something only for a file that changed
 * since, and while `hooks.yaml` is the one the last run of this target read.
 */
export async function installedByLock(
  root: string,
  target: string,
  prefix: string,
  pathOf: (event: string, entry: HookEntry) => string | undefined,
): Promise<InstalledCheck> {
  const lock = await readLock(join(root, '.agentsmesh'));
  const hash = await hashFile(join(root, AB_HOOKS));
  const isCurrent = hash !== null && lock?.checksums['hooks.yaml'] === `sha256:${hash}`;
  if (!isCurrent || lock.staleTargets?.includes(target)) return NEVER_INSTALLED;
  const outputs = Object.entries(lock.outputs ?? {}).filter(([path]) => path.startsWith(prefix));
  const diff = await diffOutputChecksums(root, Object.fromEntries(outputs));
  const changed = new Set([...diff.outputsModified, ...diff.outputsRemoved]);
  return (event, entry) => changed.has(pathOf(event, entry) ?? '');
}
