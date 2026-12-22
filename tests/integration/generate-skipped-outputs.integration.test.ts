/**
 * An output agentsmesh refuses to write must be visible everywhere: generate
 * names it, both checks fail on it, and nothing else on disk changes for it.
 */

import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runCheck } from '../../src/cli/commands/check.js';
import { runConvert } from '../../src/cli/commands/convert.js';
import { runDiff } from '../../src/cli/commands/diff.js';
import { runGenerate } from '../../src/cli/commands/generate.js';
import { readLock } from '../../src/config/core/lock.js';

const HOOKS = 'PreToolUse:\n  - matcher: Bash\n    type: command\n    command: ./guard.sh\n';
const NO_MATRIX = { printMatrix: false } as const;

let root: string;

function write(rel: string, content: string): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), content);
}

function read(rel: string): string {
  return readFileSync(join(root, rel), 'utf8');
}

function project(targets: string, features: string): void {
  write('agentsmesh.yaml', `version: 1\ntargets: [${targets}]\nfeatures: [${features}]\n`);
  write('.agentsmesh/rules/_root.md', '---\nroot: true\ndescription: Root\n---\n# Root\n');
}

/** Everything but canonical content and `.agentsmeshcache`, a link to the shared remote cache. */
function nativeTree(): string[] {
  return (
    readdirSync(root, { recursive: true, withFileTypes: true }) as Array<{
      name: string;
      parentPath: string;
      isFile(): boolean;
    }>
  )
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1))
    .map((path) => path.replaceAll('\\', '/'))
    .filter((path) => !/^\.agentsmesh(?:cache)?\//.test(path) && path !== 'agentsmesh.yaml')
    .sort();
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'am-skipped-outputs-'));
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

interface SkipCase {
  target: string;
  features: string;
  canonical: Record<string, string>;
  native: Record<string, string>;
  path: string;
  tree: string[];
}

const CASES: SkipCase[] = [
  {
    target: 'cline',
    features: 'hooks',
    canonical: { '.agentsmesh/hooks.yaml': HOOKS },
    native: { '.cline/hooks/PreToolUse.cjs': '// mine\n' },
    path: '.cline/hooks/PreToolUse.cjs',
    tree: ['.cline/hooks/PreToolUse.cjs'],
  },
  {
    target: 'factory-droid',
    features: 'hooks',
    canonical: { '.agentsmesh/hooks.yaml': HOOKS },
    native: { '.factory/hooks.json': '{ not json' },
    path: '.factory/hooks.json',
    tree: ['.factory/hooks.json'],
  },
  {
    target: 'trae',
    features: 'hooks',
    canonical: { '.agentsmesh/hooks.yaml': HOOKS },
    native: { '.trae/hooks.json': '{"version":99,"hooks":{}}' },
    path: '.trae/hooks.json',
    tree: ['.trae/hooks.json'],
  },
  {
    target: 'opencode',
    features: 'mcp',
    canonical: {
      '.agentsmesh/mcp.json': '{"mcpServers":{"a":{"command":"a","args":[],"env":{}}}}',
    },
    native: { 'opencode.json': '{}', 'opencode.jsonc': '{}' },
    path: 'opencode.json',
    tree: ['opencode.json', 'opencode.jsonc'],
  },
];

