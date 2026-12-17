/** Register generated user-level Kilo rule files in the native config. */
import type { CanonicalFiles } from '../../core/types.js';
import type { TargetLayoutScope } from '../catalog/target-descriptor.js';
import { KILO_CODE_TARGET, KILO_CONFIG_FILE } from './constants.js';

/** Same non-root, target-filtered predicate generateRules() uses internally. */
function hasNonRootRulesForKilo(canonical: CanonicalFiles): boolean {
  return canonical.rules.some(
    (rule) => !rule.root && (rule.targets.length === 0 || rule.targets.includes(KILO_CODE_TARGET)),
  );
}

export function emitKiloGlobalSettings(
  canonical: CanonicalFiles,
  scope: TargetLayoutScope,
  enabledFeatures: ReadonlySet<string>,
): readonly { readonly path: string; readonly content: string }[] {
  if (scope !== 'global') return [];

  const content: Record<string, unknown> = {};

  if (enabledFeatures.has('rules') && hasNonRootRulesForKilo(canonical)) {
    // Relative to kilo.jsonc's own directory (~/.config/kilo/), matching the
    // documented `.kilo/rules/*.md` project-scope glob convention.
    content.instructions = ['rules/*.md'];
  }

  return Object.keys(content).length === 0
    ? []
    : [{ path: KILO_CONFIG_FILE, content: JSON.stringify(content, null, 2) }];
}
