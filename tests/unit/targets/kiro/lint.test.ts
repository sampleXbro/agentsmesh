import { describe, expect, it } from 'vitest';
import type { CanonicalFiles, Hooks } from '../../../../src/core/types.js';
import { lintHooks } from '../../../../src/targets/kiro/lint.js';

const lint = (hooks: Hooks | null): unknown[] => lintHooks({ hooks } as CanonicalFiles);

describe('Kiro hook lint', () => {
  it('warns that `SubagentStop` used to be written as Kiro `Stop`', () => {
    expect(
      lint({
        SubagentStop: [
          { matcher: '*', command: 'echo a' },
          { matcher: '*', command: 'echo b' },
        ],
      }),
    ).toEqual([
      {
        level: 'warning',
        file: '.agentsmesh/hooks.yaml',
        target: 'kiro',
        message:
          'Kiro runs SubagentStop hooks only in CLI V3, when a subagent finishes. Older agentsmesh versions wrote them as Kiro Stop hooks. To run a hook when the main agent finishes, move it to Stop.',
      },
    ]);
  });

  it.each([
    ['no hooks', null],
    ['no SubagentStop hook', { Stop: [{ matcher: '*', command: 'echo a' }] }],
    ['a SubagentStop hook that is not written', { SubagentStop: [{ matcher: '*', command: '' }] }],
  ])('does not warn with %s', (_label, hooks) => {
    expect(lint(hooks)).toEqual([]);
  });
});
