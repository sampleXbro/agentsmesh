/**
 * Paths an older agentsmesh generated and this one no longer does. The copy it
 * wrote goes away; a copy the user edited or wrote stays.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runGenerate } from '../../src/cli/commands/generate.js';
import type { GenerateData } from '../../src/cli/generate-data.js';
import { hashOutputContent } from '../../src/config/core/lock-outputs.js';
import { readLock, writeLock } from '../../src/config/core/lock.js';

type Scope = 'project' | 'global';

const OLD = 'written by an older agentsmesh\n';

const MOVED: readonly { target: string; scope: Scope; path: string }[] = [
  { target: 'antigravity', scope: 'global', path: '.gemini/GEMINI.md' },
  {
    target: 'antigravity',
    scope: 'global',
    path: '.gemini/antigravity/global_workflows/deploy.md',
  },
  { target: 'cline', scope: 'global', path: '.cline/data/settings/rules/extra.md' },
  { target: 'cline', scope: 'global', path: '.cline/data/settings/skills/qa/SKILL.md' },
  { target: 'goose', scope: 'project', path: '.gooseignore' },
  { target: 'goose', scope: 'global', path: '.config/goose/.gooseignore' },
  { target: 'opencode', scope: 'global', path: '.opencode/agents/reviewer.md' },
];

let root: string;

function write(rel: string, content: string): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), content);
}

async function generate(scope: Scope): Promise<GenerateData> {
  const result = await runGenerate({ global: scope === 'global' }, root, { printMatrix: false });
  expect(result.exitCode).toBe(0);
  return result.data;
}

async function recordInLock(path: string): Promise<void> {
  const dir = join(root, '.agentsmesh');
  const lock = (await readLock(dir))!;
  await writeLock(dir, {
    ...lock,
    outputs: { ...lock.outputs, [path]: hashOutputContent(path, OLD) },
  });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'am-moved-outputs-'));
  vi.stubEnv('HOME', root);
  vi.stubEnv('USERPROFILE', root);
  write('.agentsmesh/rules/_root.md', '---\nroot: true\n---\n# Root\n');
  write('.agentsmesh/ignore', 'secret.txt\n');
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe.each(MOVED)('$target $scope $path', ({ target, scope, path }) => {
  beforeEach(async () => {
    const dir = scope === 'global' ? '.agentsmesh/' : '';
    write(`${dir}agentsmesh.yaml`, `version: 1\ntargets: [${target}]\nfeatures: [rules, ignore]\n`);
    await generate(scope);
    expect(existsSync(join(root, path))).toBe(false);
    write(path, OLD);
  });

  it('removes the copy agentsmesh wrote', async () => {
    await recordInLock(path);
    const data = await generate(scope);
    expect(data.removed).toEqual([path]);
    expect(data.kept).toBeUndefined();
    expect(existsSync(join(root, path))).toBe(false);
  });

  it('keeps and reports a copy the user edited', async () => {
    await recordInLock(path);
    write(path, `${OLD}mine\n`);
    const data = await generate(scope);
    expect(data.removed).toBeUndefined();
    expect(data.kept).toEqual([{ path, reason: 'edited' }]);
    expect(readFileSync(join(root, path), 'utf8')).toBe(`${OLD}mine\n`);
  });

  it('leaves a file it never recorded alone', async () => {
    const data = await generate(scope);
    expect(data.removed).toBeUndefined();
    expect(data.kept).toBeUndefined();
    expect(readFileSync(join(root, path), 'utf8')).toBe(OLD);
  });
});
