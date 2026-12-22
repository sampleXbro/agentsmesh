/**
 * Cline generator tests.
 */

import { describe, it, expect } from 'vitest';
import {
  generateRules,
  generateIgnore,
  generateMcp,
  generateAgents,
  generateSkills,
  generateCommands,
  generateHooks,
  generatePermissions,
} from '../../../../src/targets/cline/generator.js';
import type { CanonicalFiles } from '../../../../src/core/types.js';
import { parseFrontmatter } from '../../../../src/utils/text/markdown.js';
import {
  CLINE_RULES_DIR,
  CLINE_IGNORE,
  CLINE_SKILLS_DIR,
  CLINE_WORKFLOWS_DIR,
} from '../../../../src/targets/cline/constants.js';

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

describe('generateRules (cline)', () => {
  it('generates AGENTS.md from root rule', () => {
    const canonical = makeCanonical({
      rules: [
        {
          source: '/proj/.agentsmesh/rules/_root.md',
          root: true,
          targets: [],
          description: 'Project rules',
          globs: [],
          body: '# Rules\n- Use TypeScript\n',
        },
      ],
    });
    const results = generateRules(canonical);
    const agentsMd = results.find((r) => r.path === 'AGENTS.md');
    expect(agentsMd).toBeDefined();
    expect(agentsMd!.content).toContain('# Rules');
    expect(agentsMd!.content).toContain('- Use TypeScript');
    expect(agentsMd!.content).not.toContain('## AgentsMesh Generation Contract');
    expect(results.find((r) => r.path === `${CLINE_RULES_DIR}/_root.md`)).toBeUndefined();
  });

  it('generates .cline/rules/*.md for non-root rules with paths frontmatter', () => {
    const canonical = makeCanonical({
      rules: [
        {
          source: '/proj/.agentsmesh/rules/_root.md',
          root: true,
          targets: [],
          description: '',
          globs: [],
          body: 'Root',
        },
        {
          source: '/proj/.agentsmesh/rules/typescript.md',
          root: false,
          targets: [],
          description: 'TS rules',
          globs: ['src/**/*.ts'],
          body: 'Use strict TS.',
        },
      ],
    });
    const results = generateRules(canonical);
    const perRule = results.find((r) => r.path === `${CLINE_RULES_DIR}/typescript.md`);
    expect(perRule).toBeDefined();
    expect(perRule?.content).toContain('description: TS rules');
    expect(perRule?.content).toContain('paths:');
    expect(perRule?.content).not.toContain('globs:');
    expect(perRule?.content).toContain('Use strict TS.');
  });

  it('skips non-root rules when targets excludes cline', () => {
    const canonical = makeCanonical({
      rules: [
        {
          source: '/proj/.agentsmesh/rules/_root.md',
          root: true,
          targets: [],
          description: '',
          globs: [],
          body: 'Root',
        },
        {
          source: '/proj/.agentsmesh/rules/cursor-only.md',
          root: false,
          targets: ['cursor'],
          description: '',
          globs: [],
          body: 'Cursor only',
        },
      ],
    });
    const results = generateRules(canonical);
    expect(results.some((r) => r.path.includes('cursor-only'))).toBe(false);
  });

  it('returns empty when no root rule and no non-root for cline', () => {
    const canonical = makeCanonical({
      rules: [
        {
          source: '/proj/.agentsmesh/rules/cursor-only.md',
          root: false,
          targets: ['cursor'],
          description: '',
          globs: [],
          body: 'Cursor only',
        },
      ],
    });
    const results = generateRules(canonical);
    expect(results).toEqual([]);
  });

  it('outputs empty string for root rule with empty body (covers root.body.trim() ? branch)', () => {
    const canonical = makeCanonical({
      rules: [
        {
          source: '/proj/.agentsmesh/rules/_root.md',
          root: true,
          targets: [],
          description: '',
          globs: [],
          body: '',
        },
      ],
    });
    const results = generateRules(canonical);
    const agentsMd = results.find((r) => r.path === 'AGENTS.md');
    expect(agentsMd?.content).toBe('');
  });

  it('outputs plain body for non-root rule when no frontmatter fields', () => {
    const canonical = makeCanonical({
      rules: [
        {
          source: '/proj/.agentsmesh/rules/simple.md',
          root: false,
          targets: [],
          description: '',
          globs: [],
          body: 'Plain content only.',
        },
      ],
    });
    const results = generateRules(canonical);
    const simple = results.find((r) => r.path === `${CLINE_RULES_DIR}/simple.md`);
    expect(simple?.content).toBe('Plain content only.');
  });
});

