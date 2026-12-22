import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeLock } from '../../../../src/config/core/lock.js';
import { findLeftOutOutputs } from '../../../../src/core/generate/left-out-outputs.js';
import {
  registerTargetDescriptor,
  resetRegistry,
} from '../../../../src/targets/catalog/registry.js';
import type { TargetDescriptor } from '../../../../src/targets/catalog/target-descriptor.js';

const RICH_PLUGIN = pathToFileURL(
  join(process.cwd(), 'tests/fixtures/plugins/rich-plugin/index.js'),
).href;
let root: string;

/** With `selected` as the only target of the run. */
const find = (
  leftOut: readonly string[],
  scope: 'project' | 'global' = 'project',
  selected = 'gemini-cli',
): Promise<string[]> =>
  findLeftOutOutputs({
    projectRoot: root,
    scope,
    enabledTargets: [selected, ...leftOut],
    selectedTargets: [selected],
  });

/** Writes the files, and a lock that lists `locked`. */
async function project(locked: readonly string[], onDisk: readonly string[]): Promise<void> {
  mkdirSync(join(root, '.agentsmesh'), { recursive: true });
  await writeLock(join(root, '.agentsmesh'), {
    generatedAt: '',
    generatedBy: '',
    libVersion: '',
    checksums: {},
    extends: {},
    packs: {},
    outputs: Object.fromEntries(locked.map((path) => [path, 'sha256:x'])),
  });
  for (const path of onDisk) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), '');
  }
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'am-left-out-'));
});
afterEach(() => {
  resetRegistry();
  rmSync(root, { recursive: true, force: true });
});

describe('findLeftOutOutputs', () => {
  it('finds locked files on disk under the managed paths of the targets', async () => {
    const mine = ['.codex/agents/a.toml', 'AGENTS.md'];
    const others = ['.cursor/agents/a.md', '.claude/agents/a.md'];
    await project([...mine, ...others, '.codex/agents/gone.toml'], [...mine, ...others]);
    writeFileSync(join(root, '.codex/agents/not-in-lock.toml'), '');

    expect(await find(['codex-cli'])).toEqual(mine);
    expect(await find(['codex-cli', 'cursor'])).toEqual([...mine, '.cursor/agents/a.md']);
  });

  it('finds the copies a target mirrors into a folder it does not manage', async () => {
    const [own, copy] = ['.warp/skills/a/SKILL.md', '.agents/skills/a/SKILL.md'];
    const other = '.agents/skills/b/SKILL.md';
    await project([own, copy, other], [own, copy, other]);

    expect(await find(['warp'], 'global', 'cursor')).toEqual([own, copy]);
    // Codex writes the shared folder itself, so there Warp mirrors nothing.
    expect(await find(['warp'], 'global', 'codex-cli')).toEqual([own]);
  });

  it('finds the files of a registered plugin target', async () => {
    const { descriptor } = (await import(RICH_PLUGIN)) as { descriptor: TargetDescriptor };
    registerTargetDescriptor(descriptor);
    await project(['.rich/agents/a.md', 'other.md'], ['.rich/agents/a.md', 'other.md']);

    expect(await find(['rich-plugin'])).toEqual(['.rich/agents/a.md']);
  });

  it('finds nothing in a full run, without a lock, and for an unknown target', async () => {
    expect(await find(['codex-cli'])).toEqual([]);
    await project(['AGENTS.md'], ['AGENTS.md']);
    expect(await find([])).toEqual([]);
    expect(await find(['no-such-target'])).toEqual([]);
  });
});
