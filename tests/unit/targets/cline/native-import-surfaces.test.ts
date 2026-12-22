import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { AB_HOOKS, AB_IGNORE } from '../../../../src/core/canonical-paths.js';
import type { ImportResult } from '../../../../src/core/types.js';
import { parseAgents } from '../../../../src/canonical/features/agents.js';
import { generateAgents } from '../../../../src/targets/cline/agent-generator.js';
import { importClineAgents } from '../../../../src/targets/cline/agent-importer.js';
import {
  CLINE_GLOBAL_AGENTS_MD,
  CLINE_GLOBAL_RULES_DIR_LEGACY,
  CLINE_GLOBAL_SKILLS_DIR,
  CLINE_GLOBAL_SKILLS_DIR_LEGACY,
  CLINE_GLOBAL_WORKFLOWS_DIR,
  CLINE_HOOKS_DIR,
  CLINE_IGNORE,
  CLINE_WORKFLOWS_DIR,
} from '../../../../src/targets/cline/constants.js';
import { importClineHooks } from '../../../../src/targets/cline/hook-importer.js';
import { importFromCline } from '../../../../src/targets/cline/importer.js';
import { parseFrontmatter } from '../../../../src/utils/text/markdown.js';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'am-cline-native-import-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function write(path: string, value: string): Promise<void> {
  const full = join(root, path);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, value);
}

function skill(body: string): string {
  return `---\nname: review\ndescription: Code review steps\n---\n${body}\n`;
}

function nativeHook(event: string, command: string): string {
  return `// agentsmesh-hook-v2: ${JSON.stringify({ event, entries: [{ matcher: '*', command }] })}\n`;
}

describe('Cline import scope and migration', () => {
  it.each([
    { label: 'native', primary: true, legacy: true, expected: CLINE_GLOBAL_SKILLS_DIR },
    { label: 'legacy', primary: false, legacy: true, expected: CLINE_GLOBAL_SKILLS_DIR_LEGACY },
    { label: 'shared', primary: false, legacy: false, expected: '.agents/skills' },
  ])('selects only the $label global skill source', async ({ primary, legacy, expected }) => {
    if (primary) await write(`${CLINE_GLOBAL_SKILLS_DIR}/review/SKILL.md`, skill('Native prompt'));
    if (legacy)
      await write(`${CLINE_GLOBAL_SKILLS_DIR_LEGACY}/review/SKILL.md`, skill('Old prompt'));
    await write('.agents/skills/review/SKILL.md', skill('Shared prompt'));
    await write(CLINE_IGNORE, '*.log\n');

    const results = await importFromCline(root, { scope: 'global' });
    expect(results).toEqual([
      {
        feature: 'skills',
        fromPath: join(root, expected, 'review', 'SKILL.md'),
        fromTool: 'cline',
        toPath: '.agentsmesh/skills/review/SKILL.md',
      },
    ]);
    const result = await readFile(join(root, '.agentsmesh/skills/review/SKILL.md'), 'utf8');
    expect(result).toContain(primary ? 'Native prompt' : legacy ? 'Old prompt' : 'Shared prompt');
  });

  it('prefers the home root and home workflows instead of importing project or older files', async () => {
    await write(CLINE_GLOBAL_AGENTS_MD, '# Home instructions\n');
    await write(`${CLINE_GLOBAL_RULES_DIR_LEGACY}/_root.md`, '# Historical instructions\n');
    await write(`${CLINE_WORKFLOWS_DIR}/project.md`, '# Project workflow\n');
    await write(`${CLINE_GLOBAL_WORKFLOWS_DIR}/home.md`, '# Home workflow\n');

    const imported = await importFromCline(root, { scope: 'global' });
    expect(imported.map(({ fromPath, toPath }) => [fromPath, toPath])).toEqual([
      [join(root, CLINE_GLOBAL_AGENTS_MD), '.agentsmesh/rules/_root.md'],
      [join(root, CLINE_GLOBAL_WORKFLOWS_DIR, 'home.md'), '.agentsmesh/commands/home.md'],
    ]);
    expect(await readFile(join(root, '.agentsmesh/rules/_root.md'), 'utf8')).toContain(
      'Home instructions',
    );
  });

  it('imports legacy global rules only when the current home is empty', async () => {
    const source = `${CLINE_GLOBAL_RULES_DIR_LEGACY}/_root.md`;
    await write(source, '# Legacy global rules\n');
    await write('AGENTS.md', '# Not the Cline home instruction path\n');

    const imported = await importFromCline(root, { scope: 'global' });
    expect(imported.map(({ fromPath, toPath }) => [fromPath, toPath])).toEqual([
      [join(root, source), '.agentsmesh/rules/_root.md'],
    ]);
  });

  it.each(['   \r\n', '# comment only\n  \n  # another comment\n'])(
    'does not create canonical ignores from non-pattern input %j',
    async (content) => {
      await write(CLINE_IGNORE, content);
      expect(await importFromCline(root, { scope: 'project' })).toEqual([]);
      await expect(readFile(join(root, AB_IGNORE))).rejects.toMatchObject({ code: 'ENOENT' });
    },
  );

  it('keeps only real ignore patterns when input also contains comments, spaces and CRLF', async () => {
    await write(CLINE_IGNORE, '  # section\r\n\r\n  *.log  \r\n  cache/ \r\n');
    const imported = await importFromCline(root);
    expect(imported).toEqual([
      {
        fromTool: 'cline',
        fromPath: join(root, CLINE_IGNORE),
        toPath: AB_IGNORE,
        feature: 'ignore',
      },
    ]);
    expect(await readFile(join(root, AB_IGNORE), 'utf8')).toBe('*.log\ncache/');
  });
});

