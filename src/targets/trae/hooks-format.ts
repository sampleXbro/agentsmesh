/** TRAE hook events and the matcher groups generated for them. */
import type { HookEntry, Hooks } from '../../core/hook-types.js';
import type { CanonicalFiles } from '../../core/types.js';
import type { FeatureGeneratorOutput } from '../catalog/target.interface.js';
import type { HandlerUse, HookFileRules } from '../../core/generate/native-handlers.js';
import { hasHookCommand, toWholeSeconds } from '../../core/hook-command.js';
import { isRecord } from '../../utils/types/guards.js';
import { TRAE_HOOKS_FILE } from './constants.js';

export const TRAE_HOOK_EVENTS = new Set([
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'Stop',
  'Notification',
]);
const MATCHER_EVENTS = new Set(['PreToolUse', 'PostToolUse', 'Notification']);

const isOff = (value: Record<string, unknown>): boolean =>
  value.enabled === false || value.disabled === true;

/**
 * A handler without a type runs as a command. TRAE documents no off switch, so
 * a copy that has one may still run.
 */
function handlerUse(group: Record<string, unknown>, handler: Record<string, unknown>): HandlerUse {
  if ((handler.type ?? 'command') !== 'command' || !hasHookCommand(handler)) return 'never';
  const hasLimit = group.loop_limit !== undefined && group.loop_limit !== null;
  return hasLimit || isOff(group) || isOff(handler) ? 'limited' : 'always';
}

export const TRAE_HOOK_RULES: HookFileRules = {
  events: TRAE_HOOK_EVENTS,
  withoutMatcher: new Set([...TRAE_HOOK_EVENTS].filter((event) => !MATCHER_EVENTS.has(event))),
  use: handlerUse,
};

export function acceptsTraeHook(event: string, entry: HookEntry): boolean {
  return (
    TRAE_HOOK_EVENTS.has(event) &&
    !!entry &&
    entry.type !== 'prompt' &&
    hasHookCommand(entry) &&
    typeof entry.matcher === 'string' &&
    (MATCHER_EVENTS.has(event) || entry.matcher === '*' || entry.matcher === '')
  );
}

export function nativeTraeGroups(hooks: Hooks): Record<string, unknown[]> {
  const groups: Record<string, unknown[]> = {};
  for (const [event, values] of Object.entries(hooks)) {
    if (!Array.isArray(values)) continue;
    for (const entry of values) {
      if (!acceptsTraeHook(event, entry)) continue;
      const timeout = toWholeSeconds(entry.timeout);
      const hook = {
        type: 'command',
        command: entry.command,
        ...(timeout === undefined ? {} : { timeout }),
      };
      (groups[event] ??= []).push({
        ...(MATCHER_EVENTS.has(event) && entry.matcher ? { matcher: entry.matcher } : {}),
        hooks: [hook],
      });
    }
  }
  return groups;
}

export function generateTraeHooks(canonical: CanonicalFiles): FeatureGeneratorOutput[] {
  const hooks = nativeTraeGroups(canonical.hooks ?? {});
  return Object.keys(hooks).length
    ? [{ path: TRAE_HOOKS_FILE, content: JSON.stringify({ version: 1, hooks }, null, 2) }]
    : [];
}

export function parseHookFile(raw: string | null): Record<string, unknown> | null {
  if (raw === null) return {};
  try {
    const value: unknown = JSON.parse(raw);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

/** The canonical form of a native handler. */
export function importedHook(handler: Record<string, unknown>, matcher: string): HookEntry {
  const entry: HookEntry = { matcher, type: 'command', command: String(handler.command) };
  if (typeof handler.timeout === 'number') entry.timeout = handler.timeout;
  return entry;
}