describe('generateIgnore (cline)', () => {
  it('generates .clineignore when ignore patterns present', () => {
    const canonical = makeCanonical({ ignore: ['node_modules/', 'dist/', '*.log'] });
    const results = generateIgnore(canonical);
    expect(results.length).toBe(1);
    expect(results[0]!.path).toBe(CLINE_IGNORE);
    expect(results[0]!.content).toContain('node_modules/');
    expect(results[0]!.content).toContain('dist/');
  });

  it('returns empty when no ignore patterns', () => {
    expect(generateIgnore(makeCanonical({ ignore: [] }))).toEqual([]);
    expect(generateIgnore(makeCanonical())).toEqual([]);
  });

  it('returns empty for global scope (no documented global .clineignore surface)', () => {
    const canonical = makeCanonical({ ignore: ['node_modules/'] });
    expect(generateIgnore(canonical, { capability: { level: 'none' }, scope: 'global' })).toEqual(
      [],
    );
  });
});

describe('generateMcp (cline)', () => {
  const globalContext = { capability: { level: 'native' as const }, scope: 'global' as const };
  const mcp = {
    mcpServers: {
      fs: {
        type: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-filesystem', '.'],
        env: { ROOT: '/data' },
        description: 'Local files',
      },
      docs: {
        type: 'url',
        url: 'https://mcp.example.com/mcp',
        headers: { Authorization: 'Bearer ${TOKEN}' },
        env: {},
        description: 'Product docs',
      },
      events: { type: 'sse', url: 'https://mcp.example.com/sse', headers: {}, env: {} },
    },
  };

  it('writes the global settings file with the transport names and descriptions Cline takes', () => {
    const results = generateMcp(makeCanonical({ mcp }), globalContext);
    expect(results.map(({ path }) => path)).toEqual([
      '.cline/data/settings/cline_mcp_settings.json',
    ]);
    expect(JSON.parse(results[0]!.content)).toEqual({
      mcpServers: {
        fs: mcp.mcpServers.fs,
        docs: {
          type: 'streamableHttp',
          url: 'https://mcp.example.com/mcp',
          headers: { Authorization: 'Bearer ${TOKEN}' },
          description: 'Product docs',
        },
        events: { type: 'sse', url: 'https://mcp.example.com/sse', headers: {} },
      },
    });
  });

  it('writes nothing in project scope, which Cline does not read', () => {
    const projectContext = { capability: { level: 'none' as const }, scope: 'project' as const };
    expect(generateMcp(makeCanonical({ mcp }), projectContext)).toEqual([]);
    expect(generateMcp(makeCanonical({ mcp }))).toEqual([]);
  });

  it('returns empty when there are no servers', () => {
    expect(generateMcp(makeCanonical(), globalContext)).toEqual([]);
    expect(generateMcp(makeCanonical({ mcp: { mcpServers: {} } }), globalContext)).toEqual([]);
  });
});

