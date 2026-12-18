import { describe, it, expect } from 'vitest';
import { dirname, join } from 'node:path';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { runCli } from './helpers/run-cli.js';
import { useGlobalEnv } from './helpers/global-roundtrip-setup.js';

function write(root: string, relative: string, content: string): void {
  const path = join(root, relative);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

describe('permission safety through the built CLI', () => {
  const env = useGlobalEnv();

  it('imports ordinary Kiro hooks but reports and omits the native confirmation gate', async () => {
    const { projectDir } = env;
    const native = { trigger: 'Stop', action: { type: 'command', command: 'fixture-only' } };
    write(
      projectDir,
      '.kiro/hooks/check.json',
      JSON.stringify({
        version: 'v1',
        hooks: [{ ...native, confirm: { question: 'Continue?', options: [] } }, native],
      }),
    );
    const result = await runCli('import --from kiro', projectDir);
    expect(result.exitCode, result.stdout + result.stderr).toBe(0);
    expect(result.stderr).toContain('.kiro/hooks/check.json hooks[0]');
    expect(parse(readFileSync(join(projectDir, '.agentsmesh/hooks.yaml'), 'utf8'))).toEqual({
      Stop: [{ matcher: '*', command: 'fixture-only', type: 'command' }],
    });
  });

  it('reconciles command ownership when narrowing, removing or disabling permissions', async () => {
    const { canonicalDir, projectDir, homeDir } = env;
    const config = 'version: 1\ntargets: [rovodev]\nfeatures: [permissions]\n';
    write(canonicalDir, 'agentsmesh.yaml', config);
    write(
      homeDir,
      '.rovodev/config.yml',
      'theme: dark\ntoolPermissions:\n  bash:\n    commands:\n      - command: native-rule\n        permission: ask\n',
    );
    const generate = async (
      permissions: string,
    ): Promise<{ commands: unknown[]; default?: string }> => {
      write(canonicalDir, 'permissions.yaml', permissions);
      const result = await runCli('generate --global', projectDir);
      expect(result.exitCode, result.stdout + result.stderr).toBe(0);
      const file = parse(readFileSync(join(homeDir, '.rovodev/config.yml'), 'utf8'));
      expect(file.theme).toBe('dark');
      return file.toolPermissions.bash;
    };
    const manual = { command: 'native-rule', permission: 'ask' };
    const broad = 'allow: [Bash(fixture-one)]\n';
    const expected = [manual, { command: '^fixture-one$', permission: 'allow' }];
    expect((await generate(broad)).commands).toEqual(expected);
    expect(await generate('deny: [Bash]\n')).toEqual({ default: 'deny', commands: [manual] });
    expect((await generate(broad)).commands).toEqual(expected);
    expect((await generate('allow: []\n')).commands).toEqual([manual]);
    expect((await generate(broad)).commands).toEqual(expected);
    write(canonicalDir, 'agentsmesh.yaml', config.replace('[permissions]', '[rules]'));
    expect((await generate(broad)).commands).toEqual([manual]);
  });
});
