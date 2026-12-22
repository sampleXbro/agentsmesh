/** `--global` paths live in the home folder, so every command marks them with `~/`. */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runConvert } from '../../src/cli/commands/convert.js';
import { runDiff } from '../../src/cli/commands/diff.js';
import { runGenerate } from '../../src/cli/commands/generate.js';
import { renderConvert } from '../../src/cli/renderers/convert.js';
import { renderDiff } from '../../src/cli/renderers/diff.js';
import { renderGenerate } from '../../src/cli/renderers/generate.js';
import { useCapturedOutput } from '../unit/cli/renderers/renderer-test-helpers.js';

const SKIP = 'Skipped ~/.factory/hooks.json (factory-droid): ';
let home: string;

function write(rel: string, content: string): void {
  mkdirSync(dirname(join(home, rel)), { recursive: true });
  writeFileSync(join(home, rel), content);
}

describe('global paths on screen', () => {
  const output = useCapturedOutput();
  const lines = (part: string): string[] =>
    (output.stdout() + output.stderr()).split('\n').filter((line) => line.includes(part));

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'am-global-skipped-'));
    vi.stubEnv('HOME', home);
    vi.stubEnv('USERPROFILE', home);
    write('.factory/hooks.json', '{ not json');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  });

  it('diff names a skipped file as generate does', async () => {
    write(
      '.agentsmesh/agentsmesh.yaml',
      'version: 1\ntargets: [factory-droid]\nfeatures: [hooks]\n',
    );
    write('.agentsmesh/hooks.yaml', 'PreToolUse:\n  - matcher: Bash\n    command: ./guard.sh\n');

    const diff = await runDiff({ global: true }, home);
    expect(diff.data.scope).toBe('global');
    renderDiff(diff);
    expect(lines(SKIP)).toHaveLength(1);

    renderGenerate(await runGenerate({ global: true }, home, { printMatrix: false }));
    const [fromDiff, fromGenerate] = lines(SKIP);
    expect(fromGenerate).toBe(fromDiff);
  });

  it('convert marks skipped and written files', async () => {
    const command = [{ type: 'command', command: './guard.sh' }];
    write(
      '.claude/settings.json',
      JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: command }] } }),
    );
    write('.claude/CLAUDE.md', '# Root\n');
    const flags = { from: 'claude-code', to: 'factory-droid', global: true };

    const preview = await runConvert({ ...flags, 'dry-run': true }, home);
    expect(preview.data.scope).toBe('global');
    expect(preview.data.files.map(({ path }) => path)).toEqual(['.factory/AGENTS.md']);
    renderConvert(preview);
    renderConvert(await runConvert(flags, home));

    expect(lines(SKIP)).toHaveLength(2);
    expect(lines('created ~/.factory/AGENTS.md')).toHaveLength(2);
    expect(lines('created .factory')).toEqual([]);
  });
});
