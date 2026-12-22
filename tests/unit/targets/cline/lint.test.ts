import { describe, expect, it } from 'vitest';
import type { CanonicalAgent, CanonicalFiles } from '../../../../src/core/types.js';
import { descriptor } from '../../../../src/targets/cline/index.js';
import { lintAgents, lintHooks, lintMcp } from '../../../../src/targets/cline/lint.js';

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

function makeAgent(overrides: Partial<CanonicalAgent>): CanonicalAgent {
  return {
    source: '.agentsmesh/agents/reviewer.md',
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
    body: 'Review.',
    ...overrides,
  };
}

function warning(file: string, message: string): unknown {
  return { level: 'warning', target: 'cline', file, message };
}

function budgetWarning(event: string, seconds: number): unknown {
  return warning(
    '.agentsmesh/hooks.yaml',
    `Cline stops a hook file after 120 seconds, but the ${event} timeouts add up to ${seconds} seconds. The tool call then goes on as if no hook had run.`,
  );
}

describe('lintHooks (cline) timeouts', () => {
  it('warns when the timeouts of one event add up to more than 120 seconds', () => {
    const hooks = {
      PreToolUse: [
        { matcher: 'Bash', command: 'one', timeout: 100 },
        { matcher: 'Edit', command: 'two', timeout: 21 },
      ],
      PostToolUse: [{ matcher: '*', command: 'three', timeout: 300 }],
    };
    expect(lintHooks(makeCanonical({ hooks }))).toEqual([
      budgetWarning('PreToolUse', 121),
      budgetWarning('PostToolUse', 300),
    ]);
  });

  it('counts each event alone, and only the hooks and timeouts Cline gets', () => {
    const hooks = {
      PreToolUse: [
        { matcher: 'Bash', command: 'one', timeout: 120 },
        { matcher: 'Bash', command: 'no timeout' },
        { matcher: 'Bash', command: '', type: 'prompt' as const, prompt: 'Check', timeout: 60 },
      ],
      PostToolUse: [{ matcher: '*', command: 'three', timeout: 120 }],
    };
    expect(lintHooks(makeCanonical({ hooks }))).toEqual([
      warning(
        '.agentsmesh/hooks.yaml',
        'Cline hook dispatchers cannot project unsupported events, prompt hooks, or invalid/unsupported matchers: PreToolUse.',
      ),
    ]);
  });

  // Cline starts these hooks in the background and never stops them.
  it('does not count events Cline runs without a time limit', () => {
    const hooks = {
      UserPromptSubmit: [{ matcher: '', command: 'one', timeout: 500 }],
      SessionEnd: [{ matcher: '', command: 'two', timeout: 500 }],
    };
    expect(lintHooks(makeCanonical({ hooks }))).toEqual([]);
  });
});

describe('lintMcp (cline)', () => {
  const mcp = { mcpServers: { docs: { type: 'stdio', command: 'npx', args: [], env: {} } } };

  it('warns that Cline reads MCP only from the global settings file', () => {
    const expected = [
      warning(
        '.agentsmesh/mcp.json',
        'Cline reads MCP servers only from its global settings file, ~/.cline/data/settings/cline_mcp_settings.json. Project servers are not written; add them to the global canonical config and run `agentsmesh generate --global`.',
      ),
    ];
    expect(lintMcp(makeCanonical({ mcp }), { scope: 'project' })).toEqual(expected);
    expect(descriptor.lint.mcp(makeCanonical({ mcp }), { scope: 'project' })).toEqual(expected);
  });

  it('is silent in global scope and without servers', () => {
    expect(lintMcp(makeCanonical({ mcp }), { scope: 'global' })).toEqual([]);
    expect(lintMcp(makeCanonical(), { scope: 'project' })).toEqual([]);
    expect(lintMcp(makeCanonical({ mcp: { mcpServers: {} } }), { scope: 'project' })).toEqual([]);
  });
});

describe('lintAgents (cline)', () => {
  it('reports tools Cline does not have, also scoped shell rules', () => {
    const agent = makeAgent({ tools: ['Read', 'Glob', 'Bash(git *)', 'read_files', 'mcp__docs'] });
    const expected = [
      warning(
        agent.source,
        'Cline has no tool for Glob, Bash(git *), mcp__docs; the agent runs without them.',
      ),
    ];
    expect(lintAgents(makeCanonical({ agents: [agent] }))).toEqual(expected);
    expect(descriptor.generators.lint?.(makeCanonical({ agents: [agent] }))).toEqual(expected);
  });

  it.each([
    ['no tool list', { tools: [], disallowedTools: ['Bash', 'Glob'] }, 'Bash, Glob'],
    [
      'a list that still allows some of them',
      { tools: ['Read', 'Edit'], disallowedTools: ['Write', 'Bash', 'Read(./.env)'] },
      'Write, Read(./.env)',
    ],
  ])('reports disallowed tools with %s', (_label, limits, names) => {
    const agent = makeAgent(limits);
    const expected = [
      warning(
        agent.source,
        `Cline cannot block single tools, so disallowedTools (${names}) has no effect. List only the tools the agent may use in \`tools\`.`,
      ),
    ];
    expect(lintAgents(makeCanonical({ agents: [agent] }))).toEqual(expected);
    expect(descriptor.generators.lint?.(makeCanonical({ agents: [agent] }))).toEqual(expected);
  });

  it('is silent when the tool list already leaves the disallowed tools out', () => {
    const agent = makeAgent({ tools: ['Read', 'Grep'], disallowedTools: ['Bash', 'Write'] });
    expect(lintAgents(makeCanonical({ agents: [agent] }))).toEqual([]);
  });

  it('reports an agent with an empty body, which is not written', () => {
    const agent = makeAgent({ body: ' \n ', tools: ['Glob'] });
    expect(lintAgents(makeCanonical({ agents: [agent] }))).toEqual([
      warning(
        agent.source,
        'Cline does not load an agent with an empty prompt, so it is not written.',
      ),
    ]);
  });

  it('is silent for an agent Cline can represent', () => {
    const agent = makeAgent({ tools: ['Read', 'Edit', 'Write', 'Bash', 'Grep', 'WebFetch'] });
    expect(lintAgents(makeCanonical({ agents: [agent] }))).toEqual([]);
  });
});
