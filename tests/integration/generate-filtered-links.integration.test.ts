/**
 * `generate --targets` writes the same links as a full run. Two targets can share a
 * folder (`~/.agents/skills`), so one of them writes links to files of the other.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runDiff } from '../../src/cli/commands/diff.js';
import { runGenerate, type GenerateCommandResult } from '../../src/cli/commands/generate.js';

const SKILL = '.agents/skills/sk/SKILL.md';
const AGENT = '.codex/agents/ag.toml';
const TO_CODEX = 'See [ag](../../../.codex/agents/ag.toml).';
const TO_CANONICAL = 'See [ag](../../../.agentsmesh/agents/ag.md).';
let home: string;

function write(rel: string, content: string): void {
  mkdirSync(dirname(join(home, rel)), { recursive: true });
  writeFileSync(join(home, rel), content);
}
const skill = (): string => readFileSync(join(home, SKILL), 'utf8');
const config = (targets: string, features = 'rules, agents, skills'): void =>
  write(
    '.agentsmesh/agentsmesh.yaml',
    `version: 1\ntargets: [${targets}]\nfeatures: [${features}]\n`,
  );
const generate = (flags: Record<string, string | boolean> = {}): Promise<GenerateCommandResult> =>
  runGenerate({ global: true, ...flags }, home, { printMatrix: false });

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'am-filtered-links-'));
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  config('cursor, codex-cli');
  write('.agentsmesh/rules/_root.md', '---\nroot: true\n---\nRoot.\n');
  write('.agentsmesh/agents/ag.md', '---\nname: ag\ndescription: d\n---\nReview.\n');
  write(
    '.agentsmesh/skills/sk/SKILL.md',
    '---\nname: sk\ndescription: d\n---\nSee [ag](../../agents/ag.md).\n',
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

describe('a filtered run', () => {
  it.each(['cursor', 'codex-cli'])('of %s keeps the links of the full run', async (targets) => {
    await generate();
    const full = skill();
    expect(full).toContain(TO_CODEX);

    expect((await runDiff({ global: true, targets }, home)).data.files).toEqual([]);
    await generate({ targets });

    expect(skill()).toBe(full);
    expect((await generate({ check: true })).exitCode).toBe(0);
  });

  it('links to a file the other target mirrors into the shared folder', async () => {
    config('cursor, warp', 'rules, commands, skills');
    write('.agentsmesh/commands/go.md', '---\ndescription: d\n---\nGo.\n');
    write(
      '.agentsmesh/skills/sk/SKILL.md',
      '---\nname: sk\ndescription: d\n---\nRun [go](../../commands/go.md).\n',
    );
    await generate();
    const full = skill();
    expect(full).toContain('Run [go](../am-command-go/SKILL.md).');

    await generate({ targets: 'cursor' });
    expect(skill()).toBe(full);
    expect((await generate({ check: true })).exitCode).toBe(0);
  });

  it('links to the canonical file while the other target was never generated', async () => {
    await generate({ targets: 'cursor' });
    expect(existsSync(join(home, AGENT))).toBe(false);
    expect(skill()).toContain(TO_CANONICAL);
  });

  it('links to the canonical file when the file of the other target is gone', async () => {
    await generate();
    rmSync(join(home, AGENT));
    await generate({ targets: 'cursor' });
    expect(skill()).toContain(TO_CANONICAL);
  });

  it('does not link to a file of a target that left the config', async () => {
    await generate();
    config('cursor');
    await generate({ targets: 'cursor' });
    expect(existsSync(join(home, AGENT))).toBe(true);
    const filtered = skill();
    expect(filtered).toContain(TO_CANONICAL);

    await generate();
    expect(skill()).toBe(filtered);
  });

  it('does not link to a file agentsmesh did not write', async () => {
    config('cursor, codex-cli', 'rules, skills');
    write(AGENT, 'name = "mine"\n');
    await generate();
    expect(skill()).toContain(TO_CANONICAL);

    await generate({ targets: 'cursor' });
    expect(skill()).toContain(TO_CANONICAL);
    expect((await generate({ check: true })).exitCode).toBe(0);
  });
});
