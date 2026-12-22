/** Hook files of versions up to 0.44, which kept the events under a `hooks` key. */
import { isDeepStrictEqual } from 'node:util';
import { isPristineLockedOutput } from '../../core/generate/pristine-output.js';
import { isRecord } from '../../utils/types/guards.js';
import { FACTORY_DROID_HOOKS_FILE } from './constants.js';
import { FACTORY_HOOK_EVENTS } from './hooks-format.js';

/** This version never writes the key, so a file the lock still matches holds only ours there. */
export async function isOwnOldWrapper(
  root: string,
  before: string | null,
  base: Record<string, unknown> | null,
): Promise<boolean> {
  return (
    before !== null &&
    isRecord(base?.hooks) &&
    (await isPristineLockedOutput(root, FACTORY_DROID_HOOKS_FILE, before))
  );
}

export function canMigrateOldWrapper(
  root: Record<string, unknown>,
  generated: Record<string, unknown[]>,
): boolean {
  if (!isRecord(root.hooks)) return root.hooks === undefined;
  for (const [event, values] of Object.entries(root.hooks)) {
    if (event === 'hooksDisabled' && values === true) continue;
    if (!Array.isArray(values)) return false;
    for (const value of values) {
      if (!FACTORY_HOOK_EVENTS.has(event) || !isRecord(value)) return false;
      const cleanValue = { ...value };
      if (cleanValue.matcher === '') delete cleanValue.matcher;
      const expected = (generated[event] ?? []).some((item) => isDeepStrictEqual(item, cleanValue));
      if (!expected) return false;
    }
  }
  return true;
}
