import type { CanonicalFiles, GenerateResult } from '../types.js';
import type { ValidatedConfig } from '../../config/core/schema.js';
import {
  getBuiltinTargetDefinition,
  resolveTargetFeatureGenerator,
} from '../../targets/catalog/builtin-targets.js';
import { getDescriptor } from '../../targets/catalog/registry.js';
import { emitGeneratedOutput, featureContext, resolveGeneratedOutputPath } from './feature-loop.js';
import type { OwnedEntriesByPath } from './keyed-entry-ownership.js';
import { outputMergeOptions } from './merge-policy.js';
import type {
  HookOutputPostProcessor,
  TargetLayoutScope,
} from '../../targets/catalog/target-descriptor.js';
import { withTargetRecallHooks } from '../../targets/catalog/recall-hook-targets.js';

export async function generatePermissionsFeature(
  results: GenerateResult[],
  targets: string[],
  canonical: CanonicalFiles,
  projectRoot: string,
  scope: TargetLayoutScope,
  previousOwned?: OwnedEntriesByPath,
): Promise<void> {
  for (const target of targets) {
    const gen =
      resolveTargetFeatureGenerator(target, 'permissions', undefined, scope) ??
      getDescriptor(target)?.generators.generatePermissions;
    if (!gen) continue;
    const ctx = featureContext(target, 'permissions', scope);
    const options = outputMergeOptions(target, previousOwned);
    for (const out of gen(canonical, ctx)) {
      await emitGeneratedOutput(results, target, out, projectRoot, scope, options);
    }
  }
}

export async function generateHooksFeature(
  results: GenerateResult[],
  targets: string[],
  canonical: CanonicalFiles,
  projectRoot: string,
  scope: TargetLayoutScope,
  config: ValidatedConfig,
  previousOwned?: OwnedEntriesByPath,
): Promise<void> {
  for (const target of targets) {
    const gen =
      resolveTargetFeatureGenerator(target, 'hooks', config, scope) ??
      getDescriptor(target)?.generators.generateHooks;
    if (!gen) continue;
    const ctx = featureContext(target, 'hooks', scope);
    // The engine is the single place recall hooks are projected, for builtins and plugins.
    const projected = withTargetRecallHooks(canonical, target);
    let outputs: Awaited<ReturnType<HookOutputPostProcessor>> = gen(projected, ctx);
    const descriptor = getBuiltinTargetDefinition(target) ?? getDescriptor(target);
    const post = descriptor?.postProcessHookOutputs;
    if (post) {
      outputs = await post(projectRoot, projected, outputs, scope);
    }
    const options = outputMergeOptions(target, previousOwned);
    for (const out of outputs) {
      if (out.skipReason) {
        const path = resolveGeneratedOutputPath(target, out.path, scope);
        if (path === null) continue;
        results.push({
          target,
          path,
          content: out.content,
          status: 'skipped',
          skipReason: out.skipReason,
        });
        continue;
      }
      await emitGeneratedOutput(results, target, out, projectRoot, scope, options);
    }
  }
}

export async function generateScopedSettingsFeature(
  results: GenerateResult[],
  targets: string[],
  canonical: CanonicalFiles,
  projectRoot: string,
  scope: TargetLayoutScope,
  enabledFeatures: ReadonlySet<string>,
  previousOwned?: OwnedEntriesByPath,
): Promise<void> {
  for (const target of targets) {
    const descriptor = getBuiltinTargetDefinition(target) ?? getDescriptor(target);
    const emit = descriptor?.emitScopedSettings;
    if (!emit) continue;
    const outputs = emit(withTargetRecallHooks(canonical, target), scope, enabledFeatures);
    if (outputs.length === 0) continue;
    const options = outputMergeOptions(target, previousOwned);
    for (const out of outputs) {
      await emitGeneratedOutput(results, target, out, projectRoot, scope, options);
    }
  }
}
