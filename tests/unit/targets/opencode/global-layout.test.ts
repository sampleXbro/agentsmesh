import { afterAll, describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  getBuiltinTargetDefinition,
  getTargetCapabilities,
  getTargetLayout,
} from '../../../../src/targets/catalog/builtin-targets.js';
import { generate } from '../../../../src/core/generate/engine.js';
import type { ValidatedConfig } from '../../../../src/config/core/schema.js';
import type { CanonicalFiles } from '../../../../src/core/types.js';
import {
  OPENCODE_ROOT_RULE,
  OPENCODE_CONFIG_FILE,
  OPENCODE_RULES_DIR,
  OPENCODE_COMMANDS_DIR,
  OPENCODE_AGENTS_DIR,
  OPENCODE_SKILLS_DIR,
  OPENCODE_GLOBAL_AGENTS_MD,
  OPENCODE_GLOBAL_RULES_DIR,
  OPENCODE_GLOBAL_COMMANDS_DIR,
  OPENCODE_GLOBAL_AGENTS_DIR,
  OPENCODE_GLOBAL_SKILLS_DIR,
  OPENCODE_GLOBAL_CONFIG_FILE,
} from '../../../../src/targets/opencode/constants.js';

describe('opencode global layout — paths', () => {
  const layout = getTargetLayout('opencode', 'global')!;

  it('resolves rule path to .config/opencode/rules/', () => {
    expect(
      layout.paths.rulePath('typescript', {
        source: 'typescript.md',
        root: false,
        targets: [],
        description: '',
        globs: [],
        body: '',
      }),
    ).toBe(`${OPENCODE_GLOBAL_RULES_DIR}/typescript.md`);
  });

  it('resolves command path to .config/opencode/commands/', () => {
    expect(layout.paths.commandPath('deploy', {} as never)).toBe(
      `${OPENCODE_GLOBAL_COMMANDS_DIR}/deploy.md`,
    );
  });

  it('resolves agent path to .config/opencode/agents/', () => {
    expect(layout.paths.agentPath('reviewer', {} as never)).toBe(
      `${OPENCODE_GLOBAL_AGENTS_DIR}/reviewer.md`,
    );
  });

  it('declares all global managed-output dirs', () => {
    expect(layout.managedOutputs.dirs).toEqual([
      OPENCODE_GLOBAL_RULES_DIR,
      OPENCODE_GLOBAL_COMMANDS_DIR,
      OPENCODE_GLOBAL_AGENTS_DIR,
      OPENCODE_GLOBAL_SKILLS_DIR,
      '.agents/skills',
    ]);
  });

  it('declares all global managed-output files', () => {
    expect(layout.managedOutputs.files).toEqual([OPENCODE_GLOBAL_AGENTS_MD]);
    // OpenCode's own config file: co-owned, never stale-deleted.
    expect(layout.managedOutputs.coOwnedFiles).toEqual([
      OPENCODE_GLOBAL_CONFIG_FILE,
      '.config/opencode/opencode.jsonc',
    ]);
  });
});

describe('opencode global layout — rewriteGeneratedPath', () => {
  const layout = getTargetLayout('opencode', 'global')!;
  const rewrite = layout.rewriteGeneratedPath!;

  it('rewrites AGENTS.md to .config/opencode/AGENTS.md', () => {
    expect(rewrite(OPENCODE_ROOT_RULE)).toBe(OPENCODE_GLOBAL_AGENTS_MD);
  });

  it('rewrites opencode.json to .config/opencode/opencode.json', () => {
    expect(rewrite(OPENCODE_CONFIG_FILE)).toBe(OPENCODE_GLOBAL_CONFIG_FILE);
  });

  it('keeps .config/opencode/rules/ paths unchanged', () => {
    expect(rewrite(`${OPENCODE_RULES_DIR}/typescript.md`)).toBe(
      `${OPENCODE_GLOBAL_RULES_DIR}/typescript.md`,
    );
  });

  it('keeps .config/opencode/commands/ paths unchanged', () => {
    expect(rewrite(`${OPENCODE_COMMANDS_DIR}/deploy.md`)).toBe(
      `${OPENCODE_GLOBAL_COMMANDS_DIR}/deploy.md`,
    );
  });

  it('keeps .config/opencode/agents/ paths unchanged', () => {
    expect(rewrite(`${OPENCODE_AGENTS_DIR}/reviewer.md`)).toBe(
      `${OPENCODE_GLOBAL_AGENTS_DIR}/reviewer.md`,
    );
  });

  it('keeps .config/opencode/skills/ paths unchanged', () => {
    expect(rewrite(`${OPENCODE_SKILLS_DIR}/api-gen/SKILL.md`)).toBe(
      `${OPENCODE_GLOBAL_SKILLS_DIR}/api-gen/SKILL.md`,
    );
  });
});

