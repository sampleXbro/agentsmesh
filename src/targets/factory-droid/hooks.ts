/** Factory standalone files are event maps; only settings.json has a hooks wrapper. */
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { stringify } from 'yaml';
import type { HookEntry, Hooks } from '../../core/hook-types.js';
import type { CanonicalFiles, GenerateResult, ImportResult } from '../../core/types.js';
import type { ScopeExtrasFn } from '../catalog/target-descriptor.js';
import type { FeatureGeneratorOutput } from '../catalog/target.interface.js';
import { AB_HOOKS } from '../../core/canonical-paths.js';
import { isRecord } from '../../utils/types/guards.js';
import { writeFileAtomic, readFileSafe, mkdirp } from '../../utils/filesystem/fs.js';
import { hasHookCommand } from '../../core/hook-command.js';
import { computeStatus } from '../../core/generate/feature-loop.js';
import {
  mergeOwnedHookGroups,
  skippedHookResults,
} from '../../core/generate/hook-group-ownership.js';
import {
  FACTORY_DROID_HOOKS_FILE,
  FACTORY_DROID_SETTINGS_FILE,
  FACTORY_DROID_TARGET,
} from './constants.js';

export const FACTORY_DROID_HOOK_OWNERSHIP = '.factory/.agentsmesh-hook-ownership.json';
const LEGACY_STANDALONE = '.factory/hooks/hooks.json';

