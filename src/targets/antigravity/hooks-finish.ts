/** The part of hook generation that has to see the `hooks.json` already on disk. */
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isPristineLockedOutput } from '../../core/generate/pristine-output.js';
import type { CanonicalFiles, GenerateResult } from '../../core/types.js';
import { readFileSafe } from '../../utils/filesystem/fs.js';
import { isRecord } from '../../utils/types/guards.js';
import type { FeatureGeneratorOutput } from '../catalog/target.interface.js';
import type {
  HookOutputPostProcessor,
  ScopeExtrasFn,
  TargetLayoutScope,
} from '../catalog/target-descriptor.js';
import { buildClaudeHooksObjectFromCanonical } from '../claude-code/hooks-format.js';
import { ANTIGRAVITY_HOOKS_FILE, ANTIGRAVITY_TARGET } from './constants.js';
import { decodeHooks, GENERATED_GROUP, generateHooks, hooksFileFor } from './hooks-format.js';
import { mergeAntigravityHooksContent } from './hooks-merge.js';

/**
 * What to remove from the file, as `null` values for the merger: the top-level
 * event lists earlier versions wrote in the Claude Code shape. Those versions
 * owned every list, so all of them go from an unedited file. Otherwise a list
 * that is not exactly their output is the user's and stays.
 */
async function oldEventLists(
  root: string,
  path: string,
  existing: string,
  base: Record<string, unknown>,
  canonical: CanonicalFiles,
): Promise<Record<string, null>> {
  const lists = Object.entries(base).filter(([, value]) => Array.isArray(value));
  if (lists.length === 0) return {};
  const isOldOutput =
    !Object.hasOwn(base, GENERATED_GROUP) && (await isPristineLockedOutput(root, path, existing));
  const written: Record<string, unknown> = buildClaudeHooksObjectFromCanonical(canonical);
  return Object.fromEntries(
    lists
      .filter(([event, list]) => isOldOutput || isDeepStrictEqual(written[event], list))
      .map(([event]) => [event, null]),
  );
}

type AntigravityHookOutput = Awaited<ReturnType<HookOutputPostProcessor>>[number];

export async function finishAntigravityHooks(
  root: string,
  canonical: CanonicalFiles,
  outputs: readonly FeatureGeneratorOutput[],
  scope: TargetLayoutScope = 'project',
): Promise<readonly AntigravityHookOutput[]> {
  const path = hooksFileFor(scope);
  const existing = await readFileSafe(join(root, path));
  if (existing === null || existing.trim() === '') return outputs;
  const base = decodeHooks(existing);
  if (base === null) {
    // Even with nothing to write, a group of an earlier run may have to go.
    if (outputs.length === 0 && !existing.includes(GENERATED_GROUP)) return outputs;
    const skipReason = `Antigravity ${path} is not a JSON object. Fix it, then generate again.`;
    return [{ path: ANTIGRAVITY_HOOKS_FILE, content: existing, skipReason }];
  }
  const old = await oldEventLists(root, path, existing, base, canonical);
  const isOutdated = Object.hasOwn(base, GENERATED_GROUP) || Object.keys(old).length > 0;
  if (outputs.length === 0 && !isOutdated) return outputs;
  const generated = decodeHooks(outputs[0]?.content ?? '{}');
  const content = JSON.stringify({ ...old, ...generated }, null, 2);
  const merged = decodeHooks(mergeAntigravityHooksContent(existing, content) ?? content);
  // Without the group, every hook runs from a group of the user.
  const isCleanup = !Object.hasOwn(merged ?? {}, GENERATED_GROUP);
  return [{ path: ANTIGRAVITY_HOOKS_FILE, content, ...(isCleanup && { isCleanup }) }];
}

/** The hooks pass does not run when the feature is off, so its group is removed here. */
async function revokeGroup(
  canonical: CanonicalFiles,
  root: string,
  scope: TargetLayoutScope,
): Promise<GenerateResult[]> {
  const outputs = await finishAntigravityHooks(root, canonical, [], scope);
  return outputs.map(({ content, skipReason, isCleanup }) => ({
    target: ANTIGRAVITY_TARGET,
    path: hooksFileFor(scope),
    content,
    ...(skipReason ? { status: 'skipped', skipReason } : { status: 'updated' }),
    ...(isCleanup && { isCleanup }),
  }));
}

/** The user can switch the generated group off, and it stays off; say so. */
async function reportSwitchedOffGroup(
  canonical: CanonicalFiles,
  root: string,
  scope: TargetLayoutScope,
): Promise<GenerateResult[]> {
  const path = hooksFileFor(scope);
  const group = decodeHooks((await readFileSafe(join(root, path))) ?? '')?.[GENERATED_GROUP];
  const [output] = generateHooks(canonical);
  if (!output || !isRecord(group) || group.enabled !== false) return [];
  const notice = `Antigravity ${path} has the ${GENERATED_GROUP} group switched off, so canonical hooks do not run`;
  return [
    {
      target: ANTIGRAVITY_TARGET,
      path,
      content: output.content,
      status: 'updated',
      notices: [notice],
    },
  ];
}

export const antigravityHookExtras: ScopeExtrasFn = (canonical, root, scope, features) =>
  features.has('hooks')
    ? reportSwitchedOffGroup(canonical, root, scope)
    : revokeGroup(canonical, root, scope);
