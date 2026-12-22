/**
 * A canonical file can have no output: its feature is off, or the target leaves
 * the agent out. A link to it must keep working, not stop the whole run.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runGenerate } from '../../src/cli/commands/generate.js';

interface LinkCase {
  readonly name: string;
  readonly target: string;
  readonly features: string;
  readonly body: string;
  readonly project: readonly [file: string, link: string];
  readonly global: readonly [file: string, link: string];
}

const CASES: readonly LinkCase[] = [
  {
    name: 'the agents feature is off',
    target: 'claude-code',
    features: 'rules',
    body: 'Review.',
    project: ['CLAUDE.md', '.agentsmesh/agents/r.md'],
    global: ['.claude/CLAUDE.md', '../.agentsmesh/agents/r.md'],
  },
  {
    name: 'Rovo Dev has none of the agent’s tools',
    target: 'rovodev',
    features: 'rules, agents',
    body: 'Review.',
    project: ['AGENTS.md', '.agentsmesh/agents/r.md'],
    global: ['.rovodev/AGENTS.md', '../.agentsmesh/agents/r.md'],
  },
  {
    name: 'Cline would not load an agent without a prompt',
    target: 'cline',
    features: 'rules, agents',
    body: '',
    project: ['AGENTS.md', '.agentsmesh/agents/r.md'],
    global: ['.agents/AGENTS.md', '../.agentsmesh/agents/r.md'],
  },
  {
    name: 'the agent is written',
    target: 'claude-code',
    features: 'rules, agents',
    body: 'Review.',
    project: ['CLAUDE.md', '.claude/agents/r.md'],
    global: ['.claude/CLAUDE.md', './agents/r.md'],
  },
];

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'am-missing-output-link-'));
  vi.stubEnv('HOME', root);
  vi.stubEnv('USERPROFILE', root);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

function write(rel: string, content: string): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), content);
}

describe('links to canonical files without an output', () => {
  it.each(
    CASES.flatMap((entry) => [
      { ...entry, scope: 'project' as const },
      { ...entry, scope: 'global' as const },
    ]),
  )('links to $scope file when $name', async ({ target, features, body, scope, ...expected }) => {
    const config = scope === 'global' ? '.agentsmesh/agentsmesh.yaml' : 'agentsmesh.yaml';
    write(config, `version: 1\ntargets: [${target}]\nfeatures: [${features}]\n`);
    write('.agentsmesh/rules/_root.md', '---\nroot: true\n---\nSee [r](../agents/r.md).\n');
    write('.agentsmesh/agents/r.md', `---\nname: r\ndescription: d\ntools: [Nope]\n---\n${body}\n`);
    const { exitCode } = await runGenerate({ global: scope === 'global' }, root, {
      printMatrix: false,
    });
    expect(exitCode).toBe(0);
    const [file, link] = expected[scope];
    expect(readFileSync(join(root, file), 'utf8')).toContain(`See [r](${link}).`);
  });
});
