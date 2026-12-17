import { describe, expect, it } from 'vitest';
import { deepagentsHooksToCanonical } from '../../../../src/targets/deepagents-cli/hooks-format.js';

describe('deepagentsHooksToCanonical', () => {
  it('round-trips a bash -c wrapped command back to the original text', () => {
    const canonical = deepagentsHooksToCanonical([
      { command: ['bash', '-c', 'echo hi'], events: ['session.start'] },
    ]);
    expect(canonical.SessionStart).toEqual([{ matcher: '', type: 'command', command: 'echo hi' }]);
  });

  it('joins non bash -c command arrays with spaces', () => {
    const canonical = deepagentsHooksToCanonical([
      { command: ['python3', 'handler.py'], events: ['task.complete'] },
    ]);
    expect(canonical.Stop).toEqual([
      { matcher: '', type: 'command', command: 'python3 handler.py' },
    ]);
  });

  it('maps omitted/empty events to all supported canonical events', () => {
    const canonical = deepagentsHooksToCanonical([{ command: ['echo', 'all'], events: [] }]);
    expect(Object.keys(canonical).sort()).toEqual(
      ['PreCompact', 'SessionEnd', 'SessionStart', 'Stop', 'UserPromptSubmit'].sort(),
    );
  });

  it('drops entries with no command', () => {
    expect(deepagentsHooksToCanonical([{ command: [], events: ['session.start'] }])).toEqual({});
  });

  it('ignores unrecognized event names', () => {
    const canonical = deepagentsHooksToCanonical([
      { command: ['echo', 'hi'], events: ['tool.error'] },
    ]);
    expect(canonical).toEqual({});
  });

  it('returns {} for non-array input', () => {
    expect(deepagentsHooksToCanonical(undefined)).toEqual({});
    expect(deepagentsHooksToCanonical({})).toEqual({});
  });

  it('skips non-object entries in the hooks array (null, primitive)', () => {
    const canonical = deepagentsHooksToCanonical([
      null,
      'not-an-object',
      42,
      { command: ['echo', 'hi'], events: ['session.start'] },
    ]);
    expect(canonical.SessionStart).toEqual([{ matcher: '', type: 'command', command: 'echo hi' }]);
  });

  it('treats a missing `events` key (not an array at all) as "receive all"', () => {
    const canonical = deepagentsHooksToCanonical([{ command: ['echo', 'all'] }]);
    expect(Object.keys(canonical).sort()).toEqual(
      ['PreCompact', 'SessionEnd', 'SessionStart', 'Stop', 'UserPromptSubmit'].sort(),
    );
  });
});
