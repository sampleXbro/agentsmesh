/** Native TRAE IDE hooks and explicit ownership of generated matcher groups. */
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { stringify } from 'yaml';
import { AB_HOOKS } from '../../core/canonical-paths.js';
import type { HookEntry, Hooks } from '../../core/hook-types.js';
import type { CanonicalFiles, GenerateResult, ImportResult } from '../../core/types.js';
import { hasHookCommand } from '../../core/hook-command.js';
import { computeStatus } from '../../core/generate/feature-loop.js';
import {
  mergeOwnedHookGroups,
  skippedHookResults,
} from '../../core/generate/hook-group-ownership.js';
import { mkdirp, readFileSafe, writeFileAtomic } from '../../utils/filesystem/fs.js';
import { isRecord } from '../../utils/types/guards.js';
import type { GlobalEmitter, TargetLayoutScope } from '../catalog/target-descriptor.js';
import type { FeatureGeneratorOutput } from '../catalog/target.interface.js';
import { TRAE_HOOKS_FILE, TRAE_LEGACY_GLOBAL_HOOKS_FILE, TRAE_TARGET } from './constants.js';

export const TRAE_HOOK_OWNERSHIP = '.trae/.agentsmesh-hook-ownership.json';
const EVENTS = new Set([
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'Stop',
  'Notification',
]);
const MATCHER_EVENTS = new Set(['PreToolUse', 'PostToolUse', 'Notification']);

export function acceptsTraeHook(event: string, entry: HookEntry): boolean {
  return (
    EVENTS.has(event) &&
    !!entry &&
    entry.type !== 'prompt' &&
    hasHookCommand(entry) &&
    typeof entry.matcher === 'string' &&
    (MATCHER_EVENTS.has(event) || entry.matcher === '*' || entry.matcher === '')
  );
}

