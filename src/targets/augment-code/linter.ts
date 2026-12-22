import { createRuleLinter } from '../../core/lint/rule-linter.js';
import { createWarning } from '../../core/lint/shared/helpers.js';
import type { TargetRuleLinter } from '../../core/lint/rule-linter.js';
import { AUGMENT_CODE_TARGET } from './constants.js';

const base = createRuleLinter(AUGMENT_CODE_TARGET);

// Auggie recognizes activation modes in workspace rules, but treats all
// rules in ~/.augment/rules as always_apply regardless of frontmatter.
export const lintRules: TargetRuleLinter = (canonical, root, files, options) => {
  const diagnostics = base(canonical, root, files, options);
  if (options?.scope !== 'global') return diagnostics;
  for (const rule of canonical.rules) {
    if (rule.root || (rule.targets.length && !rule.targets.includes(AUGMENT_CODE_TARGET))) continue;
    if (rule.globs.length || (rule.trigger && rule.trigger !== 'always_on')) {
      diagnostics.push(
        createWarning(
          rule.source,
          AUGMENT_CODE_TARGET,
          'Auggie treats all user rules as always-on. This rule’s trigger or glob restrictions apply only to workspace rules.',
        ),
      );
    }
  }
  return diagnostics;
};
