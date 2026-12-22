/**
 * The record of entries agentsmesh wrote into shared files must survive a run
 * without the target, a lock conflict and a file it may not write.
 */

import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCheck } from '../../src/cli/commands/check.js';
import { runGenerate } from '../../src/cli/commands/generate.js';
import { runMerge } from '../../src/cli/commands/merge.js';
import { readLock } from '../../src/config/core/lock.js';
import type { LockFile } from '../../src/core/types.js';

const LOCK = '.agentsmesh/.lock';
let root: string;

function write(rel: string, content: string): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), content);
}
const read = (rel: string): string => readFileSync(join(root, rel), 'utf8');

function canonicalServers(...names: string[]): void {
  const servers = names.map((name) => [name, { command: 'npx', args: [name] }]);
  write('.agentsmesh/mcp.json', JSON.stringify({ mcpServers: Object.fromEntries(servers) }));
}
const serversIn = (rel: string, key = 'mcpServers'): string[] =>
  Object.keys((JSON.parse(read(rel)) as Record<string, object>)[key] ?? {});

function config(targets: string, features = 'mcp', file = 'agentsmesh.yaml'): void {
  write(file, `version: 1\ntargets: [${targets}]\nfeatures: [${features}]\n`);
}
async function generate(flags: Record<string, boolean> = {}): Promise<void> {
  expect((await runGenerate(flags, root, { printMatrix: false })).exitCode).toBe(0);
}
const check = async (): Promise<number> => (await runCheck({}, root)).exitCode;
const lock = async (): Promise<LockFile> => (await readLock(join(root, '.agentsmesh')))!;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'am-owned-recovery-'));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe('a target that is out of the config for a while', () => {
  it('still loses the server canonical dropped meanwhile', async () => {
    config('claude-code, cursor');
    canonicalServers('a', 'b');
    await generate();

    config('cursor');
    canonicalServers('a');
    await generate();
    expect(serversIn('.mcp.json')).toEqual(['a', 'b']);
    expect((await lock()).ownedEntries?.['.mcp.json']).toEqual({ mcpServers: ['a', 'b'] });

    config('claude-code, cursor');
    await generate();
    expect(serversIn('.mcp.json')).toEqual(['a']);
    expect((await lock()).ownedEntries?.['.mcp.json']).toEqual({ mcpServers: ['a'] });
  });

  it('forgets the record once the file is gone', async () => {
    config('claude-code, cursor');
    canonicalServers('a');
    await generate();
    rmSync(join(root, '.mcp.json'));
    config('cursor');
    await generate();
    expect(Object.keys((await lock()).ownedEntries ?? {})).toEqual(['.cursor/mcp.json']);
  });

  it.each(['trae', 'factory-droid', 'deepagents-cli'])(
    'still replaces its old hook in %s',
    async (target) => {
      const dir = { trae: '.trae', 'factory-droid': '.factory', 'deepagents-cli': '.deepagents' }[
        target
      ]!;
      const hook = (command: string): void =>
        write(
          '.agentsmesh/hooks.yaml',
          `PreToolUse:\n  - matcher: Bash\n    command: ${command}\n`,
        );
      write('.agentsmesh/rules/_root.md', '---\nroot: true\n---\nRoot.\n');
      config(`${target}, cursor`, 'rules, hooks');
      hook('old-guard');
      await generate();
      expect(read(`${dir}/hooks.json`)).toContain('old-guard');

      config('cursor', 'rules, hooks');
      hook('new-guard');
      await generate();
      expect(existsSync(join(root, dir, '.agentsmesh-hook-ownership.json'))).toBe(true);

      config(`${target}, cursor`, 'rules, hooks');
      await generate();
      expect(read(`${dir}/hooks.json`)).toContain('new-guard');
      expect(read(`${dir}/hooks.json`)).not.toContain('old-guard');
    },
  );
});

