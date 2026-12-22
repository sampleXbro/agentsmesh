import { describe, it, expect } from 'vitest';
import { parse as yamlParse } from 'yaml';
import type {
  CanonicalAgent,
  CanonicalCommand,
  CanonicalFiles,
} from '../../../../src/core/types.js';
import {
  generateSkills,
  generateCommands,
  generateAgents,
  generateMcp,
} from '../../../../src/targets/rovodev/generator.js';
import {
  ROVODEV_SKILLS_DIR,
  ROVODEV_COMMANDS_DIR,
  ROVODEV_PROMPTS_FILE,
  ROVODEV_GLOBAL_MCP_FILE,
} from '../../../../src/targets/rovodev/constants.js';
import { parseFrontmatter } from '../../../../src/utils/text/markdown.js';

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

describe('generateSkills (rovodev)', () => {
  it('generates skills to .rovodev/skills/', () => {
    const results = generateSkills(
      makeCanonical({
        skills: [
          {
            name: 'debugging',
            source: '/proj/.agentsmesh/skills/debugging/SKILL.md',
            description: 'Debug workflow',
            body: '# Debugging\n\nReproduce first.',
            supportingFiles: [
              {
                relativePath: 'references/checklist.md',
                content: '# Checklist\n\n- Reproduce issue',
              },
            ],
          },
        ],
      }),
    );

    expect(results.map(({ path }) => path)).toEqual([
      `${ROVODEV_SKILLS_DIR}/debugging/SKILL.md`,
      `${ROVODEV_SKILLS_DIR}/debugging/references/checklist.md`,
    ]);
    expect(parseFrontmatter(results[0]!.content)).toEqual({
      frontmatter: { name: 'debugging', description: 'Debug workflow' },
      body: '# Debugging\n\nReproduce first.',
    });
    expect(results[1]!.content).toBe('# Checklist\n\n- Reproduce issue');
  });

  it('returns empty when no skills exist', () => {
    expect(generateSkills(makeCanonical())).toEqual([]);
  });
});

describe('generateCommands (rovodev)', () => {
  const command = (name: string, description: string, body: string): CanonicalCommand => ({
    name,
    source: `/proj/.agentsmesh/commands/${name}.md`,
    description,
    body,
    allowedTools: [],
  });
  const contentsOf = (commands: CanonicalCommand[]): Record<string, unknown> =>
    Object.fromEntries(
      generateCommands(makeCanonical({ commands })).map(({ path, content }) => [
        path,
        path === ROVODEV_PROMPTS_FILE ? yamlParse(content) : content,
      ]),
    );

  it('generates a prompts.yml manifest entry plus a commands/<name>.md content file', () => {
    const review = command('review', 'Review code changes', 'Run code review.');
    // Content files carry no frontmatter: Rovo Dev sends them verbatim as prompt text.
    expect(contentsOf([{ ...review, allowedTools: ['Bash', 'Read'] }])).toEqual({
      [ROVODEV_PROMPTS_FILE]: {
        prompts: [
          {
            name: 'review',
            description: 'Review code changes',
            content_file: 'commands/review.md',
          },
        ],
      },
      [`${ROVODEV_COMMANDS_DIR}/review.md`]: 'Run code review.\n',
    });
  });

  it('generates one manifest entry + content file per command, in order', () => {
    const commands = [
      command('review', 'Review', 'Do review.'),
      command('deploy', 'Deploy', 'Do deploy.'),
    ];
    expect(generateCommands(makeCanonical({ commands }))).toHaveLength(3);
    expect(contentsOf(commands)).toEqual({
      [ROVODEV_PROMPTS_FILE]: {
        prompts: [
          { name: 'review', description: 'Review', content_file: 'commands/review.md' },
          { name: 'deploy', description: 'Deploy', content_file: 'commands/deploy.md' },
        ],
      },
      [`${ROVODEV_COMMANDS_DIR}/review.md`]: 'Do review.\n',
      [`${ROVODEV_COMMANDS_DIR}/deploy.md`]: 'Do deploy.\n',
    });
  });

  it('returns empty when no commands', () => {
    expect(generateCommands(makeCanonical())).toEqual([]);
  });

  it('writes an empty content file for a command with a blank body', () => {
    const contents = contentsOf([command('noop', 'No-op', '   \n  ')]);
    expect(contents[`${ROVODEV_COMMANDS_DIR}/noop.md`]).toBe('');
  });
});

describe('generateAgents (rovodev)', () => {
  it('generates native subagent frontmatter and system prompt', () => {
    const researcher: CanonicalAgent = {
      name: 'researcher',
      source: '/proj/.agentsmesh/agents/researcher.md',
      description: 'Research agent',
      body: 'Research topics thoroughly.',
      tools: ['Read', 'WebSearch', 'Grep'],
      disallowedTools: [],
      model: 'claude-sonnet',
      permissionMode: '',
      maxTurns: 0,
      mcpServers: [],
      hooks: {},
      skills: [],
      memory: '',
    };

    const results = generateAgents(makeCanonical({ agents: [researcher] }));

    expect(results.map(({ path }) => path)).toEqual(['.rovodev/subagents/researcher.md']);
    // No `model`: Atlassian documents name, description and tools only.
    expect(parseFrontmatter(results[0]!.content)).toEqual({
      frontmatter: {
        name: 'researcher',
        description: 'Research agent',
        tools: ['open_files', 'grep'],
      },
      body: 'Research topics thoroughly.',
    });
  });

  it('returns empty when no agents', () => {
    expect(generateAgents(makeCanonical())).toEqual([]);
  });
});

describe('generateMcp (rovodev)', () => {
  const MCP = {
    mcpServers: {
      filesystem: {
        type: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-filesystem', '/tmp'],
        env: {},
      },
    },
  };
  const asGlobal = { scope: 'global', capability: { level: 'native' } } as const;

  it('generates ~/.rovodev/mcp_config.json at global scope', () => {
    const results = generateMcp(makeCanonical({ mcp: MCP }), asGlobal);
    expect(results.map(({ path }) => path)).toEqual([ROVODEV_GLOBAL_MCP_FILE]);
    expect(JSON.parse(results[0]!.content)).toEqual(MCP);
  });

  it('returns empty at project scope, and when the scope is unknown', () => {
    const canonical = makeCanonical({ mcp: MCP });
    expect(generateMcp(canonical, { scope: 'project', capability: { level: 'none' } })).toEqual([]);
    expect(generateMcp(canonical)).toEqual([]);
  });

  it('returns empty when there is no MCP server', () => {
    expect(generateMcp(makeCanonical({ mcp: null }), asGlobal)).toEqual([]);
    expect(generateMcp(makeCanonical({ mcp: { mcpServers: {} } }), asGlobal)).toEqual([]);
  });
});