describe('Cline hook metadata import', () => {
  it('requires the expected dispatcher filename, does not scan nested folders, and keeps other legacy hooks', async () => {
    await write(
      `${CLINE_HOOKS_DIR}/SessionShutdown.cjs`,
      nativeHook('SessionEnd', 'echo shutdown'),
    );
    await write(`${CLINE_HOOKS_DIR}/renamed.cjs`, nativeHook('PreToolUse', 'echo renamed'));
    await write(`${CLINE_HOOKS_DIR}/PostToolUse.cjs`, '// An independently authored script\n');
    await write(
      `${CLINE_HOOKS_DIR}/legacy-shutdown.sh`,
      '# agentsmesh-event: SessionEnd\n# agentsmesh-command: echo legacy shutdown\n',
    );
    await write(
      `${CLINE_HOOKS_DIR}/legacy-edit.sh`,
      '# agentsmesh-event: PostToolUse\n# agentsmesh-command: echo edit\n',
    );
    await write(
      `${CLINE_HOOKS_DIR}/nested/PreToolUse.cjs`,
      nativeHook('PreToolUse', 'echo nested'),
    );
    const results: ImportResult[] = [];

    await importClineHooks(root, results);

    expect(results).toHaveLength(1);
    expect(parseYaml(await readFile(join(root, AB_HOOKS), 'utf8'))).toEqual({
      SessionEnd: [{ matcher: '*', command: 'echo shutdown' }],
      PostToolUse: [{ matcher: '*', command: 'echo edit' }],
    });
  });
});

