/**
 * Copilot target linter — validates canonical files for GitHub Copilot.
 */

import type { CanonicalFiles, CanonicalRule, LintDiagnostic } from '../../core/types.js';
import { createWarning } from '../../core/lint/shared/helpers.js';
import { validateRules } from '../../core/lint/validate-rules.js';
import type { TargetLayoutScope } from '../catalog/target-descriptor.js';
import { COPILOT_TARGET } from './constants.js';
import { lintShadowedMcpServers } from './lint.js';

const MANUAL_ADVICE = 'Make it a skill, or limit it with `targets`.';

/** What Copilot cannot keep of this rule in `scope`, or null. Mirrors `generateRules`. */
function ruleProblem(rule: CanonicalRule, scope: TargetLayoutScope): string | null {
  const isManual = rule.trigger === 'manual';
  if (scope === 'global') {
    return isManual
      ? `Rule has trigger: 'manual', but Copilot loads every global instruction file by itself, so the rule is not generated. ${MANUAL_ADVICE}`
      : null;
  }
  if (rule.globs.length === 0) {
    return 'Copilot path-specific instructions require applyTo globs; non-root rules without globs are not generated.';
  }
  return isManual
    ? `Rule has trigger: 'manual', but Copilot loads it for every file that matches its globs. ${MANUAL_ADVICE}`
    : null;
}

/**
 * Lint rules for Copilot target.
 * @param canonical - Loaded canonical files
 * @param projectRoot - Project root (for relative paths)
 * @param projectFiles - Relative file paths for glob matching
 * @returns Diagnostics for this target
 */
export function lintRules(
  canonical: CanonicalFiles,
  projectRoot: string,
  projectFiles: string[],
  options?: { scope?: TargetLayoutScope },
): LintDiagnostic[] {
  const scope = options?.scope ?? 'project';
  const diags = validateRules(canonical, projectRoot, projectFiles, {
    checkGlobMatches: scope !== 'global',
  });
  const targetDiags = diags.map((d) => ({ ...d, target: COPILOT_TARGET }));
  const ruleDiags = canonical.rules.flatMap((rule) => {
    if (rule.root || (rule.targets.length > 0 && !rule.targets.includes(COPILOT_TARGET))) return [];
    const problem = ruleProblem(rule, scope);
    return problem === null ? [] : [createWarning(rule.source, COPILOT_TARGET, problem)];
  });
  return [
    ...targetDiags,
    ...ruleDiags,
    // Rides on `lintRules`: no other lint hook receives `projectRoot`.
    ...(scope === 'project' ? lintShadowedMcpServers(projectRoot) : []),
  ];
}
