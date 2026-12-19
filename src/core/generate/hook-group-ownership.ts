import { createHash } from 'node:crypto';
import { isRecord } from '../../utils/types/guards.js';

/** Stable across formatting / key-order changes, but modified user data differs. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  if (!isRecord(value)) return JSON.stringify(value);
  return (
    '{' +
    Object.keys(value)
      .sort()
      .map((key) => JSON.stringify(key) + ':' + stableStringify(value[key]))
      .join(',') +
    '}'
  );
}

function hash(value: unknown): string {
  return createHash('sha256').update(stableStringify(value)).digest('hex');
}

export function mergeOwnedHookGroups(
  base: Record<string, unknown>,
  generated: Record<string, unknown>,
  ownership: Record<string, unknown>,
  supported: ReadonlySet<string>,
): { groups: Record<string, unknown>; ownership: Record<string, string[]> } {
  const groups = { ...base };
  const tracked: Record<string, string[]> = {};
  for (const event of new Set([...Object.keys(generated), ...Object.keys(ownership)])) {
    if (!supported.has(event)) continue;
    const current = base[event];
    if (current !== undefined && !Array.isArray(current)) continue;
    const former = ownership[event];
    const owned = Array.isArray(former) ? [...former] : [];
    const kept = (current ?? []).filter((group: unknown) => {
      const index = owned.indexOf(hash(group));
      if (index < 0) return true;
      owned.splice(index, 1);
      return false;
    });
    const fingerprints = new Set(kept.map(hash));
    const incoming = generated[event];
    for (const group of Array.isArray(incoming) ? incoming : []) {
      const fingerprint = hash(group);
      if (fingerprints.has(fingerprint)) continue;
      fingerprints.add(fingerprint);
      kept.push(group);
      (tracked[event] ??= []).push(fingerprint);
    }
    if (kept.length || (Array.isArray(current) && current.length === 0)) groups[event] = kept;
    else delete groups[event];
  }
  return { groups, ownership: tracked };
}
