import { describe, expect, it } from 'vitest';
import type { CanonicalAgent, CanonicalFiles } from '../../../../src/core/types.js';
import { generateAgents, lintAgents } from '../../../../src/targets/rovodev/agents.js';
import { parseFrontmatter } from '../../../../src/utils/text/markdown.js';

const agent: CanonicalAgent = {
  source: '.agentsmesh/agents/reviewer.md',
  name: 'reviewer',
  description: 'Review docs',
  tools: ['Read'],
  disallowedTools: [],
  body: '# Review',
  model: '',
  permissionMode: '',
  maxTurns: 0,
  mcpServers: [],
  hooks: {},
  skills: [],
  memory: '',
};

function canonical(overrides: Partial<CanonicalAgent> = {}): CanonicalFiles {
  return {
    rules: [],
    commands: [],
    agents: [{ ...agent, ...overrides }],
    skills: [],
    ignore: [],
    hooks: null,
    mcp: null,
    permissions: null,
  };
}

describe('Rovo subagent projection', () => {
  it('coalesces native aliases, keeps supported tools, and does not widen scoped shell permissions', () => {
    const [file] = generateAgents(
      canonical({
        description: ' ',
        tools: ['Read', 'open_files', 'Bash', 'Bash(pwd)', 'Grep', 'unknown'],
        disallowedTools: ['Bash(pwd)', 'Grep'],
      }),
    );
    expect(file?.path).toBe('.rovodev/subagents/reviewer.md');
    expect(parseFrontmatter(file!.content)).toMatchObject({
      frontmatter: { name: 'reviewer', description: 'reviewer', tools: ['open_files'] },
      body: expect.stringContaining('# Review'),
    });
  });

  it('only warns when native tools or canonical metadata are dropped', () => {
    expect(lintAgents(canonical())).toEqual([]);
    expect(lintAgents(canonical({ tools: ['Read', 'UnknownTool'] }))).toEqual([
      expect.objectContaining({
        file: agent.source,
        target: 'rovodev',
        message: expect.stringContaining('Unmapped tools: UnknownTool'),
      }),
    ]);
  });

  it.each<Partial<CanonicalAgent>>([
    { model: 'model-name' },
    { permissionMode: 'ask' },
    { maxTurns: 3 },
    { mcpServers: ['local'] },
    { hooks: { Stop: [{ matcher: '*', command: 'echo done' }] } },
    { skills: ['review'] },
    { memory: 'review.md' },
    { disallowedTools: ['Grep'] },
  ])('warns about unsupported canonical subagent metadata: %j', (metadata) => {
    expect(lintAgents(canonical(metadata))).toEqual([
      expect.objectContaining({
        file: agent.source,
        message: expect.stringContaining('per-agent settings'),
      }),
    ]);
  });

  const frontmatterOf = (overrides: Partial<CanonicalAgent>): unknown[] =>
    generateAgents(canonical(overrides)).map(
      ({ content }) => parseFrontmatter(content).frontmatter,
    );

  it('gives an unrestricted agent no tools key', () => {
    expect(frontmatterOf({ tools: [] })).toEqual([
      { name: 'reviewer', description: 'Review docs' },
    ]);
    expect(lintAgents(canonical({ tools: [] }))).toEqual([]);
  });

  it.each<[Partial<CanonicalAgent>, string]>([
    [{ tools: ['WebSearch', 'Edit', 'Bash(git status)'] }, 'WebSearch, Edit, Bash(git status)'],
    [{ tools: ['Bash'], disallowedTools: ['Bash(rm:*)'] }, 'Bash'],
    [{ tools: ['Read'], disallowedTools: ['Read(.env)'] }, 'Read'],
  ])('does not write an agent that would get no tool: %j', (restricted, names) => {
    expect(generateAgents(canonical(restricted))).toEqual([]);
    expect(lintAgents(canonical(restricted))).toEqual([
      {
        level: 'warning',
        file: agent.source,
        target: 'rovodev',
        message: `Rovo Dev subagent "reviewer" is not written, because it can get none of its tools (${names}). Without a tools list it could use every tool.`,
      },
    ]);
  });

  it('turns a deny on an unrestricted agent into a list of the other tools', () => {
    const readOnly = ['open_files', 'grep', 'expand_code_chunks', 'expand_folder'];
    const [write] = frontmatterOf({ tools: [], disallowedTools: ['Write', 'Edit', 'Bash'] });
    expect(write).toEqual({ name: 'reviewer', description: 'Review docs', tools: readOnly });
    const [read] = frontmatterOf({ tools: [], disallowedTools: ['Read', 'WebFetch'] });
    expect(read).toEqual({
      name: 'reviewer',
      description: 'Review docs',
      tools: [
        'grep',
        'create_file',
        'delete_file',
        'move_file',
        'find_and_replace_code',
        'expand_folder',
        'bash',
      ],
    });
    expect(lintAgents(canonical({ tools: [], disallowedTools: ['Bash'] }))).toHaveLength(1);
  });

  it('accepts the native file tools that permissions accept', () => {
    const tools = ['create_file', 'delete_file', 'move_file', 'find_and_replace_code'];
    expect(frontmatterOf({ tools })).toEqual([
      { name: 'reviewer', description: 'Review docs', tools },
    ]);
    expect(lintAgents(canonical({ tools }))).toEqual([]);
  });
});
