/** Reads the hook events of a tool's file into canonical hooks. */
import {
  nativeHandlers,
  type HookFileRules,
  type NativeHandler,
} from '../../core/generate/native-handlers.js';
import { getHookText } from '../../core/hook-command.js';
import type { HookEntry, Hooks } from '../../core/hook-types.js';
import { isRecord } from '../../utils/types/guards.js';

export interface NativeHooks {
  readonly hooks: Hooks;
  /**
   * What the hooks run that are in the file but not in `hooks`, such as switched
   * off ones; null for an event whose value nobody can read.
   */
  readonly leftOut: ReadonlyMap<string, readonly string[] | null>;
}

function handlersIn(groups: readonly unknown[]): Record<string, unknown>[] {
  return groups
    .filter(isRecord)
    .flatMap((group) => (Array.isArray(group.hooks) ? group.hooks.filter(isRecord) : [group]));
}

/** `toEntry` gives null for a hook that canonical cannot express. */
export function readNativeHooks(
  rules: HookFileRules,
  events: Readonly<Record<string, unknown>>,
  toEntry: (event: string, native: NativeHandler) => HookEntry | null,
): NativeHooks {
  const hooks: Hooks = {};
  const leftOut = new Map<string, string[] | null>();
  for (const [event, groups] of Object.entries(events)) {
    if (!rules.events.has(event)) continue;
    if (!Array.isArray(groups)) {
      leftOut.set(event, null);
      continue;
    }
    const taken = new Set<unknown>();
    for (const native of nativeHandlers(rules, event, groups)) {
      const entry = native.use === 'always' ? toEntry(event, native) : null;
      if (!entry) continue;
      (hooks[event] ??= []).push(entry);
      taken.add(native.handler);
    }
    const others = handlersIn(groups).filter((handler) => !taken.has(handler));
    leftOut.set(event, others.map(getHookText));
  }
  return { hooks, leftOut };
}

/** For a tool that spreads one event over several groups or files. */
export function mergeNativeHooks(parts: readonly NativeHooks[]): NativeHooks {
  const hooks: Hooks = {};
  const leftOut = new Map<string, readonly string[] | null>();
  for (const part of parts) {
    for (const [event, entries = []] of Object.entries(part.hooks)) {
      hooks[event] = [...(hooks[event] ?? []), ...entries];
    }
    for (const [event, texts] of part.leftOut) {
      const earlier = leftOut.get(event);
      leftOut.set(event, texts && earlier !== null ? [...(earlier ?? []), ...texts] : null);
    }
  }
  return { hooks, leftOut };
}