function nativeTraeGroups(hooks: Hooks): Record<string, unknown[]> {
  const groups: Record<string, unknown[]> = {};
  for (const [event, values] of Object.entries(hooks)) {
    if (!Array.isArray(values)) continue;
    for (const entry of values) {
      if (!acceptsTraeHook(event, entry)) continue;
      const hook: Record<string, unknown> = { type: 'command', command: entry.command };
      if (typeof entry.timeout === 'number' && entry.timeout > 0) hook.timeout = entry.timeout;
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

function parse(raw: string | null): Record<string, unknown> | null {
  if (raw === null) return {};
  try {
    const value: unknown = JSON.parse(raw);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function importedHook(value: unknown, matcher: string): HookEntry | null {
  if (!isRecord(value) || value.type !== 'command' || typeof value.command !== 'string')
    return null;
  if (value.enabled === false || value.disabled === true) return null;
  const entry: HookEntry = { matcher, type: 'command', command: value.command };
  if (typeof value.timeout === 'number') entry.timeout = value.timeout;
  return entry;
}

function readCanonical(raw: Record<string, unknown>): Hooks {
  const hooks: Hooks = {};
  for (const [event, rows] of Object.entries(raw)) {
    if (!EVENTS.has(event) || !Array.isArray(rows)) continue;
    for (const value of rows) {
      if (
        !isRecord(value) ||
        (value.loop_limit !== null && value.loop_limit !== undefined) ||
        value.enabled === false ||
        value.disabled === true ||
        (value.matcher !== null && value.matcher !== undefined && typeof value.matcher !== 'string')
      )
        continue;
      const matcher = typeof value.matcher === 'string' ? value.matcher : '*';
      for (const rawHook of Array.isArray(value.hooks) ? value.hooks : [value]) {
        const hook = importedHook(rawHook, matcher);
        if (hook && acceptsTraeHook(event, hook)) (hooks[event] ??= []).push(hook);
      }
    }
  }
  return hooks;
}

/** Remove old flat groups only when the exact native replacement is known. */
function normalizeBefore(
  old: Record<string, unknown>,
  generated: Record<string, unknown[]>,
): Record<string, unknown> | null {
  const result = { ...old };
  for (const [event, rows] of Object.entries(old)) {
    if (!EVENTS.has(event) || !Array.isArray(rows)) continue;
    const kept: unknown[] = [];
    for (const value of rows) {
      if (!isRecord(value) || value.type !== 'command' || Array.isArray(value.hooks)) {
        kept.push(value);
        continue;
      }
      if (
        Object.keys(value).some((key) => !['matcher', 'command', 'timeout', 'type'].includes(key))
      )
        return null;
      const matcher = typeof value.matcher === 'string' ? value.matcher : '';
      const equivalent = importedHook(value, matcher);
      const group = equivalent
        ? nativeTraeGroups({ [event]: [equivalent] })[event]?.[0]
        : undefined;
      if (!group || !generated[event]?.some((item) => isDeepStrictEqual(item, group))) return null;
    }
    if (kept.length || rows.length === 0) result[event] = kept;
    else delete result[event];
  }
  return result;
}

function output(
  path: string,
  before: string | null,
  root: Record<string, unknown>,
): GenerateResult {
  const content = JSON.stringify(root, null, 2);
  return {
    path,
    target: TRAE_TARGET,
    content,
    currentContent: before ?? undefined,
    status: computeStatus(before, content),
  };
}

export const emitTraeNativeHooks: GlobalEmitter = async (canonical, root, features) => {
  const [before, beforeOwnership] = await Promise.all([
    readFileSafe(join(root, TRAE_HOOKS_FILE)),
    readFileSafe(join(root, TRAE_HOOK_OWNERSHIP)),
  ]);
  const generated = features.has('hooks') ? nativeTraeGroups(canonical.hooks ?? {}) : {};
  const old = parse(before);
  const ownership = parse(beforeOwnership);
  if (!Object.keys(generated).length && !Object.keys(ownership ?? {}).length) return [];
  const existing = old?.hooks === undefined ? {} : isRecord(old.hooks) ? old.hooks : null;
  const normalized = existing && normalizeBefore(existing, generated);
  if (!old || !ownership || !normalized || (old.version !== undefined && old.version !== 1)) {
    return skippedHookResults({
      target: TRAE_TARGET,
      path: TRAE_HOOKS_FILE,
      before,
      ownershipPath: TRAE_HOOK_OWNERSHIP,
      beforeOwnership,
      reason:
        'TRAE hook document contains unsupported or unconfirmed legacy groups. Import or migrate it before generation.',
    });
  }
  const merged = mergeOwnedHookGroups(normalized, generated, ownership, EVENTS);
  const results = [output(TRAE_HOOKS_FILE, before, { ...old, version: 1, hooks: merged.groups })];
  if (beforeOwnership !== null || Object.keys(merged.ownership).length) {
    results.push(output(TRAE_HOOK_OWNERSHIP, beforeOwnership, merged.ownership));
  }
  return results;
};

export async function importTraeNativeHooks(
  root: string,
  results: ImportResult[],
  scope: TargetLayoutScope,
): Promise<void> {
  let fromPath = join(root, TRAE_HOOKS_FILE);
  let text = await readFileSafe(fromPath);
  if (text === null && scope === 'global') {
    fromPath = join(root, TRAE_LEGACY_GLOBAL_HOOKS_FILE);
    text = await readFileSafe(fromPath);
  }
  const doc = parse(text);
  if (
    !doc ||
    doc.enabled === false ||
    (doc.version !== undefined && doc.version !== 1) ||
    !isRecord(doc.hooks)
  )
    return;
  const hooks = readCanonical(doc.hooks);
  if (!Object.keys(hooks).length) return;
  const target = join(root, AB_HOOKS);
  await mkdirp(dirname(target));
  await writeFileAtomic(target, stringify(hooks));
  results.push({ fromTool: TRAE_TARGET, fromPath, toPath: AB_HOOKS, feature: 'hooks' });
}
