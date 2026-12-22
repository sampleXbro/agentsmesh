/** Factory hook events and the matcher groups generated for them. */
import type { HookEntry, Hooks } from '../../core/hook-types.js';
import type { CanonicalFiles } from '../../core/types.js';
import type { FeatureGeneratorOutput } from '../catalog/target.interface.js';
import type { HandlerUse, HookFileRules } from '../../core/generate/native-handlers.js';
import { hasHookCommand, toWholeSeconds } from '../../core/hook-command.js';
import { isRecord } from '../../utils/types/guards.js';
import { FACTORY_DROID_HOOKS_FILE } from './constants.js';

export const FACTORY_HOOK_EVENTS = new Set([
  'PreToolUse',
  'PostToolUse',
  'UserPromptSubmit',
  'Notification',
  'Stop',
  'SubagentStop',
  'PreCompact',
  'SessionStart',
  'SessionEnd',
]);
const NO_MATCHER = new Set(['UserPromptSubmit', 'Stop', 'SubagentStop']);
/** Factory rejects a longer timeout and runs the hook with its default one. */
const MAX_TIMEOUT = 2147483;

/** Factory needs the `type`, ignores a handler with `args`, and gates only tool events. */
function handlerUse(
  group: Record<string, unknown>,
  handler: Record<string, unknown>,
  event: string,
): HandlerUse {
  const hasArgs = handler.args !== undefined && handler.args !== null;
  if (handler.type !== 'command' || !hasHookCommand(handler) || hasArgs) return 'never';
  const isToolEvent = event === 'PreToolUse' || event === 'PostToolUse';
  return isToolEvent && (group.commandRegex ?? '') !== '' ? 'limited' : 'always';
}

export const FACTORY_HOOK_RULES: HookFileRules = {
  events: FACTORY_HOOK_EVENTS,
  withoutMatcher: NO_MATCHER,
  use: handlerUse,
};

export function acceptsFactoryHook(event: string, entry: HookEntry): boolean {
  return (
    FACTORY_HOOK_EVENTS.has(event) &&
    !!entry &&
    entry.type !== 'prompt' &&
    hasHookCommand(entry) &&
    typeof entry.matcher === 'string' &&
    (!NO_MATCHER.has(event) || entry.matcher === '*' || entry.matcher === '')
  );
}

export function factoryGroups(hooks: Hooks): Record<string, unknown[]> {
  const map: Record<string, unknown[]> = {};
  for (const [event, values] of Object.entries(hooks)) {
    if (!Array.isArray(values)) continue;
    for (const entry of values) {
      if (!acceptsFactoryHook(event, entry)) continue;
      const timeout = toWholeSeconds(entry.timeout);
      const hook = {
        type: 'command',
        command: entry.command,
        ...(timeout !== undefined && timeout <= MAX_TIMEOUT ? { timeout } : {}),
      };
      (map[event] ??= []).push({
        ...(entry.matcher ? { matcher: entry.matcher } : {}),
        hooks: [hook],
      });
    }
  }
  return map;
}

export function generateFactoryHooks(canonical: CanonicalFiles): FeatureGeneratorOutput[] {
  const groups = factoryGroups(canonical.hooks ?? {});
  return Object.keys(groups).length
    ? [{ path: FACTORY_DROID_HOOKS_FILE, content: JSON.stringify(groups, null, 2) }]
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
