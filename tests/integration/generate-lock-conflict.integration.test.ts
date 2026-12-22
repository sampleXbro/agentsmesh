/**
 * `generate` on a `.agentsmesh/.lock` that git left with conflict markers. The
 * outputs on disk are from one branch only, so `check` may pass only after every
 * enabled target was generated from the merged canonical files.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCheck, type CheckCommandResult } from '../../src/cli/commands/check.js';
import { runGenerate, type GenerateCommandResult } from '../../src/cli/commands/generate.js';
import { readLock } from '../../src/config/core/lock.js';
import { logger } from '../../src/utils/output/logger.js';

const LOCK = '.agentsmesh/.lock';
const ROOT_RULE = '.agentsmesh/rules/_root.md';
const MERGED = 'Merged both sides of the conflicted .agentsmesh/.lock.';
let root: string;

function write(rel: string, content: string): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), content);
}
const read = (rel: string): string => readFileSync(join(root, rel), 'utf8');
const rootRule = (...lines: string[]): void =>
  write(ROOT_RULE, `---\nroot: true\n---\n${lines.join('\n\n')}\n`);
const generate = (flags: Record<string, string | boolean> = {}): Promise<GenerateCommandResult> =>
  runGenerate(flags, root, { printMatrix: false });
const check = (): Promise<CheckCommandResult> => runCheck({}, root);

/** Two branches each added a line and generated; the canonical file is merged, the lock is not. */
async function conflictedProject(): Promise<void> {
  write('agentsmesh.yaml', 'version: 1\ntargets: [claude-code, codex-cli]\nfeatures: [rules]\n');
  rootRule('Base.', 'Theirs.');
  await generate();
  const theirs = read(LOCK);
  rootRule('Base.', 'Ours.');
  await generate();
  write(LOCK, `<<<<<<< HEAD\n${read(LOCK)}=======\n${theirs}>>>>>>> feature\n`);
  rootRule('Base.', 'Ours.', 'Theirs.');
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'am-generate-conflict-'));
  await conflictedProject();
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

describe('a run that fails', () => {
  it.each<[string, () => void, Record<string, string>, RegExp]>([
    ['the target is unknown', () => {}, { targets: 'nope' }, /Unknown target/],
    [
      'the canonical files do not load',
      () => write('.agentsmesh/hooks.yaml', 'PreToolUse: [unclosed\n'),
      {},
      /hooks\.yaml/,
    ],
    [
      'the generated files have a broken link',
      () => rootRule('See [gone](./gone.md).'),
      {},
      /gone\.md/,
    ],
    ['an output cannot be written', () => blockOutput('CLAUDE.md'), {}, /CLAUDE\.md|EISDIR/],
  ])('leaves the conflicted lock alone when %s', async (_name, breakIt, flags, message) => {
    breakIt();
    const info = vi.spyOn(logger, 'info').mockImplementation(() => {});
    const before = read(LOCK);

    await expect(generate(flags)).rejects.toThrow(message);

    expect(read(LOCK)).toBe(before);
    expect(info).not.toHaveBeenCalledWith(MERGED);
    const { exitCode, data } = await check();
    expect([exitCode, data.inSync, data.lockConflict]).toEqual([1, false, true]);
  });

  function blockOutput(rel: string): void {
    rmSync(join(root, rel));
    write(`${rel}/keep.txt`, 'a folder in the way');
  }
});

describe('a filtered run', () => {
  it('records every enabled target it left out as stale', async () => {
    const codexFile = read('AGENTS.md');
    const { exitCode, lockWritten } = await generate({ targets: 'claude-code' });

    expect([exitCode, lockWritten]).toEqual([0, true]);
    expect(read('CLAUDE.md')).toContain('Ours.\n\nTheirs.');
    expect(read('AGENTS.md')).toBe(codexFile);
    expect((await readLock(join(root, '.agentsmesh')))?.staleTargets).toEqual(['codex-cli']);
    const after = await check();
    expect([after.exitCode, after.data.lockConflict]).toEqual([1, false]);
    expect(after.data.staleTargets).toEqual(['codex-cli']);
  });

  it('records them also when it generates nothing', async () => {
    rmSync(join(root, ROOT_RULE));
    expect((await generate({ targets: 'claude-code' })).data.files).toEqual([]);

    const { exitCode, data } = await check();
    expect([exitCode, data.lockConflict, data.staleTargets]).toEqual([1, false, ['codex-cli']]);
  });

  it('passes the check once the other target is generated too', async () => {
    await generate({ targets: 'claude-code' });
    await generate({ targets: 'codex-cli' });

    const { exitCode, data } = await check();
    expect([exitCode, data.staleTargets, data.outputsModified]).toEqual([0, [], []]);
  });
});

describe('a full run', () => {
  it('resolves the conflict completely', async () => {
    const info = vi.spyOn(logger, 'info').mockImplementation(() => {});
    const { exitCode, lockWritten } = await generate();

    expect([exitCode, lockWritten]).toEqual([0, true]);
    expect(info.mock.calls.filter(([line]) => line === MERGED)).toHaveLength(1);
    expect(read('CLAUDE.md')).toContain('Ours.\n\nTheirs.');
    expect(read('AGENTS.md')).toContain('Ours.\n\nTheirs.');
    expect(read(LOCK)).not.toMatch(/^(?:<{7}|={7}|>{7})|stale_targets/m);
    const after = await check();
    expect([after.exitCode, after.data.inSync]).toEqual([0, true]);
  });

  it('is not blocked by locked features: nothing says which side changed them', async () => {
    write(
      'agentsmesh.yaml',
      `${read('agentsmesh.yaml')}collaboration: { strategy: lock, lock_features: [rules] }\n`,
    );
    expect((await generate()).exitCode).toBe(0);
    expect((await check()).exitCode).toBe(0);
    rootRule('Base.', 'Changed later.');
    await expect(generate()).rejects.toThrow('Locked feature violation');
  });

  it('is previewed by a check and a dry run, which leave the lock alone', async () => {
    write('agentsmesh.yaml', 'version: 1\ntargets: [claude-code]\nfeatures: [rules]\n');
    const before = read(LOCK);

    expect((await generate({ check: true })).data.removed).toEqual(['AGENTS.md']);
    expect((await generate({ 'dry-run': true })).data.removed).toEqual(['AGENTS.md']);
    expect(read(LOCK)).toBe(before);
    expect((await generate()).data.removed).toEqual(['AGENTS.md']);
  });
});