describe('generateSkills (cline)', () => {
  it('generates .cline/skills/*/SKILL.md from canonical skills', () => {
    const canonical = makeCanonical({
      skills: [
        {
          source: '/proj/.agentsmesh/skills/review/SKILL.md',
          name: 'review',
          description: 'Code review skill',
          body: 'Review code thoroughly.',
          supportingFiles: [],
        },
      ],
    });
    const results = generateSkills(canonical);
    expect(results.length).toBe(1);
    expect(results[0]!.path).toBe(`${CLINE_SKILLS_DIR}/review/SKILL.md`);
    expect(results[0]!.content).toContain('name: review');
    expect(results[0]!.content).toContain('description: Code review skill');
    expect(results[0]!.content).toContain('Review code thoroughly.');
  });

  it('includes supporting files', () => {
    const canonical = makeCanonical({
      skills: [
        {
          source: '',
          name: 'my-skill',
          description: '',
          body: 'Body',
          supportingFiles: [
            { relativePath: 'template.ts', absolutePath: '', content: '// template' },
          ],
        },
      ],
    });
    const results = generateSkills(canonical);
    expect(results.length).toBe(2);
    expect(results.some((r) => r.path.endsWith('SKILL.md'))).toBe(true);
    const template = results.find((r) => r.path.includes('template.ts'));
    expect(template?.content).toBe('// template');
  });

  it('returns empty when no skills', () => {
    expect(generateSkills(makeCanonical())).toEqual([]);
  });

  it('generates skill frontmatter when body is empty', () => {
    const canonical = makeCanonical({
      skills: [
        {
          source: '/proj/.agentsmesh/skills/empty/SKILL.md',
          name: 'empty',
          description: '',
          body: '',
          supportingFiles: [],
        },
      ],
    });
    const results = generateSkills(canonical);
    expect(results).toHaveLength(1);
    expect(results[0]!.content).toContain('name: empty');
    expect(results[0]!.content).not.toContain('description:');
  });
});

describe('generateAgents (cline)', () => {
  it('generates one native YAML-frontmatter file per agent', () => {
    const canonical = makeCanonical({
      agents: [
        {
          source: '/proj/.agentsmesh/agents/reviewer.md',
          name: 'reviewer',
          description: 'Review specialist',
          tools: ['Read', 'Grep'],
          disallowedTools: ['Bash(rm -rf *)'],
          model: 'sonnet',
          permissionMode: 'ask',
          maxTurns: 9,
          mcpServers: ['context7'],
          hooks: {},
          skills: ['post-feature-qa'],
          memory: 'notes/reviewer.md',
          body: 'Review risky changes first.',
        },
        {
          source: '/proj/.agentsmesh/agents/researcher.md',
          name: 'researcher',
          description: '',
          tools: [],
          disallowedTools: [],
          model: '',
          permissionMode: '',
          maxTurns: 0,
          mcpServers: [],
          hooks: {},
          skills: [],
          memory: '',
          body: 'Research first.',
        },
      ],
    });

    const results = generateAgents(canonical);

    expect(results.map((result) => result.path)).toEqual([
      '.cline/agents/reviewer.yaml',
      '.cline/agents/researcher.yaml',
    ]);
    expect(parseFrontmatter(results[0]!.content)).toEqual({
      frontmatter: {
        name: 'reviewer',
        description: 'Review specialist',
        'x-agentsmesh-model': 'sonnet',
        tools: ['read_files', 'search_codebase'],
        'x-agentsmesh-disallowed-tools': ['Bash(rm -rf *)'],
        'x-agentsmesh-permission-mode': 'ask',
        maxIterations: 9,
        'x-agentsmesh-mcp-servers': ['context7'],
        skills: ['post-feature-qa'],
        'x-agentsmesh-memory': 'notes/reviewer.md',
      },
      body: 'Review risky changes first.',
    });
    expect(parseFrontmatter(results[1]!.content)).toEqual({
      frontmatter: { name: 'researcher', description: 'researcher' },
      body: 'Research first.',
    });
  });

  it('omits undefined/empty optional fields from YAML entries', () => {
    const canonical = makeCanonical({
      agents: [
        {
          source: '/proj/.agentsmesh/agents/simple.md',
          name: 'simple',
          description: '',
          tools: [],
          disallowedTools: [],
          model: '',
          permissionMode: '',
          maxTurns: 0,
          mcpServers: [],
          hooks: {},
          skills: [],
          memory: '',
          body: 'Keep it simple.',
        },
      ],
    });
    expect(generateAgents(canonical)).toEqual([
      {
        path: '.cline/agents/simple.yaml',
        content: '---\nname: simple\ndescription: simple\n---\n\nKeep it simple.',
      },
    ]);
  });

  function toolFields(tools: string[]): Record<string, unknown> {
    const agent = {
      source: '/proj/.agentsmesh/agents/reviewer.md',
      name: 'reviewer',
      description: 'Review',
      tools,
      disallowedTools: [],
      model: '',
      permissionMode: '',
      maxTurns: 0,
      mcpServers: [],
      hooks: {},
      skills: [],
      memory: '',
      body: 'Review.',
    };
    const results = generateAgents(makeCanonical({ agents: [agent] }));
    expect(results).toHaveLength(1);
    const { name, description, ...fields } = parseFrontmatter(results[0]!.content).frontmatter;
    expect([name, description]).toEqual(['reviewer', 'Review']);
    return fields;
  }

  it('keeps the canonical names when the Cline ids do not map back to the same list', () => {
    expect(toolFields(['Read', 'Edit', 'Glob'])).toEqual({
      tools: ['read_files', 'editor', 'apply_patch'],
      'x-agentsmesh-tools': ['Read', 'Edit', 'Glob'],
    });
    expect(toolFields(['Edit', 'Write'])).toEqual({ tools: ['editor', 'apply_patch'] });
  });

  // Without the key Cline gives the agent every tool.
  it('writes an empty tool list when Cline has none of the tools', () => {
    expect(toolFields(['Glob', 'Bash(git *)'])).toEqual({
      tools: [],
      'x-agentsmesh-tools': ['Glob', 'Bash(git *)'],
    });
    expect(toolFields([])).toEqual({});
  });

  it('returns empty when no agents', () => {
    expect(generateAgents(makeCanonical())).toEqual([]);
  });

  it('returns native agent files for the global layout', () => {
    const canonical = makeCanonical({
      agents: [
        {
          source: '/proj/.agentsmesh/agents/reviewer.md',
          name: 'reviewer',
          description: '',
          tools: [],
          disallowedTools: [],
          model: '',
          permissionMode: '',
          maxTurns: 0,
          mcpServers: [],
          hooks: {},
          skills: [],
          memory: '',
          body: 'Body.',
        },
      ],
    });
    expect(generateAgents(canonical)[0]?.path).toBe('.cline/agents/reviewer.yaml');
  });
});

