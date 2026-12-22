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

  const ROVO_CONFIG = '.rovodev/config.yml';
  const CANONICAL_CONFIG = 'version: 1\ntargets: [rovodev]\nfeatures: [permissions]\n';
  const readRovo = (): string => readFileSync(join(env.homeDir, ROVO_CONFIG), 'utf8');

  async function generateRovo(permissions: string): Promise<string> {
    write(env.canonicalDir, 'permissions.yaml', permissions);
    const result = await runCli('generate --global', env.projectDir);
    expect(result.exitCode, result.stdout + result.stderr).toBe(0);
    return result.stdout + result.stderr;
  }

  it('reconciles command ownership when narrowing, removing or disabling permissions', async () => {
    write(env.canonicalDir, 'agentsmesh.yaml', CANONICAL_CONFIG);
    write(
      env.homeDir,
      ROVO_CONFIG,
      'theme: dark\ntoolPermissions:\n  bash:\n    commands:\n      - command: native-rule\n        permission: ask\n',
    );
    const permissionsAfter = async (permissions: string): Promise<unknown> => {
      await generateRovo(permissions);
      const { theme, toolPermissions } = parse(readRovo());
      expect(theme).toBe('dark');
      return toolPermissions;
    };
    const manual = { command: 'native-rule', permission: 'ask' };
    const user = { bash: { commands: [manual] } };
    const broad = 'allow: [Bash(fixture-one)]\n';
    const expected = {
      bash: { commands: [manual, { command: '^fixture-one$', permission: 'allow' }] },
    };
    expect(await permissionsAfter(broad)).toEqual(expected);
    expect(await permissionsAfter('deny: [Bash]\nallow: [Bash(fixture-one)]\n')).toEqual({
      bash: { commands: [manual], default: 'deny' },
    });
    expect(await permissionsAfter(broad)).toEqual(expected);
    expect(await permissionsAfter('allow: [Bash, Read]\ndeny: ["Bash(rm:*)"]\n')).toEqual({
      bash: {
        commands: [{ command: String.raw`^rm(?:\s+.*)?$`, permission: 'deny' }, manual],
        default: 'allow',
      },
      tools: { open_files: 'allow' },
    });
    expect(await permissionsAfter('allow: []\n')).toEqual(user);
    expect(await permissionsAfter('allow: [Bash, Read]\n')).toEqual({
      bash: { commands: [manual], default: 'allow' },
      tools: { open_files: 'allow' },
    });
    write(
      env.canonicalDir,
      'agentsmesh.yaml',
      CANONICAL_CONFIG.replace('[permissions]', '[rules]'),
    );
    expect(await permissionsAfter(broad)).toEqual(user);
  });

  it('keeps a decision the user edited and tightens it only when canonical is stricter', async () => {
    write(env.canonicalDir, 'agentsmesh.yaml', CANONICAL_CONFIG);
    await generateRovo('allow: [Bash, Read]\n');
    write(env.homeDir, ROVO_CONFIG, readRovo().replace('open_files: allow', 'open_files: ask'));
    await generateRovo('allow: [Bash, Read]\n');
    expect(parse(readRovo())).toEqual({
      toolPermissions: { tools: { open_files: 'ask' }, bash: { default: 'allow' } },
    });
    await generateRovo('allow: []\n');
    expect(parse(readRovo())).toEqual({ toolPermissions: { tools: { open_files: 'ask' } } });
    await generateRovo('deny: [Read]\n');
    expect(parse(readRovo())).toEqual({ toolPermissions: { tools: { open_files: 'deny' } } });
  });

  it('reports a Rovo config it cannot edit and fails the check until it is fixed', async () => {
    const { homeDir, projectDir, canonicalDir } = env;
    write(canonicalDir, 'agentsmesh.yaml', CANONICAL_CONFIG);
    write(homeDir, ROVO_CONFIG, 'theme: [\n');
    const reason = 'config.yml is not a YAML map agentsmesh can edit';
    expect(await generateRovo('deny: [Bash]\n')).toContain(reason);
    expect(readRovo()).toBe('theme: [\n');
    const check = await runCli('check --global', projectDir);
    expect(check.exitCode).toBe(1);
    expect(check.stdout + check.stderr).toContain(reason);

    write(homeDir, ROVO_CONFIG, 'theme: dark\n');
    expect(await generateRovo('deny: [Bash]\n')).not.toContain(reason);
    expect(parse(readRovo())).toEqual({
      theme: 'dark',
      toolPermissions: { bash: { default: 'deny' } },
    });
    expect((await runCli('check --global', projectDir)).exitCode).toBe(0);
  });
});
