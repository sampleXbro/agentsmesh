import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseKiroHookFile } from '../../../../src/targets/kiro/hook-format.js';
import { importKiroHooks } from '../../../../src/targets/kiro/hooks-import.js';
import { logger } from '../../../../src/utils/output/logger.js';
import { useTempProject } from '../../../helpers/temp-project.js';

const project = useTempProject('am-kiro-confirm-');
afterEach(() => vi.restoreAllMocks());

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

  it('names the file and the hook an import leaves out', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const action = { type: 'command', command: 'deploy' };
    project.write(
      '.kiro/hooks/ship.json',
      JSON.stringify({ version: 'v1', hooks: [{ trigger: 'Stop', action, confirm: null }] }),
    );
    await importKiroHooks(project.root(), []);
    expect(warn.mock.calls).toContainEqual([
      'Skipping .kiro/hooks/ship.json hooks[0]: canonical hooks cannot preserve Kiro confirmation.',
    ]);
  });
});
