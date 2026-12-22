/** What the lock keeps of a file when a run only takes old entries out of it. */

import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runCheck } from '../../src/cli/commands/check.js';
import { runGenerate } from '../../src/cli/commands/generate.js';
import { readLock } from '../../src/config/core/lock.js';
import { useTempProject } from '../helpers/temp-project.js';

const project = useTempProject('am-cleanup-records-');
const SETTINGS = '.factory/settings.json';

beforeEach(() => {
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
});
afterEach(() => vi.restoreAllMocks());

function config(targets: string, features: string): void {
  project.write('agentsmesh.yaml', `version: 1\ntargets: [${targets}]\nfeatures: [${features}]\n`);
}

async function generate(flags: Record<string, string> = {}): Promise<void> {
  expect((await runGenerate(flags, project.root(), { printMatrix: false })).exitCode).toBe(0);
}

const check = async (): Promise<number> => (await runCheck({}, project.root())).exitCode;
const outputs = async (): Promise<string[]> =>
  Object.keys((await readLock(join(project.root(), '.agentsmesh')))?.outputs ?? {});

it('still tracks a settings file that holds our permissions next to a hooks notice', async () => {
  config('factory-droid', 'hooks, permissions');
  const limited = {
    matcher: 'Bash',
    commandRegex: '^git',
    hooks: [{ type: 'command', command: './guard.sh' }],
  };
  project.write(SETTINGS, JSON.stringify({ hooks: { PreToolUse: [limited] } }));
  project.write(
    '.agentsmesh/hooks.yaml',
    'PreToolUse:\n  - matcher: Bash\n    type: command\n    command: ./guard.sh\n',
  );
  project.write('.agentsmesh/permissions.yaml', 'allow: []\ndeny: ["Bash(rm:*)"]\n');
  await generate();
  expect(await outputs()).toEqual([SETTINGS]);
  expect(await check()).toBe(0);

  project.write(SETTINGS, '{ "commandAllowlist": ["rm"], "commandDenylist": [] }');

  expect(await check()).toBe(1);
});

it('forgets the old hash of a file that a filtered run cleaned', async () => {
  config('claude-code, cursor', 'mcp');
  project.write(
    '.agentsmesh/mcp.json',
    JSON.stringify({ mcpServers: { docs: { type: 'stdio', command: 'docs-mcp', args: [] } } }),
  );
  await generate();
  expect(await outputs()).toEqual(['.mcp.json', '.cursor/mcp.json']);
  rmSync(join(project.root(), '.agentsmesh/mcp.json'));

  await generate({ targets: 'claude-code,cursor' });

  expect(await outputs()).toEqual([]);
  expect(await check()).toBe(0);
});
