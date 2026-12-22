/** Once canonical settings are gone, one run cleans up and the next one changes nothing. */

import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runGenerate } from '../../src/cli/commands/generate.js';
import { BUILTIN_TARGETS } from '../../src/targets/catalog/builtin-targets.js';
import { useTempProject } from '../helpers/temp-project.js';

const project = useTempProject('am-settled-');
/** Older bugs with their own fix: these merge or read their global file differently each time. */
const UNSETTLED_GLOBAL = ['goose', 'junie', 'kimi-code'];
const SETTINGS = ['mcp.json', 'hooks.yaml', 'permissions.yaml', 'ignore'];

function writeCanonical(target: string, scope: 'project' | 'global'): void {
  project.write(
    scope === 'global' ? '.agentsmesh/agentsmesh.yaml' : 'agentsmesh.yaml',
    `version: 1\ntargets: [${target}]\nfeatures: [rules, mcp, hooks, ignore, permissions]\n`,
  );
  project.write('.agentsmesh/rules/_root.md', '---\nroot: true\n---\n\nUse tabs.\n');
  project.write(
    '.agentsmesh/mcp.json',
    JSON.stringify({ mcpServers: { docs: { type: 'stdio', command: 'docs-mcp', args: [] } } }),
  );
  project.write(
    '.agentsmesh/hooks.yaml',
    'PreToolUse:\n  - matcher: Bash\n    type: command\n    command: ./guard.sh\n',
  );
  project.write('.agentsmesh/permissions.yaml', 'allow: [Read]\ndeny: ["Bash(rm:*)"]\n');
  project.write('.agentsmesh/ignore', 'dist/\n');
}

describe.each(['project', 'global'] as const)('%s scope', (scope) => {
  beforeEach(() => {
    vi.stubEnv('HOME', project.root());
    vi.stubEnv('USERPROFILE', project.root());
    vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const targets = BUILTIN_TARGETS.filter(
    ({ id, globalSupport }) =>
      scope === 'project' || (globalSupport && !UNSETTLED_GLOBAL.includes(id)),
  );
  it.each(targets.map(({ id }) => id))('%s', async (target) => {
    const flags: Record<string, boolean> = scope === 'global' ? { global: true } : {};
    const lockAfterRun = async (): Promise<string> => {
      const { exitCode } = await runGenerate(flags, project.root(), { printMatrix: false });
      expect(exitCode).toBe(0);
      return project.read('.agentsmesh/.lock');
    };
    writeCanonical(target, scope);
    const full = await lockAfterRun();
    expect(await lockAfterRun()).toBe(full);
    for (const file of SETTINGS) rmSync(join(project.root(), '.agentsmesh', file));

    const cleaned = await lockAfterRun();

    expect(await lockAfterRun()).toBe(cleaned);
  });
});
