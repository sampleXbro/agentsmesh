import { beforeAll, describe, expect, it } from 'vitest';
import { observeCell, observeSupportMatrices } from '../../scripts/observe-support-matrix.js';
import {
  CAPABILITY_FEATURES,
  CAPABILITY_SCOPES,
} from '../../src/core/capabilities/ledger-types.js';
import { loadCapabilityLedger } from '../../src/core/capabilities/ledger.js';
import { TARGET_IDS } from '../../src/targets/catalog/target-ids.js';
import { configSchema } from '../../src/config/core/schema.js';
import { getEffectiveTargetSupportLevel } from '../../src/targets/catalog/builtin-targets.js';
import type { CanonicalFiles } from '../../src/core/types.js';

const empty: CanonicalFiles = {
  rules: [],
  commands: [],
  agents: [],
  skills: [],
  ignore: [],
  hooks: null,
  mcp: null,
  permissions: null,
};
const ledger = loadCapabilityLedger();
let matrices: Awaited<ReturnType<typeof observeSupportMatrices>>;

describe('generator evidence for both scopes, including targets with no global layout', () => {
  beforeAll(async () => {
    matrices = await observeSupportMatrices();
  }, 60_000);

  for (const scope of CAPABILITY_SCOPES) {
    for (const target of TARGET_IDS) {
      const defaults = configSchema.parse({ version: 1, targets: [target] });
      it.each(CAPABILITY_FEATURES)(
        `${target}/%s/${scope} agrees with the effective level`,
        (feature) => {
          const cell = matrices[scope][feature]![target]!;
          const level = getEffectiveTargetSupportLevel(target, feature, defaults, scope);
          expect(cell.level).toBe(level);
          if (level === 'none') expect(cell.evidence).toBe('none');
          if (level === 'native' || level === 'embedded') expect(cell.evidence).toBe('output');
          if (level === 'partial')
            expect(cell.evidence).toBe(cell.paths.length > 0 ? 'output' : 'warning');
        },
      );
    }
  }

  it('distinguishes warning-only, limited output, and a rejected upstream claim', () => {
    expect(matrices.project.mcp!.aider).toMatchObject({ evidence: 'warning', paths: [] });
    expect(matrices.project.mcp!.windsurf).toMatchObject({ evidence: 'output', level: 'partial' });
    expect(matrices.global.ignore!['claude-code']).toMatchObject({
      evidence: 'output',
      verdict: 'rejected',
      paths: ['.claudeignore'],
    });
    expect(matrices.global.hooks!['deepagents-cli']!.paths).toEqual([
      '.deepagents/hooks.json',
      '.deepagents/.agentsmesh-hook-ownership.json',
    ]);
  });
});

describe('matrix proof fails closed', () => {
  const cell = ledger.cells.find(
    (c) => c.target === 'claude-code' && c.feature === 'hooks' && c.scope === 'project',
  )!;
  const unrelated = [{ path: cell.path, content: '{"permissions":{}}' }];

  it('does not count an unchanged shared settings file as evidence for hooks', () => {
    expect(() => observeCell(cell, { level: 'native' }, unrelated, unrelated, empty)).toThrow(
      'expected an output change',
    );
  });

  it('rejects broken structured output even at the expected path', () => {
    expect(() =>
      observeCell(cell, { level: 'native' }, [{ path: cell.path, content: '{' }], [], empty),
    ).toThrow('failed to parse');
  });

  it('rejects unexpected output instead of treating none as an unchecked cell', () => {
    expect(() => observeCell(cell, { level: 'none' }, unrelated, [], empty)).toThrow(
      'undeclared output',
    );
  });

  it('refuses to infer partial support from silence', () => {
    expect(() => observeCell(cell, { level: 'partial' }, [], [], empty)).toThrow(
      'neither output nor a lint warning',
    );
  });
});
