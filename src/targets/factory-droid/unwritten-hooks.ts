/** Canonical hooks that stay out of `hooks.json` because the user has the event already. */
import { nativeHandlers, withoutForeignHandlers } from '../../core/generate/native-handlers.js';
import { FACTORY_HOOK_RULES as RULES } from './hooks-format.js';

export interface EventHooks {
  readonly event: string;
  readonly generated: readonly unknown[];
  /** The user's value for the event in hooks.json. */
  readonly standalone: unknown;
  /** The event in settings.json; Factory ignores it once hooks.json has the event. */
  readonly settings: unknown;
}

export function isHiddenBySettings({ standalone, settings }: EventHooks): boolean {
  if (standalone !== undefined || settings === undefined) return false;
  return !Array.isArray(settings) || settings.length > 0;
}

/** How settings.json covers the canonical hooks of an event it hides. */
export function settingsCover({
  event,
  generated,
  settings,
}: EventHooks): 'all' | 'limited' | 'not' {
  const users = nativeHandlers(RULES, event, settings);
  const running = users.filter(({ use }) => use === 'always');
  if (withoutForeignHandlers(generated, running).length === 0) return 'all';
  return withoutForeignHandlers(generated, users).length === 0 ? 'limited' : 'not';
}

export function limitedNotice(file: string, event: string): string {
  return `Factory ${file} limits a canonical ${event} hook with commandRegex; it is not written a second time`;
}

export function hiddenReason(events: readonly string[]): string {
  const list = events.join(', ');
  return `Factory settings.json has its own hooks for ${list}, and hooks.json would replace them, so canonical hooks for ${list} are not written. Move them to .factory/hooks.json or .agentsmesh/hooks.yaml, then generate again.`;
}
