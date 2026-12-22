/** Only a complete first line written by agentsmesh makes a hook file a generated one. */
import { describe, expect, it } from 'vitest';
import type { HookEntry } from '../../../../src/core/hook-types.js';
import {
  generateHooks,
  readGeneratedClineHook,
} from '../../../../src/targets/cline/hook-generator.js';
import { buildDispatcher, DISPATCHER_MARKER } from '../../../../src/targets/cline/hook-runner.js';
import { makeCanonical } from '../canonical-factory.js';

const guard: HookEntry = { matcher: 'Bash', command: 'guard' };
const broken: HookEntry = { matcher: '(', command: 'never' };

describe('readGeneratedClineHook', () => {
  it('reads back what the generator wrote', () => {
    expect(readGeneratedClineHook(buildDispatcher('PreToolUse', [guard]))).toEqual({
      event: 'PreToolUse',
      entries: [guard],
    });
  });

  it.each([
    ['is cut off', `${DISPATCHER_MARKER}{"event":"PreTool`],
    ['has no hooks', `${DISPATCHER_MARKER}{"event":"PreToolUse","entries":[]}`],
    ['has a matcher Cline cannot run', buildDispatcher('PreToolUse', [broken])],
  ])('takes a file for a user file when the marker %s', (_name, content) => {
    expect(readGeneratedClineHook(content)).toBeNull();
  });
});

describe('generateHooks', () => {
  it('leaves out a hook whose matcher is not a valid expression', () => {
    const canonical = makeCanonical({ hooks: { PreToolUse: [broken, guard] } });
    expect(generateHooks(canonical)).toEqual([
      { path: '.cline/hooks/PreToolUse.cjs', content: buildDispatcher('PreToolUse', [guard]) },
    ]);
  });
});
