/** Deep Agents Code Hooks v2: its events, and the matcher groups generated for them. */
import type { HandlerUse, HookFileRules } from '../../core/generate/native-handlers.js';
import { getHookCommand, hasHookCommand, toWholeSeconds } from '../../core/hook-command.js';
import type { HookEntry, Hooks } from '../../core/hook-types.js';
import { isRecord } from '../../utils/types/guards.js';

export const DEEPAGENTS_HOOK_EVENTS: ReadonlySet<string> = new Set([
  'SessionStart',
  'UserPromptSubmit',
  'SessionEnd',
  'PermissionRequest',
  'Notification',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PreCompact',
  'Stop',
  'SubagentStart',
  'SubagentStop',
]);
const NO_MATCHER = new Set(['UserPromptSubmit', 'Stop']);

type Json = Record<string, unknown>;

interface Group {
  readonly matcher?: string;
  readonly hooks: readonly {
    readonly type: 'command';
    readonly command: string;
    readonly timeout?: number;
  }[];
}

/** A missing or blank file reads as an empty object; null means it cannot be used. */
export function parseJsonObject(raw: string | null): Json | null {
  if (!raw?.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Deep Agents rejects an async handler, and a matcher on an event without one. */
function handlerUse(group: Json, handler: Json, event: string): HandlerUse {
  const isRejected =
    handler.type !== 'command' ||
    !hasHookCommand(handler) ||
    handler.async === true ||
    (NO_MATCHER.has(event) && !['', '*'].includes(String(group.matcher ?? '')));
  if (isRejected) return 'never';
  // With an argv, the command text is not what runs.
  return (handler.argv ?? null) === null ? 'always' : 'limited';
}

export const DEEPAGENTS_HOOK_RULES: HookFileRules = {
  events: DEEPAGENTS_HOOK_EVENTS,
  withoutMatcher: new Set(),
  use: handlerUse,
};

export function acceptsDeepagentsHook(event: string, entry: HookEntry): boolean {
  return (
    DEEPAGENTS_HOOK_EVENTS.has(event) &&
    !!entry &&
    entry.type !== 'prompt' &&
    getHookCommand(entry).length > 0 &&
    typeof entry.matcher === 'string' &&
    (!NO_MATCHER.has(event) || entry.matcher === '' || entry.matcher === '*')
  );
}

export function toDeepagentsNativeGroups(hooks: Hooks): Record<string, Group[]> {
  const groups: Record<string, Group[]> = {};
  for (const [event, entries] of Object.entries(hooks)) {
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (!acceptsDeepagentsHook(event, entry)) continue;
      const timeout = toWholeSeconds(entry.timeout);
      (groups[event] ??= []).push({
        ...(entry.matcher && entry.matcher !== '*' ? { matcher: entry.matcher } : {}),
        hooks: [
          {
            type: 'command',
            command: entry.command,
            ...(timeout === undefined ? {} : { timeout }),
          },
        ],
      });
    }
  }
  return groups;
}
