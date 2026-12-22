import { describe, expect, it } from 'vitest';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { parse as yamlParse } from 'yaml';
import { parseFrontmatter } from '../../src/utils/text/markdown.js';
import { parseJsoncObject } from '../../src/utils/text/jsonc-object.js';
import { appendAgentsmeshRootInstructionParagraph } from '../../src/targets/projection/root-instruction-paragraph.js';
import { runCli } from './helpers/run-cli.js';
import { useGlobalEnv } from './helpers/global-roundtrip-setup.js';

function write(root: string, relative: string, body: string): void {
  const full = join(root, relative);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, body);
}

function filesUnder(root: string): string[] {
  return (readdirSync(root, { recursive: true }) as string[])
    .filter((file) => statSync(join(root, file)).isFile())
    .map((file) => file.replaceAll('\\', '/'))
    .sort();
}

describe('native integration fixtures, through the packaged CLI', () => {
  const env = useGlobalEnv();

  it('writes OpenCode commands, rules, subagents and skills where the home loader reads them', async () => {
    const { homeDir, canonicalDir, projectDir } = env;
    write(
      canonicalDir,
      'agentsmesh.yaml',
      'version: 1\ntargets: [opencode]\nfeatures: [rules,commands,agents,skills]\n',
    );
    write(canonicalDir, 'rules/_root.md', '---\nroot: true\n---\nProject standards\n');
    write(canonicalDir, 'rules/testing.md', '---\ndescription: Tests\n---\nWrite tests\n');
    write(canonicalDir, 'commands/demo.md', 'Demonstrate the change\n');
    write(
      canonicalDir,
      'agents/helper.md',
      '---\ndescription: Helper\n---\nHelp review the diff\n',
    );
    write(
      canonicalDir,
      'skills/example/SKILL.md',
      '---\ndescription: Example\n---\nExplain the change\n',
    );
    const generated = await runCli('generate --global', projectDir);
    expect(generated.exitCode, generated.stdout + generated.stderr).toBe(0);
    const native = join(homeDir, '.config/opencode');
    expect(filesUnder(native)).toEqual([
      'AGENTS.md',
      'agents/helper.md',
      'commands/demo.md',
      'opencode.json',
      'rules/testing.md',
      'skills/example/SKILL.md',
    ]);
    const nativeBody = (file: string): string =>
      parseFrontmatter(readFileSync(join(native, file), 'utf8')).body.trim();
    expect(nativeBody('rules/testing.md')).toBe('Write tests');
    expect(nativeBody('commands/demo.md')).toBe('Demonstrate the change');
    expect(nativeBody('agents/helper.md')).toBe('Help review the diff');
    expect(nativeBody('skills/example/SKILL.md')).toBe('Explain the change');
    const settings = JSON.parse(
      readFileSync(join(homeDir, '.config/opencode/opencode.json'), 'utf8'),
    );
    expect(settings.instructions).toEqual(['~/.config/opencode/rules/*.md']);

    rmSync(canonicalDir, { recursive: true, force: true });
    const imported = await runCli('import --global --from opencode', projectDir);
    expect(imported.exitCode, imported.stdout + imported.stderr).toBe(0);
    const canonicalBody = (file: string): string =>
      parseFrontmatter(readFileSync(join(canonicalDir, file), 'utf8')).body.trim();
    expect(canonicalBody('rules/testing.md')).toBe('Write tests');
    expect(canonicalBody('commands/demo.md')).toBe('Demonstrate the change');
    expect(canonicalBody('agents/helper.md')).toBe('Help review the diff');
    expect(canonicalBody('skills/example/SKILL.md')).toBe('Explain the change');
  });

  it('preserves scoped Copilot globs and declares remote MCP in native CLI and VS Code formats', async () => {
    const { homeDir, canonicalDir, projectDir } = env;
    write(
      canonicalDir,
      'agentsmesh.yaml',
      'version: 1\ntargets: [copilot]\nfeatures: [rules,mcp]\n',
    );
    write(canonicalDir, 'rules/_root.md', '---\nroot: true\n---\nRoot\n');
    write(
      canonicalDir,
      'rules/testing.md',
      '---\ndescription: Testing\nglobs: ["src/**/*.{ts,tsx}", "test/**/*.ts"]\n---\nRun tests\n',
    );
    write(
      canonicalDir,
      'mcp.json',
      '{"mcpServers":{"example":{"type":"url","url":"https://example.test/mcp","headers":{"X-Test":"fixture"}}}}',
    );
    let result = await runCli('generate --global', projectDir);
    expect(result.exitCode, result.stdout + result.stderr).toBe(0);
    const globalRule = readFileSync(
      join(homeDir, '.copilot/instructions/testing.instructions.md'),
      'utf8',
    );
    expect(parseFrontmatter(globalRule).frontmatter.applyTo).toBe('src/**/*.{ts,tsx},test/**/*.ts');

    write(projectDir, 'agentsmesh.yaml', 'version: 1\ntargets: [copilot]\nfeatures: [mcp]\n');
    write(
      projectDir,
      '.agentsmesh/mcp.json',
      '{"mcpServers":{"example":{"type":"url","url":"https://example.test/mcp"}}}',
    );
    result = await runCli('generate', projectDir);
    expect(result.exitCode, result.stdout + result.stderr).toBe(0);
    const cli = JSON.parse(readFileSync(join(projectDir, '.github/mcp.json'), 'utf8'));
    const editor = JSON.parse(readFileSync(join(projectDir, '.vscode/mcp.json'), 'utf8'));
    expect(cli.mcpServers.example).toMatchObject({ type: 'http', url: 'https://example.test/mcp' });
    expect(cli.mcpServers.example).not.toHaveProperty('tools');
    expect(editor.servers.example).toMatchObject({ type: 'http', url: 'https://example.test/mcp' });

    rmSync(canonicalDir, { recursive: true, force: true });
    result = await runCli('import --global --from copilot', projectDir);
    expect(result.exitCode, result.stdout + result.stderr).toBe(0);
    expect(
      parseFrontmatter(readFileSync(join(canonicalDir, 'rules/testing.md'), 'utf8')).frontmatter
        .globs,
    ).toEqual(['src/**/*.{ts,tsx}', 'test/**/*.ts']);
  });

  it('imports multiple enabled Kiro CLI V3 hooks without activating disabled handlers', async () => {
    const { homeDir, canonicalDir, projectDir } = env;
    write(
      homeDir,
      '.kiro/hooks/team.json',
      JSON.stringify({
        version: 'v1',
        hooks: [
          {
            name: 'good',
            trigger: 'Stop',
            action: { type: 'command', command: 'echo stopped' },
            timeout: 0,
          },
          {
            name: 'disabled',
            enabled: false,
            trigger: 'Stop',
            action: { type: 'command', command: 'echo disabled' },
          },
          {
            name: 'subagent',
            trigger: 'SubagentStop',
            matcher: 'reviewer',
            action: { type: 'command', command: 'echo subagent' },
          },
        ],
      }),
    );
    const result = await runCli('import --global --from kiro', projectDir);
    expect(result.exitCode, result.stdout + result.stderr).toBe(0);
    const hooks = yamlParse(readFileSync(join(canonicalDir, 'hooks.yaml'), 'utf8'));
    expect(hooks.Stop).toEqual([
      { command: 'echo stopped', matcher: '*', timeout: 0, type: 'command' },
    ]);
    expect(hooks.SubagentStop).toEqual([
      { command: 'echo subagent', matcher: 'reviewer', type: 'command' },
    ]);
  });
  it.each(['project', 'global'])(
    'round-trips native Deep Agents v2 hooks in %s scope',
    async (scope) => {
      const { homeDir, canonicalDir, projectDir } = env;
      const global = scope === 'global';
      const root = global ? homeDir : projectDir;
      const canonical = global ? canonicalDir : join(projectDir, '.agentsmesh');
      const configRoot = global ? canonicalDir : projectDir;
      const flag = global ? ' --global' : '';
      write(
        configRoot,
        'agentsmesh.yaml',
        'version: 1\ntargets: [deepagents-cli]\nfeatures: [hooks]\n',
      );
      write(
        canonical,
        'hooks.yaml',
        'PreToolUse:\n  - matcher: Bash\n    command: echo fixture\n    timeout: 3\n',
      );
      let result = await runCli('generate' + flag, projectDir);
      expect(result.exitCode, result.stdout + result.stderr).toBe(0);
      const config = JSON.parse(readFileSync(join(root, '.deepagents/hooks.json'), 'utf8'));
      expect(config.hooks.PreToolUse).toEqual([
        { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo fixture', timeout: 3 }] },
      ]);

      rmSync(canonical, { recursive: true, force: true });
      result = await runCli('import' + flag + ' --from deepagents-cli', projectDir);
      expect(result.exitCode, result.stdout + result.stderr).toBe(0);
      expect(yamlParse(readFileSync(join(canonical, 'hooks.yaml'), 'utf8')).PreToolUse).toEqual([
        { matcher: 'Bash', type: 'command', command: 'echo fixture', timeout: 3 },
      ]);
    },
  );
  it('does not claim a user Cline script on a native event filename', async () => {
    const { projectDir } = env;
    write(projectDir, 'agentsmesh.yaml', 'version: 1\ntargets: [cline]\nfeatures: [hooks]\n');
    write(
      projectDir,
      '.agentsmesh/hooks.yaml',
      'PreToolUse:\n  - matcher: Bash\n    command: echo fixture\n',
    );
    write(projectDir, '.cline/hooks/PreToolUse.cjs', '// user-owned fixture\n');
    let result = await runCli('generate', projectDir);
    expect(result.exitCode, result.stdout + result.stderr).toBe(0);
    write(projectDir, 'agentsmesh.yaml', 'version: 1\ntargets: [cline]\nfeatures: [rules]\n');
    result = await runCli('generate', projectDir);
    expect(result.exitCode, result.stdout + result.stderr).toBe(0);
    expect(readFileSync(join(projectDir, '.cline/hooks/PreToolUse.cjs'), 'utf8')).toBe(
      '// user-owned fixture\n',
    );
  });
  it('updates Kilo MCP config without destroying JSONC or re-enabling a disabled server', async () => {
    const { projectDir } = env;
    write(projectDir, 'agentsmesh.yaml', 'version: 1\ntargets: [kilo-code]\nfeatures: [mcp]\n');
    write(
      projectDir,
      '.agentsmesh/mcp.json',
      '{"mcpServers":{"disabled":{"type":"url","url":"https://new.example.test/mcp"},"local":{"type":"stdio","command":"node","args":["server.js"]}}}',
    );
    write(
      projectDir,
      '.kilo/mcp.json',
      '{"mcpServers":{"disabled":{"type":"stdio","command":"do-not-run"}}}',
    );
    write(
      projectDir,
      'kilo.jsonc',
      `{
      // Keep operator note
      "mcp": {
        "disabled": {"enabled":false,"type":"remote","url":"https://old.example.test/mcp"},
      },
    }`,
    );
    let result = await runCli('generate', projectDir);
    expect(result.exitCode, result.stdout + result.stderr).toBe(0);
    const config = readFileSync(join(projectDir, 'kilo.jsonc'), 'utf8');
    expect(config).toContain('// Keep operator note');
    expect(parseJsoncObject(config)?.mcp).toEqual({
      disabled: { enabled: false, type: 'remote', url: 'https://new.example.test/mcp' },
      local: { type: 'local', command: ['node', 'server.js'] },
    });
    rmSync(join(projectDir, '.agentsmesh'), { recursive: true, force: true });
    result = await runCli('import --from kilo-code', projectDir);
    expect(result.exitCode, result.stdout + result.stderr).toBe(0);
    const imported = JSON.parse(readFileSync(join(projectDir, '.agentsmesh/mcp.json'), 'utf8'));
    expect(imported.mcpServers.local).toEqual({
      type: 'stdio',
      command: 'node',
      args: ['server.js'],
      env: {},
    });
    expect(imported.mcpServers).not.toHaveProperty('disabled');
  });
  it('generates Factory unwrapped hook maps, preserves and revokes safely', async () => {
    const { projectDir } = env;
    const projectConfig = 'version: 1\ntargets: [factory-droid]\n';
    const nativeUser = {
      matcher: 'Execute',
      commandRegex: '^git ',
      hooks: [{ type: 'command', command: 'echo user' }],
    };
    const relative = '.factory/hooks.json';
    write(projectDir, 'agentsmesh.yaml', projectConfig + 'features: [hooks]\n');
    write(
      projectDir,
      '.agentsmesh/hooks.yaml',
      'PostToolUse:\n  - matcher: Write\n    command: echo fixture\n',
    );
    write(projectDir, relative, JSON.stringify({ PostToolUse: [nativeUser] }));

    let result = await runCli('generate', projectDir);
    expect(result.exitCode, result.stdout + result.stderr).toBe(0);
    const config = JSON.parse(readFileSync(join(projectDir, relative), 'utf8'));
    expect(config).toEqual({
      PostToolUse: [
        nativeUser,
        { matcher: 'Write', hooks: [{ type: 'command', command: 'echo fixture' }] },
      ],
    });

    rmSync(join(projectDir, '.agentsmesh'), { recursive: true, force: true });
    result = await runCli('import --from factory-droid', projectDir);
    expect(result.exitCode, result.stdout + result.stderr).toBe(0);
    expect(
      yamlParse(readFileSync(join(projectDir, '.agentsmesh/hooks.yaml'), 'utf8')).PostToolUse,
    ).toEqual([{ matcher: 'Write', type: 'command', command: 'echo fixture' }]);

    write(projectDir, 'agentsmesh.yaml', projectConfig + 'features: [rules]\n');
    result = await runCli('generate', projectDir);
    expect(result.exitCode, result.stdout + result.stderr).toBe(0);
    expect(JSON.parse(readFileSync(join(projectDir, relative), 'utf8'))).toEqual({
      PostToolUse: [nativeUser],
    });
  });
  it('writes and reimports international TRAE hooks and flat approval keys', async () => {
    const { homeDir, canonicalDir, projectDir } = env;
    write(
      canonicalDir,
      'agentsmesh.yaml',
      'version: 1\ntargets: [trae]\nfeatures: [hooks,permissions]\n',
    );
    write(
      canonicalDir,
      'hooks.yaml',
      'PostToolUse:\n  - matcher: Write\n    command: echo fixture\n',
    );
    write(canonicalDir, 'permissions.yaml', 'allow: [Bash(npm test:*)]\nask: [mcp__docs__read]\n');
    write(
      homeDir,
      '.trae/permission/global.json',
      JSON.stringify({
        customProfiles: {
          defaultCustomProfile: {
            approval: {
              commandRules: { 'npm test *': { approval: 'deny', execEnv: 'sandbox' } },
            },
          },
        },
      }),
    );
    let result = await runCli('generate --global', projectDir);
    expect(result.exitCode, result.stdout + result.stderr).toBe(0);
    const hooks = JSON.parse(readFileSync(join(homeDir, '.trae/hooks.json'), 'utf8'));
    expect(hooks.hooks.PostToolUse).toEqual([
      { matcher: 'Write', hooks: [{ type: 'command', command: 'echo fixture' }] },
    ]);
    const permissions = JSON.parse(
      readFileSync(join(homeDir, '.trae/permission/global.json'), 'utf8'),
    );
    const approval = permissions.customProfiles.defaultCustomProfile.approval;
    expect(approval.commandRules).toEqual({
      'npm test *': { approval: 'deny', execEnv: 'sandbox' },
    });
    expect(approval.mcpRules).toEqual({ docs__read: { approval: 'ask' } });
    rmSync(canonicalDir, { recursive: true, force: true });
    result = await runCli('import --global --from trae', projectDir);
    expect(result.exitCode, result.stdout + result.stderr).toBe(0);
    expect(yamlParse(readFileSync(join(canonicalDir, 'permissions.yaml'), 'utf8')).ask).toEqual([
      'mcp__docs__read',
    ]);
    expect(yamlParse(readFileSync(join(canonicalDir, 'hooks.yaml'), 'utf8'))).toEqual({
      PostToolUse: [{ matcher: 'Write', type: 'command', command: 'echo fixture' }],
    });
  });
  it('uses native Goose agent discovery and does not advertise retired ignores', async () => {
    const { homeDir, canonicalDir, projectDir } = env;
    write(
      canonicalDir,
      'agentsmesh.yaml',
      'version: 1\ntargets: [goose]\nfeatures: [agents,ignore]\n',
    );
    write(
      canonicalDir,
      'agents/reviewer.md',
      '---\ndescription: Code reviewer\nmodel: gpt-5.5\n---\nReview the diff.\n',
    );
    write(canonicalDir, 'ignore', '.env\n');
    const shadow = '---\nname: reviewer\n---\nLower-priority native alias.\n';
    write(homeDir, '.agents/agents/shadow.md', shadow);
    const generated = await runCli('generate --global', projectDir);
    expect(generated.exitCode, generated.stdout + generated.stderr).toBe(0);
    const output = readFileSync(join(homeDir, '.goose/agents/reviewer.md'), 'utf8');
    expect(parseFrontmatter(output).frontmatter).toEqual({
      name: 'reviewer',
      description: 'Code reviewer',
      model: 'gpt-5.5',
    });
    expect(existsSync(join(homeDir, '.config/goose/.gooseignore'))).toBe(false);
    expect(readFileSync(join(homeDir, '.agents/agents/shadow.md'), 'utf8')).toBe(shadow);
    rmSync(canonicalDir, { recursive: true, force: true });
    const imported = await runCli('import --global --from goose', projectDir);
    expect(imported.exitCode, imported.stdout + imported.stderr).toBe(0);
    expect(filesUnder(join(canonicalDir, 'agents'))).toEqual(['reviewer.md']);
    const reviewer = parseFrontmatter(
      readFileSync(join(canonicalDir, 'agents/reviewer.md'), 'utf8'),
    );
    expect(reviewer.body.trim()).toBe('Review the diff.');
    expect(reviewer.frontmatter).toEqual({
      name: 'reviewer',
      description: 'Code reviewer',
      model: 'gpt-5.5',
      tools: [],
    });
  });
  it('wires Aider home rules from any working directory and revokes only its own reference', async () => {
    const { homeDir, canonicalDir, projectDir } = env;
    write(canonicalDir, 'agentsmesh.yaml', 'version: 1\ntargets: [aider]\nfeatures: [rules]\n');
    write(canonicalDir, 'rules/_root.md', '---\nroot: true\n---\nUse the fixture style.\n');
    write(homeDir, '.aider.conf.yml', 'model: fixture-model\nread:\n  - notes.md # keep\n');
    let result = await runCli('generate --global', projectDir);
    expect(result.exitCode, result.stdout + result.stderr).toBe(0);
    const config = readFileSync(join(homeDir, '.aider.conf.yml'), 'utf8');
    expect(yamlParse(config).read).toEqual(['notes.md', '~/CONVENTIONS.md']);
    expect(config).toContain('# keep');
    expect(readFileSync(join(homeDir, 'CONVENTIONS.md'), 'utf8').trim()).toBe(
      appendAgentsmeshRootInstructionParagraph('Use the fixture style.').trim(),
    );
    write(canonicalDir, 'agentsmesh.yaml', 'version: 1\ntargets: [aider]\nfeatures: [ignore]\n');
    result = await runCli('generate --global', projectDir);
    expect(result.exitCode, result.stdout + result.stderr).toBe(0);
    const revoked = readFileSync(join(homeDir, '.aider.conf.yml'), 'utf8');
    expect(yamlParse(revoked)).toEqual({ model: 'fixture-model', read: ['notes.md'] });
    expect(revoked).toContain('# keep');
  });

  it('round-trips the current Rovo permissions without relaxing native rules', async () => {
    const { homeDir, canonicalDir, projectDir } = env;
    write(
      canonicalDir,
      'agentsmesh.yaml',
      'version: 1\ntargets: [rovodev]\nfeatures: [permissions]\n',
    );
    write(
      canonicalDir,
      'permissions.yaml',
      'allow: [Read, Bash(git status)]\ndeny: ["Bash(git push:*)"]\n',
    );
    write(
      homeDir,
      '.rovodev/config.yml',
      'toolPermissions:\n  allowedExternalPaths: ["/var/fixture"]\n  tools:\n    open_files: deny\n',
    );
    let result = await runCli('generate --global', projectDir);
    expect(result.exitCode, result.stdout + result.stderr).toBe(0);
    const native = yamlParse(readFileSync(join(homeDir, '.rovodev/config.yml'), 'utf8'));
    expect(native.toolPermissions).toMatchObject({
      allowedExternalPaths: ['/var/fixture'],
      tools: { open_files: 'deny' },
      bash: {
        commands: [
          { command: String.raw`^git push(?:\s+.*)?$`, permission: 'deny' },
          { command: '^git status$', permission: 'allow' },
        ],
      },
    });
    rmSync(canonicalDir, { recursive: true, force: true });
    result = await runCli('import --global --from rovodev', projectDir);
    expect(result.exitCode, result.stdout + result.stderr).toBe(0);
    const imported = yamlParse(readFileSync(join(canonicalDir, 'permissions.yaml'), 'utf8'));
    expect(imported.allow).toEqual(['Bash(git status)']);
    expect(imported.deny).toEqual(['Read', 'Bash(git push:*)']);
  });
  it('updates native OpenCode V2 MCP without removing authored ordered policies', async () => {
    const { homeDir, canonicalDir, projectDir } = env;
    write(
      canonicalDir,
      'agentsmesh.yaml',
      'version: 1\ntargets: [opencode]\nfeatures: [mcp,permissions]\n',
    );
    write(canonicalDir, 'permissions.yaml', 'allow: [Read]\n');
    write(
      canonicalDir,
      'mcp.json',
      '{"mcpServers":{"disabled":{"type":"url","url":"https://new.example.test"},"local":{"type":"stdio","command":"node","args":["server.js"]}}}',
    );
    write(
      homeDir,
      '.config/opencode/opencode.jsonc',
      `{
      // Keep user policy
      "permissions": [{"action":"shell","resource":"git push *","effect":"deny"}],
      "mcp": {"servers": {"disabled":{"type":"remote","disabled":true,"oauth":false,"url":"https://old.example.test"}}},
    }`,
    );
    let result = await runCli('generate --global', projectDir);
    expect(result.exitCode, result.stdout + result.stderr).toBe(0);
    expect(existsSync(join(homeDir, '.config/opencode/opencode.json'))).toBe(false);
    const generated = readFileSync(join(homeDir, '.config/opencode/opencode.jsonc'), 'utf8');
    expect(generated).toContain('// Keep user policy');
    expect(parseJsoncObject(generated)).toEqual({
      permissions: [{ action: 'shell', resource: 'git push *', effect: 'deny' }],
      mcp: {
        servers: {
          disabled: {
            type: 'remote',
            disabled: true,
            oauth: false,
            url: 'https://new.example.test',
          },
          local: { type: 'local', command: ['node', 'server.js'] },
        },
      },
    });
    rmSync(canonicalDir, { recursive: true, force: true });
    result = await runCli('import --global --from opencode', projectDir);
    expect(result.exitCode, result.stdout + result.stderr).toBe(0);
    const canonical = JSON.parse(readFileSync(join(canonicalDir, 'mcp.json'), 'utf8'));
    expect(canonical.mcpServers).toEqual({
      local: { type: 'stdio', command: 'node', args: ['server.js'], env: {} },
    });
  });

  it('updates one existing nested OpenCode config and preserves both when layers conflict', async () => {
    const { projectDir } = env;
    write(
      projectDir,
      'agentsmesh.yaml',
      'version: 1\ntargets: [opencode]\nfeatures: [rules,mcp]\n',
    );
    write(
      projectDir,
      '.agentsmesh/rules/testing.md',
      '---\ndescription: Tests\n---\nWrite tests\n',
    );
    write(
      projectDir,
      '.agentsmesh/mcp.json',
      '{"mcpServers":{"docs":{"type":"url","url":"https://docs.example.test"}}}',
    );
    const relative = '.opencode/opencode.jsonc';
    const nested = join(projectDir, relative);
    write(
      projectDir,
      relative,
      `{
      // Keep this layer
      "instructions": [
        // Keep this note too
        "docs/local.md",
      ],
      "mcp": { "servers": {} },
    }`,
    );
    let result = await runCli('generate', projectDir);
    expect(result.exitCode, result.stdout + result.stderr).toBe(0);
    expect(existsSync(join(projectDir, 'opencode.json'))).toBe(false);
    const before = readFileSync(nested, 'utf8');
    expect(before).toContain('// Keep this layer');
    expect(before).toContain('// Keep this note too');
    expect(parseJsoncObject(before)).toEqual({
      instructions: ['docs/local.md', '.opencode/rules/*.md'],
      mcp: { servers: { docs: { type: 'remote', url: 'https://docs.example.test' } } },
    });
    write(projectDir, 'opencode.json', '{"theme":"user-owned"}');
    write(
      projectDir,
      '.agentsmesh/mcp.json',
      '{"mcpServers":{"docs":{"type":"url","url":"https://other.example.test"}}}',
    );
    result = await runCli('generate', projectDir);
    expect(result.exitCode, result.stdout + result.stderr).toBe(0);
    expect(readFileSync(nested, 'utf8')).toBe(before);
    expect(readFileSync(join(projectDir, 'opencode.json'), 'utf8')).toBe('{"theme":"user-owned"}');
  });
});
