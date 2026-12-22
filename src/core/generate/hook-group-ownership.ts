import { createHash } from 'node:crypto';
import { isRecord } from '../../utils/types/guards.js';
import {
  nativeHandlers,
  withoutForeignHandlers,
  type HookFileRules,
  type NativeHandler,
} from './native-handlers.js';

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

/** Stands in the ownership list of an event that had an empty list of the user. */
const EMPTY_LIST = '[]';

/** True when the record says agentsmesh wrote every one of `groups` for the event. */
export function ownsHookGroups(
  ownership: Record<string, unknown> | null,
  event: string,
  groups: readonly unknown[] | undefined,
): boolean {
  const owned = ownership && Object.hasOwn(ownership, event) ? ownership[event] : undefined;
  if (!Array.isArray(owned) || !groups || groups.length === 0) return false;
  return groups.every((group) => owned.includes(hash(group)));
}

export interface MergedHookGroups {
  readonly groups: Record<string, unknown>;
  readonly ownership: Record<string, string[]>;
  /** Events with a generated handler left out because of a copy that runs only sometimes. */
  readonly limited: string[];
}

/** The generated groups to write beside the user's, and whether a limited copy held one back. */
function groupsToWrite(
  generated: unknown,
  users: readonly NativeHandler[],
): { groups: Record<string, unknown>[]; isLimited: boolean } {
  const running = users.filter(({ use }) => use === 'always');
  const missing = withoutForeignHandlers(Array.isArray(generated) ? generated : [], running);
  const groups = withoutForeignHandlers(missing, users);
  return { groups, isLimited: stableStringify(groups) !== stableStringify(missing) };
}

/**
 * Replace the groups the last run wrote with the generated ones. A user group is
 * never changed, and a generated handler it already holds is not written again.
 */
export function mergeOwnedHookGroups(
  base: Record<string, unknown>,
  generated: Record<string, unknown>,
  ownership: Record<string, unknown>,
  rules: HookFileRules,
): MergedHookGroups {
  const groups = { ...base };
  const tracked: Record<string, string[]> = {};
  const limited: string[] = [];
  for (const event of new Set([...Object.keys(generated), ...Object.keys(ownership)])) {
    if (!rules.events.has(event)) continue;
    const current = base[event];
    const former = ownership[event];
    const owned = Array.isArray(former) ? former.filter((item) => item !== EMPTY_LIST) : [];
    if (current !== undefined && !Array.isArray(current)) {
      if (Array.isArray(former) && owned.length > 0) tracked[event] = [...former];
      continue;
    }
    // The tool can give an empty list a meaning, so it has to come back.
    const wasEmpty =
      current !== undefined &&
      (current.length === 0 || (Array.isArray(former) && former.includes(EMPTY_LIST)));
    const kept = (current ?? []).filter((group: unknown) => {
      const index = owned.indexOf(hash(group));
      if (index < 0) return true;
      owned.splice(index, 1);
      return false;
    });
    const next = groupsToWrite(generated[event], nativeHandlers(rules, event, kept));
    if (next.isLimited) limited.push(event);
    const written = new Map(next.groups.map((group) => [hash(group), group]));
    if (written.size > 0) tracked[event] = [...(wasEmpty ? [EMPTY_LIST] : []), ...written.keys()];
    const all = [...kept, ...written.values()];
    if (all.length > 0 || wasEmpty) groups[event] = all;
    else delete groups[event];
  }
  return { groups, ownership: tracked, limited };
}
