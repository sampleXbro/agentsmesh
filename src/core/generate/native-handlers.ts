/** Compares generated hooks with the ones a user already has in a tool's own hook file. */
import { isRecord } from '../../utils/types/guards.js';
import { toWholeSeconds } from '../hook-command.js';

type Json = Record<string, unknown>;

/** `limited`: the tool skips the handler for some matching calls, or perhaps for all of them. */
export type HandlerUse = 'always' | 'limited' | 'never';

/** How one tool reads the matcher groups of its hook file. */
export interface HookFileRules {
  readonly events: ReadonlySet<string>;
  /** Events for which the tool ignores a matcher. */
  readonly withoutMatcher: ReadonlySet<string>;
  readonly use: (group: Json, handler: Json, event: string) => HandlerUse;
}

/** One handler of a matcher group, when the tool can run it. */
export interface NativeHandler {
  readonly group: Json;
  readonly handler: Json;
  /** As the file has it; `*` when missing. */
  readonly matcher: string;
  readonly use: 'always' | 'limited';
  readonly key: string;
}

/** A tool runs a hook on every call when the matcher is missing, empty or `*`. */
function matcherOf({ matcher }: Json): unknown {
  return matcher === undefined || matcher === null || matcher === '' ? '*' : matcher;
}

function trimmed(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

/** What makes two handlers run the same thing, however the tool or user wrote them. */
export function handlerKey(matcher: unknown, handler: Json): string {
  const { type = 'command', command, prompt, timeout } = handler;
  const action = trimmed(command ?? prompt);
  return JSON.stringify([matcher, type, action, toWholeSeconds(timeout) ?? null]);
}

/** The handlers in `groups` that the tool can run for the event. */
export function nativeHandlers(
  rules: HookFileRules,
  event: string,
  groups: unknown,
): NativeHandler[] {
  if (!Array.isArray(groups)) return [];
  return groups.filter(isRecord).flatMap((group) => {
    const matcher = matcherOf(group);
    if (typeof matcher !== 'string' || !Array.isArray(group.hooks)) return [];
    const effective = rules.withoutMatcher.has(event) ? '*' : matcher;
    return group.hooks.filter(isRecord).flatMap((handler) => {
      const use = rules.use(group, handler, event);
      if (use === 'never') return [];
      const raw = typeof group.matcher === 'string' ? group.matcher : '*';
      return [{ group, handler, matcher: raw, use, key: handlerKey(effective, handler) }];
    });
  });
}

/** Keys of a generated group, or of a generated flat entry itself. */
function generatedKeys(group: Json): string[] {
  const handlers = Array.isArray(group.hooks) ? group.hooks.filter(isRecord) : [group];
  return handlers.map((handler) => handlerKey(matcherOf(group), handler));
}

/** Generated groups without the handlers that `foreign` ones already run. */
export function withoutForeignHandlers(
  generated: readonly unknown[],
  foreign: readonly NativeHandler[],
): Json[] {
  const known = new Set(foreign.map(({ key }) => key));
  return generated.filter(isRecord).flatMap((group) => {
    const isNew = generatedKeys(group).map((key) => !known.has(key));
    if (isNew.every(Boolean)) return [group];
    if (!isNew.some(Boolean) || !Array.isArray(group.hooks)) return [];
    return [{ ...group, hooks: group.hooks.filter((_handler, index) => isNew[index]) }];
  });
}