describe('generateCommands (cline)', () => {
  it('generates markdown with description as intro paragraph when description present', () => {
    const canonical = makeCanonical({
      commands: [
        {
          source: '/p/.agentsmesh/commands/deploy.md',
          name: 'deploy',
          description: 'Deploy workflow',
          allowedTools: [],
          body: 'Run deploy steps.',
        },
      ],
    });
    const results = generateCommands(canonical);
    expect(results.length).toBe(1);
    expect(results[0]!.path).toBe(`${CLINE_WORKFLOWS_DIR}/deploy.md`);
    expect(results[0]!.content).toBe('Deploy workflow\n\nRun deploy steps.');
  });

  it('omits description intro paragraph when description is empty', () => {
    const canonical = makeCanonical({
      commands: [
        {
          source: '/p/.agentsmesh/commands/deploy.md',
          name: 'deploy',
          description: '',
          allowedTools: [],
          body: 'Run deploy steps.',
        },
      ],
    });
    const results = generateCommands(canonical);
    expect(results[0]!.content).toBe('Run deploy steps.');
  });

  it('returns only description when body is empty', () => {
    const canonical = makeCanonical({
      commands: [
        {
          source: '/p/.agentsmesh/commands/empty.md',
          name: 'empty',
          description: 'Describe only',
          allowedTools: [],
          body: '',
        },
      ],
    });
    const results = generateCommands(canonical);
    expect(results[0]!.content).toBe('Describe only');
  });

  it('returns empty string when both description and body are empty', () => {
    const canonical = makeCanonical({
      commands: [
        {
          source: '/p/.agentsmesh/commands/empty.md',
          name: 'empty',
          description: '',
          allowedTools: [],
          body: '',
        },
      ],
    });
    const results = generateCommands(canonical);
    expect(results[0]!.content).toBe('');
  });

  it('returns empty when no commands', () => {
    expect(generateCommands(makeCanonical())).toEqual([]);
  });
});