const EVENTS = new Set([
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

export function acceptsFactoryHook(event: string, entry: HookEntry): boolean {
  return (
    EVENTS.has(event) &&
    !!entry &&
    entry.type !== 'prompt' &&
    hasHookCommand(entry) &&
    typeof entry.matcher === 'string' &&
    (!NO_MATCHER.has(event) || entry.matcher === '*' || entry.matcher === '')
  );
}

function factoryGroups(hooks: Hooks): Record<string, unknown[]> {
  const map: Record<string, unknown[]> = {};
  for (const [event, values] of Object.entries(hooks)) {
    if (!Array.isArray(values)) continue;
    for (const entry of values) {
      if (!acceptsFactoryHook(event, entry)) continue;
      const hook: Record<string, unknown> = { type: 'command', command: entry.command };
      if (Number.isInteger(entry.timeout) && entry.timeout! > 0 && entry.timeout! <= 2147483) {
        hook.timeout = entry.timeout;
      }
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

function parse(raw: string | null): Record<string, unknown> | null {
  if (raw === null) return {};
  try {
    const value: unknown = JSON.parse(raw);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function effectiveStandalone(root: Record<string, unknown>): Record<string, unknown> {
  const wrapped = root.hooks;
  if (!isRecord(wrapped)) return root;
  const { hooks: _old, ...native } = root;
  // Old AgentsMesh generated a settings-style wrapper in this standalone file.
  // Native fields of mixed documents have precedence.
  return { ...wrapped, ...native };
}

function output(
  path: string,
  before: string | null,
  root: Record<string, unknown>,
): GenerateResult {
  const content = JSON.stringify(root, null, 2);
  return {
    path,
    target: FACTORY_DROID_TARGET,
    content,
    currentContent: before ?? undefined,
    status: computeStatus(before, content),
  };
}

function canMigrateOldWrapper(
  root: Record<string, unknown>,
  generated: Record<string, unknown[]>,
): boolean {
  if (!isRecord(root.hooks)) return root.hooks === undefined;
  for (const [event, values] of Object.entries(root.hooks)) {
    if (event === 'hooksDisabled' && values === true) continue;
    if (!Array.isArray(values)) return false;
    for (const value of values) {
      if (!EVENTS.has(event) || !isRecord(value)) return false;
      const cleanValue = { ...value };
      if (cleanValue.matcher === '') delete cleanValue.matcher;
      const expected = (generated[event] ?? []).some((item) => isDeepStrictEqual(item, cleanValue));
      if (!expected) return false;
    }
  }
  return true;
}

export const emitFactoryNativeHooks: ScopeExtrasFn = async (canonical, root, _scope, features) => {
  const generated = features.has('hooks') ? factoryGroups(canonical.hooks ?? {}) : {};
  const paths = [
    FACTORY_DROID_HOOKS_FILE,
    FACTORY_DROID_HOOK_OWNERSHIP,
    FACTORY_DROID_SETTINGS_FILE,
    LEGACY_STANDALONE,
  ];
  const [before, beforeOwnership, rawSettings, legacy] = await Promise.all(
    paths.map((path) => readFileSafe(join(root, path))),
  );
  const ownership = parse(beforeOwnership ?? null);
  if (!Object.keys(generated).length && !Object.keys(ownership ?? {}).length) return [];
  const base = parse(before ?? null);
  if (!base || !ownership || (!before && legacy) || !canMigrateOldWrapper(base, generated)) {
    return skippedHookResults({
      target: FACTORY_DROID_TARGET,
      path: FACTORY_DROID_HOOKS_FILE,
      before: before ?? null,
      ownershipPath: FACTORY_DROID_HOOK_OWNERSHIP,
      beforeOwnership: beforeOwnership ?? null,
      reason:
        'Factory hook config or ownership is invalid, or the legacy standalone file needs manual migration.',
    });
  }
  // Only migrate previously wrapped handlers already present in canonical.
  // Never claim them as hand-authored native groups before they are emitted.
  const { hooks: oldWrapper, ...standalone } = base;
  if (isRecord(oldWrapper) && oldWrapper.hooksDisabled === true) standalone.hooksDisabled = true;
  const lower = parse(rawSettings ?? null)?.hooks;
  // Factory drops a settings.json event when a standalone event of the same
  // name exists. Don't silence a config the user already relies on.
  if (isRecord(lower)) {
    for (const event of Object.keys(generated)) {
      if (!Object.hasOwn(standalone, event) && Object.hasOwn(lower, event)) delete generated[event];
    }
  }
  if (!Object.keys(generated).length && !Object.keys(ownership).length) return [];

  const merged = mergeOwnedHookGroups(standalone, generated, ownership, EVENTS);
  const result = [output(FACTORY_DROID_HOOKS_FILE, before ?? null, merged.groups)];
  if (beforeOwnership !== null || Object.keys(merged.ownership).length) {
    result.push(output(FACTORY_DROID_HOOK_OWNERSHIP, beforeOwnership ?? null, merged.ownership));
  }
  return result;
};

export async function importFactoryNativeHooks(
  root: string,
  results: ImportResult[],
): Promise<void> {
  const source = join(root, FACTORY_DROID_HOOKS_FILE);
  const standalone = await readFileSafe(source);
  const backup = standalone === null ? await readFileSafe(join(root, LEGACY_STANDALONE)) : null;
  const settings = parse(await readFileSafe(join(root, FACTORY_DROID_SETTINGS_FILE)))?.hooks;
  const local = parse(await readFileSafe(join(root, '.factory/settings.local.json')))?.hooks;
  const file = parse(standalone ?? backup);
  const effective = { ...(isRecord(settings) ? settings : {}), ...effectiveStandalone(file ?? {}) };
  if (
    (isRecord(local)
      ? (local.hooksDisabled ?? effective.hooksDisabled)
      : effective.hooksDisabled) === true
  )
    return;
  const canonical: Hooks = {};
  for (const [event, values] of Object.entries(effective)) {
    if (!EVENTS.has(event) || !Array.isArray(values)) continue;
    for (const value of values) {
      if (!isRecord(value) || !Array.isArray(value.hooks)) continue;
      // Canonical cannot represent Factory's extra command regex gate.
      if (
        (value.commandRegex !== null && value.commandRegex !== undefined) ||
        (value.matcher !== null && value.matcher !== undefined && typeof value.matcher !== 'string')
      )
        continue;
      const matcher = typeof value.matcher === 'string' ? value.matcher : '*';
      for (const hook of value.hooks) {
        if (!isRecord(hook) || hook.type !== 'command' || typeof hook.command !== 'string')
          continue;
        if (
          (hook.onFailure !== null && hook.onFailure !== undefined) ||
          (hook.preserveRiskLevel !== null && hook.preserveRiskLevel !== undefined)
        )
          continue;
        const entry: HookEntry = { matcher, type: 'command', command: hook.command };
        if (typeof hook.timeout === 'number') entry.timeout = hook.timeout;
        if (acceptsFactoryHook(event, entry)) (canonical[event] ??= []).push(entry);
      }
    }
  }
  if (!Object.keys(canonical).length) return;
  const destination = join(root, AB_HOOKS);
  await mkdirp(dirname(destination));
  await writeFileAtomic(destination, stringify(canonical));
  results.push({
    fromTool: FACTORY_DROID_TARGET,
    fromPath:
      standalone !== null
        ? source
        : join(root, backup !== null ? LEGACY_STANDALONE : FACTORY_DROID_SETTINGS_FILE),
    toPath: AB_HOOKS,
    feature: 'hooks',
  });
}
