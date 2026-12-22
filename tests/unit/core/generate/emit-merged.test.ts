import { describe, expect, it } from 'vitest';
import { emitMergedResult } from '../../../../src/core/generate/emit-merged.js';
import type { GenerateResult } from '../../../../src/core/types.js';
import { useTempProject } from '../../../helpers/temp-project.js';

const project = useTempProject('am-emit-merged-');

describe('emitMergedResult', () => {
  it('passes on an error of the merger and reports no result', async () => {
    const results: GenerateResult[] = [];
    const output = { target: 't', path: 'tool.json', content: '{}' };
    const failing = emitMergedResult(results, output, project.root(), {
      mergeContent: () => {
        throw new TypeError('bug in a merger');
      },
    });

    await expect(failing).rejects.toThrow(new TypeError('bug in a merger'));
    expect(results).toEqual([]);
  });

  it('calls a file up to date when it has no format to check', async () => {
    project.write('notes.md', 'mine');
    const results: GenerateResult[] = [];
    const output = { target: 't', path: 'notes.md', content: 'generated' };
    await emitMergedResult(results, output, project.root(), {
      mergeContent: (existing) => existing ?? '',
    });

    expect(results).toEqual([
      {
        target: 't',
        path: 'notes.md',
        content: 'mine',
        currentContent: 'mine',
        status: 'unchanged',
      },
    ]);
  });
});
