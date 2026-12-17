import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CanonicalAgent, CanonicalFiles, ImportResult } from '../../../../src/core/types.js';
import {
  generateAgents,
  importRovodevAgents,
  lintAgents,
} from '../../../../src/targets/rovodev/agents.js';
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

  it('imports only valid top-level native subagents', async () => {
    const root = await mkdtemp(join(tmpdir(), 'am-rovo-agents-'));
    try {
      const fixture = [
        [
          'reviewer.md',
          '---\nname: reviewer\ndescription: Code review\ntools: [open_files]\n---\n# Review\n',
        ],
        ['no-name.md', '---\ndescription: Missing name\n---\n# Skip\n'],
        ['no-description.md', '---\nname: incomplete\n---\n# Skip\n'],
        ['nested/agent.md', '---\nname: nested\ndescription: Not discovered\n---\n# Skip\n'],
      ];
      for (const [file, content] of fixture) {
        const path = join(root, '.rovodev/subagents', file!);
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, content!);
      }
      const result: ImportResult[] = [];
      await importRovodevAgents(root, result, (content) => content);
      expect(result.map(({ toPath }) => toPath)).toEqual([agent.source]);
      const text = await readFile(join(root, agent.source), 'utf8');
      expect(parseFrontmatter(text)).toMatchObject({
        frontmatter: { name: 'reviewer', description: 'Code review', tools: ['open_files'] },
        body: expect.stringContaining('# Review'),
      });
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });
});
