import { describe, expect, it } from 'vitest';
import type { CanonicalFiles, CanonicalRule, LintDiagnostic } from '../../../../src/core/types.js';
import { lintRules } from '../../../../src/targets/augment-code/linter.js';

function rule(name: string, options: Partial<CanonicalRule> = {}): CanonicalRule {
  return {
    source: `.agentsmesh/rules/${name}.md`,
    root: false,
    targets: [],
    description: 'Project guidance',
    globs: [],
    body: '# Example',
    ...options,
  };
}

describe('Auggie rule scope diagnostics', () => {
  it('only warns about locally meaningful trigger or glob restrictions for global rules', () => {
    const canonical: CanonicalFiles = {
      rules: [
        rule('root', { root: true, globs: ['docs/**'] }),
        rule('other-target', { targets: ['cursor'], globs: ['docs/**'] }),
        rule('global', { trigger: 'always_on' }),
        rule('manual', { trigger: 'manual' }),
        rule('examples', { targets: ['augment-code'], globs: ['docs/**'] }),
      ],
      commands: [],
      agents: [],
      skills: [],
      ignore: [],
      mcp: null,
      hooks: null,
      permissions: null,
    };
    const customWarnings = (scope: 'project' | 'global'): LintDiagnostic[] =>
      lintRules(canonical, '.', ['docs/guide.md'], { scope }).filter(({ message }) =>
        message.includes('Auggie treats all user rules'),
      );
    expect(customWarnings('project')).toEqual([]);
    expect(customWarnings('global').map(({ file, target }) => [file, target])).toEqual([
      ['.agentsmesh/rules/manual.md', 'augment-code'],
      ['.agentsmesh/rules/examples.md', 'augment-code'],
    ]);
  });
});
