import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CanonicalAgent, CanonicalFiles, ImportResult } from '../../../../src/core/types.js';
import {
  generateGooseAgents,
  gooseAgentMarkdownName,
  importGooseAgents,
  lintGooseAgents,
} from '../../../../src/targets/goose/agents.js';
import {
  GOOSE_AGENTS_DIR,
  GOOSE_GLOBAL_DISCOVERED_AGENTS_DIR,
  GOOSE_SHARED_AGENTS_DIR,
} from '../../../../src/targets/goose/constants.js';
import { parseFrontmatter } from '../../../../src/utils/text/markdown.js';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'am-goose-agents-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function write(path: string, value: string): Promise<void> {
  const full = join(root, path);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, value);
}

function agent(fields: Partial<CanonicalAgent> = {}): CanonicalAgent {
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
    body: 'Review the notes.',
    ...fields,
  };
}

function canonical(...agents: CanonicalAgent[]): CanonicalFiles {
  return {
    rules: [],
    commands: [],
    agents,
    skills: [],
    mcp: null,
    permissions: null,
    hooks: null,
    ignore: [],
  };
}

function native(name: string, body: string): string {
  return `---\nname: ${name}\n---\n\n${body}\n`;
}

describe('Goose native agents', () => {
  it('omits empty prompts and writes only the supported fields', () => {
    const results = generateGooseAgents(
      canonical(
        agent({ name: 'empty', body: ' \n ' }),
        agent({ tools: ['Read'], memory: 'review.md' }),
        agent({ name: 'described', description: 'Checks a draft', model: 'writer' }),
      ),
    );
    expect(results.map(({ path }) => path)).toEqual([
      `${GOOSE_AGENTS_DIR}/reviewer.md`,
      `${GOOSE_AGENTS_DIR}/described.md`,
    ]);
    const plain = parseFrontmatter(results[0]!.content);
    expect(plain.frontmatter).toEqual({ name: 'reviewer' });
    expect(plain.body.trim()).toBe('Review the notes.');
    expect(parseFrontmatter(results[1]!.content).frontmatter).toEqual({
      name: 'described',
      description: 'Checks a draft',
      model: 'writer',
    });
  });

  it.each([
    { name: 'review-2', expected: 'review-2.md' },
    { name: 'Two words', expected: 'source.md' },
    { name: 'CON', expected: 'source.md' },
    { name: 7, expected: 'source.md' },
  ])('uses the safe name $expected for frontmatter value $name', ({ name, expected }) => {
    expect(gooseAgentMarkdownName('folder/source.md', name)).toBe(expected);
  });

  it('checks top-level agent content and normalizes references against the chosen filename', async () => {
    const source = `${GOOSE_AGENTS_DIR}/source-name.md`;
    await write(source, native('reviewer', 'A reference points to DESTINATION.'));
    await write(`${GOOSE_AGENTS_DIR}/reserved.md`, native('CON', 'Fallback filename.'));
    await write(`${GOOSE_AGENTS_DIR}/nested/reviewer.md`, native('nested', 'Not discovered.'));
    await write(`${GOOSE_AGENTS_DIR}/missing-name.md`, '# No native declaration\n');
    await write(`${GOOSE_AGENTS_DIR}/empty.md`, native('empty', '  '));
    const results: ImportResult[] = [];

    await importGooseAgents(root, 'project', results, (content, _source, destination) =>
      content.replace('DESTINATION', basename(destination)),
    );

    expect(results.map(({ toPath }) => toPath).sort()).toEqual([
      '.agentsmesh/agents/reserved.md',
      '.agentsmesh/agents/reviewer.md',
    ]);
    expect(results.find(({ fromPath }) => fromPath === join(root, source))).toMatchObject({
      fromTool: 'goose',
      feature: 'agents',
      toPath: '.agentsmesh/agents/reviewer.md',
    });
    const parsed = parseFrontmatter(
      await readFile(join(root, '.agentsmesh/agents/reviewer.md'), 'utf8'),
    );
    expect(parsed.body.trim()).toBe('A reference points to reviewer.md.');
  });

  it.each([
    { scope: 'project', expected: 'Claude compatibility' },
    { scope: 'global', expected: 'Shared compatibility' },
  ] as const)(
    'selects the $scope compatibility priority and always prefers explicit Goose agents',
    async ({ scope, expected }) => {
      for (const [dir, label] of [
        ['.claude/agents', 'Claude compatibility'],
        [GOOSE_GLOBAL_DISCOVERED_AGENTS_DIR, 'Home Goose compatibility'],
        [GOOSE_SHARED_AGENTS_DIR, 'Shared compatibility'],
      ] as const) {
        await write(`${dir}/priority.md`, native('priority', label));
        await write(`${dir}/native.md`, native('native', label));
      }
      await write(
        `${GOOSE_GLOBAL_DISCOVERED_AGENTS_DIR}/home-only.md`,
        native('home-only', 'Home only'),
      );
      await write(`${GOOSE_AGENTS_DIR}/native.md`, native('native', 'Explicit Goose agent'));
      const results: ImportResult[] = [];

      await importGooseAgents(root, scope, results, (source) => source);

      const readPrompt = async (slug: string): Promise<string> =>
        parseFrontmatter(
          await readFile(join(root, `.agentsmesh/agents/${slug}.md`), 'utf8'),
        ).body.trim();
      expect(await readPrompt('priority')).toBe(expected);
      expect(await readPrompt('native')).toBe('Explicit Goose agent');
      expect(results.map(({ toPath }) => toPath).sort()).toEqual([
        ...(scope === 'global' ? ['.agentsmesh/agents/home-only.md'] : []),
        '.agentsmesh/agents/native.md',
        '.agentsmesh/agents/priority.md',
      ]);
    },
  );

  it.each(['project', 'global'] as const)(
    'does not copy settings of a shadowed %s agent into the one Goose uses',
    async (scope) => {
      await write(
        `${GOOSE_SHARED_AGENTS_DIR}/Reviewer.md`,
        '---\nname: Reviewer\nmodel: shadow-model\n---\nShadowed.\n',
      );
      await write(`${GOOSE_AGENTS_DIR}/reviewer.md`, native('reviewer', 'Used.'));

      const results: ImportResult[] = [];
      await importGooseAgents(root, scope, results, (source) => source);

      expect(results.map(({ toPath }) => toPath)).toEqual(['.agentsmesh/agents/reviewer.md']);
      const parsed = parseFrontmatter(
        await readFile(join(root, '.agentsmesh/agents/reviewer.md'), 'utf8'),
      );
      expect(parsed.body.trim()).toBe('Used.');
      expect(parsed.frontmatter).not.toHaveProperty('model');
    },
  );

  it('reports an empty prompt and does not report metadata loss for supported fields', () => {
    expect(lintGooseAgents(canonical(agent({ description: 'Review', model: 'writer' })))).toEqual(
      [],
    );
    const warnings = lintGooseAgents(canonical(agent({ body: ' \n ', tools: ['Read'] })));
    expect(warnings).toEqual([
      expect.objectContaining({
        level: 'warning',
        target: 'goose',
        message: expect.stringContaining('empty prompt'),
      }),
    ]);
  });

  it.each([
    { tools: ['Read'] },
    { disallowedTools: ['Write'] },
    { permissionMode: 'plan' },
    { maxTurns: 2 },
    { mcpServers: ['docs'] },
    { hooks: { Stop: [{ matcher: '*', command: 'echo finished' }] } },
    { skills: ['review'] },
    { memory: 'review.md' },
  ] satisfies Partial<CanonicalAgent>[])(
    'reports unsupported agent-setting loss for %j',
    (fields) => {
      const warnings = lintGooseAgents(canonical(agent(fields)));
      expect(warnings).toEqual([
        expect.objectContaining({
          file: '.agentsmesh/agents/reviewer.md',
          level: 'warning',
          target: 'goose',
          message: expect.stringContaining('per-agent restrictions are not enforced'),
        }),
      ]);
    },
  );
});
