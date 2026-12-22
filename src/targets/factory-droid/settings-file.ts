/** `.factory/settings.json`: the user's file, which Factory reads as JSON with comments. */
import { mergeOwnedJsonKeys } from '../../core/generate/json-owned-keys.js';
import { draftJsonc } from '../../utils/text/jsonc-draft.js';
import { parseJsoncObject } from '../../utils/text/jsonc-object.js';
import type { GeneratedOutputMerger } from '../catalog/target-descriptor.js';
import { FACTORY_DROID_GLOBAL_SETTINGS_FILE, FACTORY_DROID_SETTINGS_FILE } from './constants.js';
import { parseHookFile } from './hooks-format.js';

const PATHS = [FACTORY_DROID_SETTINGS_FILE, FACTORY_DROID_GLOBAL_SETTINGS_FILE];
const OWNED_KEYS = ['commandAllowlist', 'commandDenylist'];

/** A missing or blank file reads as an empty object; null means nobody can parse it. */
export function parseSettings(raw: string | null): Record<string, unknown> | null {
  return raw === null ? {} : parseJsoncObject(raw);
}

export const mergeSettings: GeneratedOutputMerger = (
  existing,
  pending,
  newContent,
  resolvedPath,
) => {
  if (!PATHS.includes(resolvedPath)) return null;
  const base = pending?.content ?? existing;
  const settings = parseSettings(base);
  const incoming = parseHookFile(newContent);
  if (base === null || settings === null || incoming === null || parseHookFile(base) !== null) {
    return mergeOwnedJsonKeys(base, newContent, OWNED_KEYS);
  }
  const draft = draftJsonc(base);
  for (const key of OWNED_KEYS) {
    if (key in incoming) draft.set([key], incoming[key], settings[key]);
  }
  return draft.text();
};