describe('Cline native and historical agent formats', () => {
  it.each(['agents: [', 'agents: {}', 'agents: []', 'null'])(
    'uses the historical Markdown fallback when the combined YAML cannot describe agents: %j',
    async (combined) => {
      await write('.cline/agents.yaml', combined);
      await write('.cline/agents/reviewer.md', '---\nname: reviewer\n---\nLegacy reviewer\n');
      await write(
        '.cline/agents/reviewer.yml',
        '---\nname: reviewer\ndescription: Native reviewer\nmaxIterations: 3\n---\nNative prompt\n',
      );
      const results: ImportResult[] = [];

      await importClineAgents(root, results, (source) => source);

      expect(results.map(({ fromPath, toPath }) => [fromPath, toPath])).toEqual([
        [join(root, '.cline/agents/reviewer.md'), '.agentsmesh/agents/reviewer.md'],
        [join(root, '.cline/agents/reviewer.yml'), '.agentsmesh/agents/reviewer.md'],
      ]);
      const file = parseFrontmatter(
        await readFile(join(root, '.agentsmesh/agents/reviewer.md'), 'utf8'),
      );
      expect(file.frontmatter).toMatchObject({
        name: 'reviewer',
        description: 'Native reviewer',
        maxTurns: 3,
      });
      expect(file.body.trim()).toBe('Native prompt');
    },
  );

  it('normalizes historical comma-separated metadata and keeps only complete native agents', async () => {
    await write(
      '.cline/agents.yaml',
      [
        'agents:',
        '  - null',
        '  - false',
        '  - name: ""',
        '  - name: historical',
        '    description: Historical agent',
        '    modelId: vendor/legacy',
        '    skills: "draft, , proofread"',
        '    tools: "Read, , Grep"',
        '    x-agentsmesh-model: vendor/current',
        '    x-agentsmesh-mcp-servers: [docs]',
        '    prompt: Check the notes',
        '  - name: metadata-only',
        '',
      ].join('\n'),
    );
    await write(
      '.cline/agents/legacy.md',
      'Ignored while the combined legacy file is available.\n',
    );
    await write('.cline/agents/unnamed.yaml', '---\ndescription: Can check notes\n---\nNo name.\n');
    await write(
      '.cline/agents/blank-name.yaml',
      '---\nname: "  "\ndescription: Named\n---\nPrompt.\n',
    );
    await write('.cline/agents/no-description.yaml', '---\nname: named\n---\nPrompt.\n');
    await write(
      '.cline/agents/blank-description.yaml',
      '---\nname: named\ndescription: "  "\n---\nPrompt.\n',
    );
    await write('.cline/agents/no-body.yaml', '---\nname: named\ndescription: Described\n---\n');
    const results: ImportResult[] = [];

    await importClineAgents(root, results, (source) => source);

    expect(results.map(({ toPath }) => toPath)).toEqual([
      '.agentsmesh/agents/historical.md',
      '.agentsmesh/agents/metadata-only.md',
    ]);
    const historical = parseFrontmatter(
      await readFile(join(root, '.agentsmesh/agents/historical.md'), 'utf8'),
    );
    expect(historical.frontmatter).toMatchObject({
      name: 'historical',
      description: 'Historical agent',
      model: 'vendor/current',
      skills: ['draft', 'proofread'],
      tools: ['Read', 'Grep'],
      mcpServers: ['docs'],
    });
    expect(historical.body.trim()).toBe('Check the notes');
    const metadataOnly = parseFrontmatter(
      await readFile(join(root, '.agentsmesh/agents/metadata-only.md'), 'utf8'),
    );
    expect(metadataOnly.frontmatter.name).toBe('metadata-only');
    expect(metadataOnly.body.trim()).toBe('');
  });

  async function importReviewer(native: string[], canonical?: string[]): Promise<unknown> {
    const document = (lines: string[]): string =>
      ['---', ...lines, '---', 'Review.', ''].join('\n');
    if (canonical) await write('.agentsmesh/agents/reviewer.md', document(canonical));
    await write('.cline/agents/reviewer.yaml', document(native));
    const results: ImportResult[] = [];
    await importClineAgents(root, results, (source) => source);
    expect(results).toEqual([
      {
        fromTool: 'cline',
        fromPath: join(root, '.cline/agents/reviewer.yaml'),
        toPath: '.agentsmesh/agents/reviewer.md',
        feature: 'agents',
      },
    ]);
    const file = await readFile(join(root, '.agentsmesh/agents/reviewer.md'), 'utf8');
    return parseFrontmatter(file).frontmatter;
  }

  it('reads Cline tool ids and maxIterations as canonical tools and maxTurns', async () => {
    const native = [
      'name: reviewer',
      'description: Reviews code',
      'tools: [read_files, editor, ask_question]',
      'maxIterations: 7',
      'x-agentsmesh-max-turns: 3',
    ];
    expect(await importReviewer(native)).toEqual({
      name: 'reviewer',
      description: 'Reviews code',
      tools: ['Read', 'Edit', 'Write', 'ask_question'],
      maxTurns: 7,
    });
  });

  it('uses the stored canonical tools only while they match the native list', async () => {
    const stored = 'x-agentsmesh-tools: [Read, Edit, Glob]';
    const head = ['name: reviewer', 'description: Reviews code', stored];
    expect(await importReviewer([...head, 'tools: [read_files, editor, apply_patch]'])).toEqual({
      name: 'reviewer',
      description: 'Reviews code',
      tools: ['Read', 'Edit', 'Glob'],
    });
    expect(await importReviewer([...head, 'tools: [read_files]'])).toEqual({
      name: 'reviewer',
      description: 'Reviews code',
      tools: ['Read'],
    });
  });

  it('reads the canonical names an older version wrote', async () => {
    const native = [
      'name: reviewer',
      'description: Reviews code',
      'tools: [Read, Glob]',
      'x-agentsmesh-max-turns: 3',
    ];
    expect(await importReviewer(native)).toEqual({
      name: 'reviewer',
      description: 'Reviews code',
      tools: ['Read', 'Glob'],
      maxTurns: 3,
    });
  });

  // Cline needs a description, so generation writes the name when there is none.
  it('a description equal to the agent name is not imported when the canonical description is empty', async () => {
    const native = ['name: reviewer', 'description: reviewer'];
    const empty = { name: 'reviewer', description: '', tools: [] };
    expect(await importReviewer(native)).toEqual(empty);
    expect(await importReviewer(native, ['name: reviewer', "description: ''"])).toEqual(empty);
  });

  it('round-trips an agent through the native file', async () => {
    const agent = {
      source: join(root, '.agentsmesh/agents/reviewer.md'),
      name: 'reviewer',
      description: '',
      tools: ['Read', 'Edit', 'Glob', 'Bash(git *)'],
      disallowedTools: ['WebFetch'],
      model: 'sonnet',
      permissionMode: 'ask',
      maxTurns: 9,
      mcpServers: ['docs'],
      hooks: {},
      skills: ['qa'],
      memory: 'notes.md',
      outputStyle: false,
      body: 'Review.',
    };
    const outputs = generateAgents({
      rules: [],
      commands: [],
      agents: [agent],
      skills: [],
      mcp: null,
      permissions: null,
      hooks: null,
      ignore: [],
    });
    expect(outputs.map(({ path }) => path)).toEqual(['.cline/agents/reviewer.yaml']);
    await write(outputs[0]!.path, outputs[0]!.content);

    await importClineAgents(root, [], (source) => source);

    expect(await parseAgents(join(root, '.agentsmesh/agents'))).toEqual([agent]);
  });
});
