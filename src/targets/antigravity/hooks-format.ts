import type {
  CanonicalFiles,
  HookEntry,
  Hooks,
  ImportResult,
  LintDiagnostic,
} from '../../core/types.js';
import type { FeatureGeneratorOutput } from '../catalog/target.interface.js';
import type { TargetLayoutScope } from '../catalog/target-descriptor.js';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { mkdirp, readFileSafe, writeFileAtomic } from '../../utils/filesystem/fs.js';
import { isRecord } from '../../utils/types/guards.js';
import { AB_HOOKS } from '../../core/canonical-paths.js';
import { isBestEffortHookEvent } from '../../core/hook-types.js';
import { hasHookCommand } from '../../core/hook-command.js';
import { createWarning } from '../../core/lint/shared/helpers.js';
import {
  ANTIGRAVITY_GLOBAL_HOOKS_FILE,
  ANTIGRAVITY_HOOKS_FILE,
  ANTIGRAVITY_TARGET,
} from './constants.js';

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

export function isHookEvent(event: string): boolean {
  return TOOL_EVENTS.has(event) || FLAT_EVENTS.has(event);
}

/** Translate literal tool alternatives only; never partially rewrite an arbitrary regex. */
function translateMatcher(raw: string, names: ReadonlyMap<string, string>): string {
  const parts = raw.split('|');
  return parts.every((name) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name))
    ? parts.map((name) => names.get(name) ?? name).join('|')
    : raw;
}

function handler(entry: HookEntry): { type: 'command'; command: string; timeout?: number } {
  return {
    type: 'command',
    command: entry.command,
    ...(entry.timeout !== undefined && { timeout: entry.timeout }),
  };
}

export function generateHooks(canonical: CanonicalFiles): FeatureGeneratorOutput[] {
  const events: Record<string, unknown> = {};
  for (const [event, entries] of Object.entries(canonical.hooks ?? {})) {
    if (!isHookEvent(event) || !Array.isArray(entries)) continue;
    const commands = entries.filter((entry) => entry.type !== 'prompt' && hasHookCommand(entry));
    if (!commands.length) continue;
    if (TOOL_EVENTS.has(event)) {
      events[event] = commands.map((entry) => {
        const matcher = entry.matcher === '*' ? '' : translateMatcher(entry.matcher, TOOLS);
        return { ...(matcher && { matcher }), hooks: [handler(entry)] };
      });
    } else {
      // The upstream flat events cannot match on tool. A scoped hook must not
      // run unconditionally just because its configuration has no matcher field.
      const supported = commands.filter((entry) => !entry.matcher || entry.matcher === '*');
      if (supported.length) events[event] = supported.map(handler);
    }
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
    if (!Array.isArray(entries) || !entries.length || isBestEffortHookEvent(event, entries))
      continue;
    const unmapped =
      !isHookEvent(event) ||
      entries.some(
        (entry) =>
          entry.type === 'prompt' ||
          (FLAT_EVENTS.has(event) && entry.matcher && entry.matcher !== '*'),
      );
    if (unmapped)
      diagnostics.push(
        createWarning(
          AB_HOOKS,
          ANTIGRAVITY_TARGET,
          `Antigravity cannot represent one or more ${event} hooks (unsupported event, prompt action, or matcher on an unfiltered event).`,
        ),
      );
  }
  return diagnostics;
}

export function decodeHooks(raw: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(raw);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function fileFor(scope: TargetLayoutScope): string {
  return scope === 'global' ? ANTIGRAVITY_GLOBAL_HOOKS_FILE : ANTIGRAVITY_HOOKS_FILE;
}

export async function keepHookRevocation(
  root: string,
  _files: CanonicalFiles,
  outputs: readonly FeatureGeneratorOutput[],
  scope: TargetLayoutScope = 'project',
): Promise<readonly FeatureGeneratorOutput[]> {
  if (outputs.length) return outputs;
  const previous = decodeHooks((await readFileSafe(join(root, fileFor(scope)))) ?? '');
  return previous && Object.hasOwn(previous, GENERATED_GROUP)
    ? [{ path: ANTIGRAVITY_HOOKS_FILE, content: '{}' }]
    : outputs;
}

function appendHandler(hooks: Hooks, event: string, raw: unknown, matcher: string): void {
  if (
    !isRecord(raw) ||
    raw.type !== 'command' ||
    typeof raw.command !== 'string' ||
    !raw.command.trim()
  )
    return;
  const timeout = typeof raw.timeout === 'number' ? raw.timeout : undefined;
  (hooks[event] ??= []).push({
    type: 'command',
    command: raw.command,
    matcher,
    ...(timeout === undefined ? {} : { timeout }),
  });
}

function collectGroup(hooks: Hooks, group: Record<string, unknown>, legacy: boolean): void {
  if (group.enabled === false) return;
  for (const [event, entries] of Object.entries(group)) {
    if (!isHookEvent(event) || !Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (!isRecord(entry)) continue;
      if (TOOL_EVENTS.has(event) || legacy) {
        const raw = typeof entry.matcher === 'string' ? entry.matcher : '';
        const matcher = TOOL_EVENTS.has(event) ? translateMatcher(raw, CANONICAL_TOOLS) : raw;
        const actions = entry.hooks;
        if (Array.isArray(actions))
          for (const action of actions) {
            appendHandler(hooks, event, action, matcher || '*');
          }
      } else {
        appendHandler(hooks, event, entry, '*');
      }
    }
  }
}

export async function importAntigravityHooks(
  root: string,
  scope: TargetLayoutScope,
  results: ImportResult[],
): Promise<void> {
  const fromPath = join(root, fileFor(scope));
  const parsed = decodeHooks((await readFileSafe(fromPath)) ?? '');
  if (!parsed) return;
  const hooks: Hooks = {};
  const native = Object.values(parsed).filter(isRecord);
  if (native.length) {
    for (const group of native) collectGroup(hooks, group, false);
  } else {
    collectGroup(hooks, parsed, true);
  }
  if (!Object.keys(hooks).length) return;
  await mkdirp(join(root, '.agentsmesh'));
  await writeFileAtomic(join(root, AB_HOOKS), stringify(hooks));
  results.push({ fromTool: ANTIGRAVITY_TARGET, fromPath, toPath: AB_HOOKS, feature: 'hooks' });
}
