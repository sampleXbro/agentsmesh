import { describe, expect, it } from 'vitest';
import type { GenerateData } from '../../../../src/cli/command-result.js';
import { renderCheck } from '../../../../src/cli/renderers/check.js';
import { renderConvert } from '../../../../src/cli/renderers/convert.js';
import { renderDiff } from '../../../../src/cli/renderers/diff.js';
import { renderGenerate } from '../../../../src/cli/renderers/generate.js';
import { outputWarnings } from '../../../../src/cli/renderers/skipped-outputs.js';
import { useCapturedOutput } from './renderer-test-helpers.js';

const SKIPPED = [
  { path: '.factory/hooks.json', target: 'factory-droid', reason: 'the file is not valid JSON' },
];
const NOTICES = [{ path: '.trae/hooks.json', target: 'trae', message: 'one hook is hidden' }];
const LINE = 'Skipped .factory/hooks.json (factory-droid): the file is not valid JSON';
const NO_COUNTS = { created: 0, updated: 0, unchanged: 0 };

function generateData(overrides: Partial<GenerateData>): GenerateData {
  return { scope: 'project', mode: 'generate', files: [], summary: NO_COUNTS, ...overrides };
}

describe('outputWarnings', () => {
  it('writes one line per skip and notice, with forward slashes and the global prefix', () => {
    expect(outputWarnings('project', { skipped: SKIPPED, notices: NOTICES })).toEqual([
      LINE,
      '.trae/hooks.json (trae): one hook is hidden',
    ]);
    expect(
      outputWarnings('global', { skipped: [{ path: 'a\\b.json', target: 't', reason: 'r' }] }),
    ).toEqual(['Skipped ~/a/b.json (t): r']);
    expect(outputWarnings('project', {})).toEqual([]);
  });
});

describe('skipped outputs on screen', () => {
  const output = useCapturedOutput();
  const everything = (): string => output.stdout() + output.stderr();

  it.each(['generate', 'dry-run'] as const)('%s names the skip instead of "No files"', (mode) => {
    renderGenerate({
      exitCode: 0,
      lockWritten: false,
      data: generateData({ mode, skipped: SKIPPED }),
    });
    expect(everything()).toContain(LINE);
    expect(everything()).not.toContain('No files to generate');
  });

  it('check names the skip and never says the files are in sync', () => {
    renderGenerate({
      exitCode: 1,
      lockWritten: false,
      data: generateData({ mode: 'check', skipped: SKIPPED }),
    });
    expect(everything()).toContain(LINE);
    expect(output.stderr()).toContain('Some files were not written. Fix or remove them');
    expect(everything()).not.toContain('in sync');
  });

  it('check stays green with notices only', () => {
    renderGenerate({
      exitCode: 0,
      lockWritten: false,
      data: generateData({
        mode: 'check',
        files: [{ path: '.trae/hooks.json', target: 'trae', status: 'unchanged' }],
        notices: NOTICES,
      }),
    });
    expect(everything()).toContain('.trae/hooks.json (trae): one hook is hidden');
    expect(output.stdout()).toContain('Generated files are in sync.');
  });

  it('diff and convert name the skip when nothing else would change', () => {
    renderDiff({
      exitCode: 0,
      data: {
        scope: 'project',
        files: [],
        patches: [],
        summary: { ...NO_COUNTS, deleted: 0 },
        skipped: SKIPPED,
      },
    });
    renderConvert({
      exitCode: 0,
      data: {
        scope: 'project',
        from: 'cursor',
        to: 'factory-droid',
        mode: 'convert',
        files: [],
        summary: NO_COUNTS,
        skipped: SKIPPED,
      },
    });
    expect(everything().split(LINE)).toHaveLength(3);
    expect(everything()).not.toContain('No files');
  });

  it('agentsmesh check gives the reason and a fix that works', () => {
    renderCheck({
      exitCode: 1,
      data: {
        hasLock: true,
        lockConflict: false,
        canonicalDrift: false,
        outputDrift: true,
        inSync: false,
        modified: [],
        added: [],
        removed: [],
        extendsModified: [],
        lockedViolations: [],
        outputsModified: [],
        outputsRemoved: [],
        outputsStale: [],
        staleTargets: [],
        outputsSkipped: SKIPPED,
        outputsUntracked: [],
        outputsChecked: true,
      },
    });
    expect(output.stderr()).toContain(
      '  generated output ".factory/hooks.json" (factory-droid) was not written: the file is not valid JSON',
    );
    expect(output.stdout()).toContain(
      "Fix or remove the files listed above, then run 'agentsmesh generate'.",
    );
  });
});
