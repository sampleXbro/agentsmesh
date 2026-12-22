/** Canonical hooks -> the generated group of Antigravity `hooks.json`, and what does not fit. */
import type { CanonicalFiles, HookEntry, LintDiagnostic } from '../../core/types.js';
import type { FeatureGeneratorOutput } from '../catalog/target.interface.js';
import type { TargetLayoutScope } from '../catalog/target-descriptor.js';
import { isRecord } from '../../utils/types/guards.js';
import { AB_HOOKS } from '../../core/canonical-paths.js';
import { isBestEffortHookEvent } from '../../core/hook-types.js';
import {
  nativeHandlers,
  type HookFileRules,
  type NativeHandler,
} from '../../core/generate/native-handlers.js';
import { hasHookCommand, toWholeSeconds } from '../../core/hook-command.js';
import { createWarning } from '../../core/lint/shared/helpers.js';
import {
  ANTIGRAVITY_GLOBAL_HOOKS_FILE,
  ANTIGRAVITY_HOOKS_FILE,
  ANTIGRAVITY_TARGET,
} from './constants.js';
import { lintRoundedTimeouts } from '../../core/lint/shared/hook-timeouts.js';

export const GENERATED_GROUP = 'agentsmesh-generated';
const TOOL_EVENTS = new Set(['PreToolUse', 'PostToolUse']);
const FLAT_EVENTS = new Set(['SessionStart', 'PreInvocation', 'PostInvocation', 'Stop']);
const TOOLS = new Map([
  ['Read', 'read_file'],
  ['Write', 'write_file'],
  ['Edit', 'edit_file'],
  ['Bash', 'run_command'],
]);

const CANONICAL_TOOLS = new Map([...TOOLS].map(([canonical, native]) => [native, canonical]));

export function isToolEvent(event: string): boolean {
  return TOOL_EVENTS.has(event);
}

export function isHookEvent(event: string): boolean {
  return isToolEvent(event) || FLAT_EVENTS.has(event);
}

/** A handler without a type runs as a command. */
export const ANTIGRAVITY_HOOK_RULES: HookFileRules = {
  events: new Set([...TOOL_EVENTS, ...FLAT_EVENTS]),
  withoutMatcher: FLAT_EVENTS,
  use: (_group, handler) =>
    (handler.type ?? 'command') === 'command' && hasHookCommand(handler) ? 'always' : 'never',
};

/** One event of a named group as matcher groups; the flat events list handlers only. */
export function matcherGroups(event: string, entries: unknown): unknown {
  return isToolEvent(event) || !Array.isArray(entries) ? entries : [{ hooks: entries }];
}

export function groupHandlers(event: string, entries: unknown): NativeHandler[] {
  return nativeHandlers(ANTIGRAVITY_HOOK_RULES, event, matcherGroups(event, entries));
}

/** Translate literal tool alternatives only; never partially rewrite an arbitrary regex. */
function translateMatcher(raw: string, names: ReadonlyMap<string, string>): string {
  const parts = raw.split('|');
  return parts.every((name) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name))
    ? parts.map((name) => names.get(name) ?? name).join('|')
    : raw;
}

export function toCanonicalMatcher(raw: string): string {
  return translateMatcher(raw, CANONICAL_TOOLS);
}

/**
 * The upstream flat events cannot match on tool. A scoped hook must not run
 * unconditionally just because its configuration has no matcher field.
 */
export function acceptsAntigravityHook(event: string, entry: HookEntry): boolean {
  if (!isHookEvent(event) || entry.type === 'prompt' || !hasHookCommand(entry)) return false;
  return isToolEvent(event) || !entry.matcher || entry.matcher === '*';
}

function handler(entry: HookEntry): { type: 'command'; command: string; timeout?: number } {
  const timeout = toWholeSeconds(entry.timeout);
  return {
    type: 'command',
    command: entry.command,
    ...(timeout !== undefined && { timeout }),
  };
}

export function generateHooks(canonical: CanonicalFiles): FeatureGeneratorOutput[] {
  const events: Record<string, unknown> = {};
  for (const [event, entries] of Object.entries(canonical.hooks ?? {})) {
    if (!Array.isArray(entries)) continue;
    const written = entries.filter((entry) => acceptsAntigravityHook(event, entry));
    if (!written.length) continue;
    events[event] = isToolEvent(event)
      ? written.map((entry) => ({
          matcher: translateMatcher(entry.matcher, TOOLS) || '*',
          hooks: [handler(entry)],
        }))
      : written.map(handler);
  }
  return Object.keys(events).length
    ? [
        {
          path: ANTIGRAVITY_HOOKS_FILE,
          content: JSON.stringify({ [GENERATED_GROUP]: events }, null, 2),
        },
      ]
    : [];
}

export function lintHooks(canonical: CanonicalFiles): LintDiagnostic[] {
  const diagnostics: LintDiagnostic[] = [];
  for (const [event, entries] of Object.entries(canonical.hooks ?? {})) {
    if (!Array.isArray(entries) || isBestEffortHookEvent(event, entries)) continue;
    if (entries.every((entry) => acceptsAntigravityHook(event, entry))) continue;
    diagnostics.push(
      createWarning(
        AB_HOOKS,
        ANTIGRAVITY_TARGET,
        `Antigravity cannot represent one or more ${event} hooks (unsupported event, prompt action, or matcher on an unfiltered event).`,
      ),
    );
  }
  return [
    ...diagnostics,
    ...lintRoundedTimeouts(canonical, ANTIGRAVITY_TARGET, 'Antigravity', acceptsAntigravityHook),
  ];
}

export function decodeHooks(raw: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(raw);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

export function hooksFileFor(scope: TargetLayoutScope): string {
  return scope === 'global' ? ANTIGRAVITY_GLOBAL_HOOKS_FILE : ANTIGRAVITY_HOOKS_FILE;
}