describe('opencode global layout — mirrorGlobalPath', () => {
  const layout = getTargetLayout('opencode', 'global')!;
  const mirror = layout.mirrorGlobalPath!;

  it('mirrors .config/opencode/skills/ to .agents/skills/', () => {
    expect(mirror(`${OPENCODE_GLOBAL_SKILLS_DIR}/api-gen/SKILL.md`, [])).toBe(
      '.agents/skills/api-gen/SKILL.md',
    );
  });

  it('mirrors nested supporting file under .config/opencode/skills/', () => {
    expect(mirror(`${OPENCODE_GLOBAL_SKILLS_DIR}/api-gen/references/checklist.md`, [])).toBe(
      '.agents/skills/api-gen/references/checklist.md',
    );
  });

  it('does not mirror when codex-cli is active', () => {
    expect(mirror(`${OPENCODE_GLOBAL_SKILLS_DIR}/api-gen/SKILL.md`, ['codex-cli'])).toBeNull();
  });

  it('returns null for AGENTS.md (not mirrored)', () => {
    expect(mirror(OPENCODE_GLOBAL_AGENTS_MD, [])).toBeNull();
  });

  it('returns null for command files (not mirrored)', () => {
    expect(mirror(`${OPENCODE_GLOBAL_COMMANDS_DIR}/deploy.md`, [])).toBeNull();
  });
});

describe('opencode global layout — capabilities', () => {
  it('exposes expected capabilities at global scope', () => {
    expect(getTargetCapabilities('opencode', 'global')).toEqual({
      rules: { level: 'native' },
      additionalRules: { level: 'native' },
      commands: { level: 'native' },
      agents: { level: 'native' },
      skills: { level: 'native' },
      mcp: { level: 'native' },
      hooks: { level: 'partial' },
      ignore: { level: 'embedded' },
      permissions: { level: 'native' },
    });
  });

  it('exposes the same ignore level at project scope', () => {
    expect(getTargetCapabilities('opencode', 'project').ignore).toEqual({ level: 'embedded' });
  });

  it('descriptor.globalSupport.detectionPaths covers all global locations', () => {
    const desc = getBuiltinTargetDefinition('opencode')!;
    const paths = desc.globalSupport?.detectionPaths ?? [];
    expect(paths).toEqual([
      OPENCODE_GLOBAL_AGENTS_MD,
      OPENCODE_GLOBAL_RULES_DIR,
      OPENCODE_GLOBAL_COMMANDS_DIR,
      OPENCODE_GLOBAL_AGENTS_DIR,
      OPENCODE_GLOBAL_SKILLS_DIR,
      OPENCODE_GLOBAL_CONFIG_FILE,
      '.config/opencode/opencode.jsonc',
      OPENCODE_RULES_DIR,
      OPENCODE_COMMANDS_DIR,
      OPENCODE_AGENTS_DIR,
      OPENCODE_SKILLS_DIR,
    ]);
  });
});

