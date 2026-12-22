/** The list-shaped documents emitted by earlier AgentsMesh versions. */
import type { HookEntry, Hooks } from '../../core/types.js';
import { isRecord } from '../../utils/types/guards.js';

/** Canonical (Claude-style) event name -> Deep Agents dotted event name. */
const CANONICAL_TO_DEEPAGENTS = {
  SessionStart: 'session.start',
  SessionEnd: 'session.end',
  UserPromptSubmit: 'user.prompt',
  Stop: 'task.complete',
  PreCompact: 'context.compact',
} as const;

const DEEPAGENTS_TO_CANONICAL = new Map<string, string>(
  Object.entries(CANONICAL_TO_DEEPAGENTS).map(([canonical, deep]) => [deep, canonical]),
);

/** True for a hook bound only to events agentsmesh wrote; one without events runs on all of them. */
export function isManagedLegacyHook(hook: unknown): boolean {
  if (!isRecord(hook) || !Array.isArray(hook.events)) return false;
  return hook.events.length > 0 && hook.events.every((event) => DEEPAGENTS_TO_CANONICAL.has(event));
}

/** Deep Agents `hooks` array -> canonical hooks (PascalCase events). */
export function deepagentsHooksToCanonical(hooksArray: unknown): Hooks {
  const result: Hooks = {};
  if (!Array.isArray(hooksArray)) return result;
  for (const raw of hooksArray) {
    if (!raw || typeof raw !== 'object') continue;
    const hook = raw as Record<string, unknown>;
    const commandArr = Array.isArray(hook.command)
      ? hook.command.filter((c): c is string => typeof c === 'string')
      : [];
    if (commandArr.length === 0) continue;
    const command =
      commandArr.length === 3 && commandArr[0] === 'bash' && commandArr[1] === '-c'
        ? commandArr[2]!
        : commandArr.join(' ');
    const events = Array.isArray(hook.events)
      ? hook.events.filter((e): e is string => typeof e === 'string')
      : [];
    // Omitted/empty `events` means "receive all events" (docs) — map to every
    // event Deep Agents supports and agentsmesh understands.
    const canonicalEvents =
      events.length > 0
        ? events.map((e) => DEEPAGENTS_TO_CANONICAL.get(e)).filter((e): e is string => !!e)
        : [...DEEPAGENTS_TO_CANONICAL.values()];
    for (const canonicalEvent of canonicalEvents) {
      const entry: HookEntry = { matcher: '', type: 'command', command };
      result[canonicalEvent] = [...(result[canonicalEvent] ?? []), entry];
    }
  }
  return result;
}
