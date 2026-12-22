import { describe, expect, it, vi } from 'vitest';
import { parseKiroHookFile } from '../../../../src/targets/kiro/hook-format.js';

describe('Kiro native confirmation', () => {
  it('omits only gated entries, including dynamic or malformed gates, with a diagnostic', () => {
    const warn = vi.fn();
    const hook = { trigger: 'Stop', action: { type: 'command', command: 'fixture-only' } };
    const gates = [
      { question: 'Continue?', options: [] },
      { confirmCommand: 'fixture-options' },
      null,
    ];
    const native = {
      version: 'v1',
      hooks: [...gates.map((confirm) => ({ ...hook, confirm })), hook],
    };
    expect(parseKiroHookFile(JSON.stringify(native), warn)).toEqual({
      entries: [
        { event: 'Stop', entry: { matcher: '*', command: 'fixture-only', type: 'command' } },
      ],
      leftOut: gates.map(() => ({ event: 'Stop', text: 'fixture-only' })),
    });
    expect(warn.mock.calls).toEqual([[0], [1], [2]]);
  });
});