describe.each(CASES)('a skipped $target output', (testCase) => {
  beforeEach(() => {
    project(testCase.target, testCase.features);
    for (const [rel, content] of Object.entries(testCase.canonical)) write(rel, content);
    for (const [rel, content] of Object.entries(testCase.native)) write(rel, content);
  });

  it('is reported, recorded in the lock, and fails both checks', async () => {
    const generated = await runGenerate({}, root, NO_MATRIX);

    const skipped = [
      { path: testCase.path, target: testCase.target, reason: expect.stringMatching(/\S/) },
    ];
    expect(generated.exitCode).toBe(0);
    expect(generated.data.files).toEqual([]);
    expect(generated.data.skipped).toEqual(skipped);

    expect(nativeTree()).toEqual(testCase.tree);
    for (const [rel, content] of Object.entries(testCase.native)) expect(read(rel)).toBe(content);

    const lock = await readLock(join(root, '.agentsmesh'));
    expect(lock?.outputs).toEqual({});
    expect(Object.keys(lock?.skippedOutputs ?? {})).toEqual([testCase.path]);

    const generateCheck = await runGenerate({ check: true }, root, NO_MATRIX);
    expect(generateCheck.exitCode).toBe(1);
    expect(generateCheck.data.skipped).toEqual(skipped);

    const check = await runCheck({}, root);
    expect(check.exitCode).toBe(1);
    expect(check.data.outputDrift).toBe(true);
    expect(check.data.outputsSkipped).toEqual(skipped);
    expect(check.data.outputsUntracked).not.toContain(testCase.path);

    const diff = await runDiff({}, root);
    expect(diff.data.skipped).toEqual(skipped);
  });

  it('clears once the file is out of the way and generate runs again', async () => {
    await runGenerate({}, root, NO_MATRIX);
    for (const rel of Object.keys(testCase.native)) rmSync(join(root, rel));

    const generated = await runGenerate({}, root, NO_MATRIX);
    expect(generated.data.skipped).toBeUndefined();
    expect((await readLock(join(root, '.agentsmesh')))?.skippedOutputs).toBeUndefined();
    expect((await runCheck({}, root)).exitCode).toBe(0);
  });
});

describe('a skip and the rest of the project', () => {
  it('ignores skipped outputs with --no-outputs', async () => {
    project('factory-droid', 'hooks');
    write('.agentsmesh/hooks.yaml', HOOKS);
    write('.factory/hooks.json', '{ not json');
    await runGenerate({}, root, NO_MATRIX);

    expect((await runCheck({ 'no-outputs': true }, root)).exitCode).toBe(0);
  });

  it('keeps Factory hook ownership, so a repaired file can still be revoked', async () => {
    project('factory-droid', 'hooks');
    write('.agentsmesh/hooks.yaml', HOOKS);
    await runGenerate({}, root, NO_MATRIX);
    const good = read('.factory/hooks.json');
    const ownership = read('.factory/.agentsmesh-hook-ownership.json');

    write('.factory/hooks.json', '{ not json');
    await runGenerate({}, root, NO_MATRIX);
    expect(read('.factory/.agentsmesh-hook-ownership.json')).toBe(ownership);

    write('.factory/hooks.json', good);
    write('.agentsmesh/hooks.yaml', '{}\n');
    await runGenerate({}, root, NO_MATRIX);
    expect(JSON.parse(read('.factory/hooks.json'))).toEqual({});
  });

  it('a --targets run drops the stale hash of a path it skipped', async () => {
    project('factory-droid, trae', 'hooks');
    write('.agentsmesh/hooks.yaml', HOOKS);
    await runGenerate({}, root, NO_MATRIX);
    write('.factory/hooks.json', '{ not json');

    await runGenerate({ targets: 'factory-droid' }, root, NO_MATRIX);

    const lock = await readLock(join(root, '.agentsmesh'));
    expect(Object.keys(lock?.outputs ?? {}).sort()).toEqual([
      '.factory/.agentsmesh-hook-ownership.json',
      '.trae/.agentsmesh-hook-ownership.json',
      '.trae/hooks.json',
    ]);
    expect(Object.keys(lock?.skippedOutputs ?? {})).toEqual(['.factory/hooks.json']);
    const check = await runCheck({}, root);
    expect(check.data.outputsModified).toEqual([]);
    expect(check.data.outputsSkipped.map((entry) => entry.path)).toEqual(['.factory/hooks.json']);
  });

  it('convert names the output it did not write', async () => {
    write(
      '.claude/settings.json',
      JSON.stringify({
        hooks: {
          PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: './guard.sh' }] }],
        },
      }),
    );
    write('.factory/hooks.json', '{ not json');

    const result = await runConvert({ from: 'claude-code', to: 'factory-droid' }, root);

    expect(result.data.skipped?.map(({ path, target }) => ({ path, target }))).toEqual([
      { path: '.factory/hooks.json', target: 'factory-droid' },
    ]);
  });
});