describe('opencode global frontmatter preservation', () => {
  const TEST_DIR = mkdtempSync(join(tmpdir(), 'am-opencode-global-fm-'));
  afterAll(() => rmSync(TEST_DIR, { recursive: true, force: true }));

  function makeGlobalConfig(): ValidatedConfig {
    return {
      version: 1,
      targets: ['opencode'],
      features: ['rules', 'skills'],
      extends: [],
      overrides: {},
      collaboration: { strategy: 'merge', lock_features: [] },
    } as ValidatedConfig;
  }

  function makeCanonical(overrides: Partial<CanonicalFiles> = {}): CanonicalFiles {
    return {
      rules: [],
      commands: [],
      agents: [],
      skills: [],
      mcp: null,
      permissions: null,
      hooks: null,
      ignore: [],
      ...overrides,
    };
  }

  it('preserves skill frontmatter in global mode', async () => {
    const results = await generate({
      config: makeGlobalConfig(),
      canonical: makeCanonical({
        skills: [
          {
            source: '/proj/.agentsmesh/skills/debugging/SKILL.md',
            name: 'debugging',
            description: 'Debug workflow',
            body: '# Debugging\n\nReproduce first.',
            supportingFiles: [],
          },
        ],
      }),
      projectRoot: TEST_DIR,
      scope: 'global',
    });

    const content =
      '---\nname: debugging\ndescription: Debug workflow\n---\n\n# Debugging\n\nReproduce first.';
    expect(
      results
        .map(({ target, path, content: text }) => ({ target, path, content: text }))
        .sort((a, b) => a.path.localeCompare(b.path)),
    ).toEqual([
      { target: 'opencode', path: '.agents/skills/debugging/SKILL.md', content },
      { target: 'opencode', path: '.config/opencode/skills/debugging/SKILL.md', content },
    ]);
  });

  it('preserves rule frontmatter in global mode', async () => {
    const results = await generate({
      config: makeGlobalConfig(),
      canonical: makeCanonical({
        rules: [
          {
            source: '/proj/.agentsmesh/rules/ts.md',
            root: false,
            targets: [],
            description: 'TypeScript standards',
            globs: ['src/**/*.ts'],
            body: 'Use strict mode.',
          },
        ],
      }),
      projectRoot: TEST_DIR,
      scope: 'global',
    });

    const rule = results.find(
      (r) => r.target === 'opencode' && r.path === '.config/opencode/rules/ts.md',
    );
    expect(rule).toBeDefined();
    expect(rule!.content).toContain('description: TypeScript standards');
    expect(rule!.content).toContain('src/**/*.ts');
    expect(rule!.content).toContain('Use strict mode.');
  });

  it('preserves MCP configuration in global mode', async () => {
    const results = await generate({
      config: { ...makeGlobalConfig(), features: ['mcp'] } as ValidatedConfig,
      canonical: makeCanonical({
        mcp: {
          mcpServers: {
            'test-server': { type: 'stdio', command: 'npx', args: ['-y', '@test/mcp'], env: {} },
          },
        },
      }),
      projectRoot: TEST_DIR,
      scope: 'global',
    });

    const mcpFile = results.find(
      (r) => r.target === 'opencode' && r.path === OPENCODE_GLOBAL_CONFIG_FILE,
    );
    expect(mcpFile).toBeDefined();
    const parsed = JSON.parse(mcpFile!.content) as Record<string, unknown>;
    expect(parsed).toHaveProperty('mcp');
    const servers = parsed.mcp as Record<string, unknown>;
    expect(servers).toHaveProperty('test-server');
    const server = servers['test-server'] as Record<string, unknown>;
    expect(server.type).toBe('local');
    expect(server.command).toEqual(['npx', '-y', '@test/mcp']);
  });

  it('merges MCP and permissions into global opencode.json', async () => {
    const results = await generate({
      config: { ...makeGlobalConfig(), features: ['mcp', 'permissions'] } as ValidatedConfig,
      canonical: makeCanonical({
        mcp: {
          mcpServers: {
            'test-server': { type: 'stdio', command: 'npx', args: ['-y', '@test/mcp'], env: {} },
          },
        },
        permissions: { allow: ['read'], ask: ['bash'], deny: ['edit'] },
      }),
      projectRoot: TEST_DIR,
      scope: 'global',
    });

    const configs = results.filter(
      (result) => result.target === 'opencode' && result.path === OPENCODE_GLOBAL_CONFIG_FILE,
    );
    expect(configs).toHaveLength(1);
    expect(JSON.parse(configs[0]!.content)).toEqual({
      mcp: {
        'test-server': {
          type: 'local',
          command: ['npx', '-y', '@test/mcp'],
        },
      },
      permission: {
        read: 'allow',
        bash: 'ask',
        edit: 'deny',
      },
    });
  });

  it('declares an absolute ~/-prefixed instructions glob in global opencode.json when rules enabled', async () => {
    const results = await generate({
      config: { ...makeGlobalConfig(), features: ['rules', 'mcp'] } as ValidatedConfig,
      canonical: makeCanonical({
        rules: [
          {
            source: '/proj/.agentsmesh/rules/ts.md',
            root: false,
            targets: [],
            description: '',
            globs: [],
            body: 'Use strict mode.',
          },
        ],
        mcp: {
          mcpServers: {
            'test-server': { type: 'stdio', command: 'npx', args: ['-y', '@test/mcp'], env: {} },
          },
        },
      }),
      projectRoot: TEST_DIR,
      scope: 'global',
    });

    const configs = results.filter(
      (result) => result.target === 'opencode' && result.path === OPENCODE_GLOBAL_CONFIG_FILE,
    );
    expect(configs).toHaveLength(1);
    const parsed = JSON.parse(configs[0]!.content) as Record<string, unknown>;
    expect(parsed.instructions).toEqual(['~/.config/opencode/rules/*.md']);
    expect(parsed.mcp).toBeDefined();
  });

  it('writes a permission object (not tools/disallowedTools) for global agents', async () => {
    const results = await generate({
      config: { ...makeGlobalConfig(), features: ['agents'] } as ValidatedConfig,
      canonical: makeCanonical({
        agents: [
          {
            source: '/proj/.agentsmesh/agents/locked.md',
            name: 'locked',
            description: 'Locked-down agent',
            tools: ['Read'],
            disallowedTools: ['Bash'],
            model: '',
            permissionMode: '',
            maxTurns: 0,
            mcpServers: [],
            hooks: {},
            skills: [],
            memory: '',
            body: 'Restricted.',
          },
        ],
      }),
      projectRoot: TEST_DIR,
      scope: 'global',
    });

    const agent = results.find(
      (r) => r.target === 'opencode' && r.path === '.config/opencode/agents/locked.md',
    );
    expect(agent).toBeDefined();
    expect(agent!.content).toContain('permission:');
    expect(agent!.content).not.toContain('tools:');
    expect(agent!.content).not.toContain('disallowedTools:');
  });
});