describe('generatePermissions (cline)', () => {
  it('always returns empty (partial: no writable permissions file in either scope)', () => {
    expect(generatePermissions(makeCanonical())).toEqual([]);
    expect(
      generatePermissions(
        makeCanonical({ permissions: { allow: ['Bash(git *)'], deny: [], ask: [] } }),
      ),
    ).toEqual([]);
  });
});

describe('generateHooks (cline)', () => {
  const MARKER = '// agentsmesh-hook-v2: ';

  /** Paths with the hooks each file runs, read from its first line. */
  function dispatchers(canonical: CanonicalFiles): Array<[string, unknown]> {
    return generateHooks(canonical).map(({ path, content }) => {
      const [firstLine = ''] = content.split('\n');
      expect(firstLine.slice(0, MARKER.length)).toBe(MARKER);
      return [path, JSON.parse(firstLine.slice(MARKER.length))];
    });
  }

  it('returns empty when hooks is null', () => {
    expect(generateHooks(makeCanonical({ hooks: null }))).toEqual([]);
  });

  it('returns empty when hooks object is empty', () => {
    expect(generateHooks(makeCanonical({ hooks: {} }))).toEqual([]);
  });

  it('returns empty when all entries have empty commands', () => {
    const canonical = makeCanonical({
      hooks: {
        PostToolUse: [{ matcher: 'Write', command: '' }],
      },
    });
    expect(generateHooks(canonical)).toEqual([]);
  });

  it('uses the exact event basename for a single command', () => {
    const canonical = makeCanonical({
      hooks: {
        PostToolUse: [{ matcher: 'Write|Edit', command: 'prettier --write $FILE_PATH' }],
      },
    });
    expect(dispatchers(canonical)).toEqual([
      [
        '.cline/hooks/PostToolUse.cjs',
        { event: 'PostToolUse', entries: canonical.hooks!.PostToolUse },
      ],
    ]);
  });

  it('bundles multiple entries in one dispatcher', () => {
    const canonical = makeCanonical({
      hooks: {
        PostToolUse: [
          { matcher: 'Write', command: 'prettier --write $FILE_PATH' },
          { matcher: 'Edit', command: 'eslint --fix $FILE_PATH' },
        ],
      },
    });
    expect(dispatchers(canonical)).toEqual([
      [
        '.cline/hooks/PostToolUse.cjs',
        { event: 'PostToolUse', entries: canonical.hooks!.PostToolUse },
      ],
    ]);
  });

  it('generates scripts for multiple events', () => {
    const canonical = makeCanonical({
      hooks: {
        PostToolUse: [{ matcher: 'Write|Edit', command: 'prettier --write $FILE_PATH' }],
        PreToolUse: [{ matcher: 'Bash', command: './scripts/validate.sh' }],
      },
    });
    expect(dispatchers(canonical)).toEqual([
      [
        '.cline/hooks/PostToolUse.cjs',
        { event: 'PostToolUse', entries: canonical.hooks!.PostToolUse },
      ],
      [
        '.cline/hooks/PreToolUse.cjs',
        { event: 'PreToolUse', entries: canonical.hooks!.PreToolUse },
      ],
    ]);
  });

  it('skips entries with whitespace-only commands', () => {
    const canonical = makeCanonical({
      hooks: {
        PostToolUse: [
          { matcher: 'Write', command: '   ' },
          { matcher: 'Edit', command: 'prettier --write $FILE_PATH' },
        ],
      },
    });
    expect(dispatchers(canonical)).toEqual([
      [
        '.cline/hooks/PostToolUse.cjs',
        {
          event: 'PostToolUse',
          entries: [{ matcher: 'Edit', command: 'prettier --write $FILE_PATH' }],
        },
      ],
    ]);
  });
});