describe('a lock with git conflict markers', () => {
  /** Conflict on the time stamp, as two branches that both generated get. */
  function conflict(base: string[] = []): void {
    const theirs = '9999-01-01T00:00:00.000Z';
    const text = read(LOCK).replace(/^generated_at: .*$/m, (ours) =>
      ['<<<<<<< HEAD', ours, ...base, '=======', `generated_at: ${theirs}`, '>>>>>>> feature'].join(
        '\n',
      ),
    );
    expect(text).toContain('<<<<<<<');
    write(LOCK, text);
  }

  it('merge keeps the skipped files, so check still fails', async () => {
    config('opencode');
    write('opencode.json', '{}');
    write('.opencode/opencode.json', '{}');
    canonicalServers('a');
    await generate();
    expect(await check()).toBe(1);
    const { skippedOutputs } = await lock();

    conflict();
    await runMerge({}, root);
    expect((await lock()).skippedOutputs).toEqual(skippedOutputs);
    expect(await check()).toBe(1);
  });

  it.each([
    ['plain', []],
    ['diff3', ['||||||| base', 'generated_at: 2000-01-01T00:00:00.000Z']],
  ])('generate recovers the record from %s markers', async (_style, base) => {
    config('claude-code');
    canonicalServers('a', 'b');
    await generate();
    conflict(base);
    canonicalServers('a');
    await generate();
    expect(serversIn('.mcp.json')).toEqual(['a']);
    expect((await lock()).ownedEntries).toEqual({ '.mcp.json': { mcpServers: ['a'] } });
  });

  it('is not rewritten by a check or a dry run', async () => {
    config('claude-code');
    canonicalServers('a');
    await generate();
    conflict();
    const before = read(LOCK);
    await runGenerate({ check: true }, root);
    await generate({ 'dry-run': true });
    expect(read(LOCK)).toBe(before);
  });
});

describe.skipIf(process.platform === 'win32')('links', () => {
  it.each([
    ['kilo-code', '.config/kilo', 'kilo.jsonc'],
    ['opencode', '.config/opencode', 'opencode.json'],
  ])('writes the global %s config through a linked folder', async (target, folder, file) => {
    vi.stubEnv('HOME', root);
    config(target, 'mcp', '.agentsmesh/agentsmesh.yaml');
    canonicalServers('a');
    mkdirSync(join(root, 'dotfiles'));
    mkdirSync(join(root, dirname(folder)), { recursive: true });
    symlinkSync(join(root, 'dotfiles'), join(root, folder));

    await generate({ global: true });
    expect(serversIn(`dotfiles/${file}`, 'mcp')).toEqual(['a']);
    expect((await runGenerate({ global: true, check: true }, root)).exitCode).toBe(0);
  });

  it('leaves a linked config alone when canonical has no servers any more', async () => {
    config('opencode');
    canonicalServers('a');
    await generate();
    const content = read('opencode.json');
    write('real.json', content);
    rmSync(join(root, 'opencode.json'));
    symlinkSync('real.json', join(root, 'opencode.json'));
    canonicalServers();

    await generate();
    expect(lstatSync(join(root, 'opencode.json')).isSymbolicLink()).toBe(true);
    expect(read('real.json')).toBe(content);
    expect((await lock()).skippedOutputs).toEqual({
      'opencode.json': {
        target: 'opencode',
        reason: 'opencode.json is a link, so agentsmesh did not remove its old entries from it.',
      },
    });
    expect(await check()).toBe(1);
  });
});

it.each([
  ['opencode', 'opencode.json'],
  ['kilo-code', 'kilo.json'],
])('treats a %s server named like a built-in property as any other', async (target, file) => {
  const names = ['constructor', 'prototype', 'toString'];
  config(target);
  write(file, '{"mcp":{"mine":{"type":"local","command":["mine"]}}}');
  canonicalServers('a', ...names);
  await generate();
  expect(serversIn(file, 'mcp').sort()).toEqual(['a', ...names, 'mine'].sort());
  expect((await lock()).ownedEntries).toEqual({ [file]: { mcp: ['a', ...names].sort() } });
  canonicalServers('a');
  await generate();
  expect(serversIn(file, 'mcp').sort()).toEqual(['a', 'mine']);
});
