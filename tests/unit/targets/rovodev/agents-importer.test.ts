import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ImportResult } from '../../../../src/core/types.js';
import { importRovodevAgents } from '../../../../src/targets/rovodev/agents-importer.js';
import { parseFrontmatter } from '../../../../src/utils/text/markdown.js';

const SOURCE = '.agentsmesh/agents/reviewer.md';
const NATIVE = '.rovodev/subagents/reviewer.md';

describe('importRovodevAgents', () => {
  let root = '';

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'am-rovo-agents-'));
  });

  afterEach(() => {
    rmSync(root, { force: true, recursive: true });
  });

  function seed(path: string, frontmatter: string, body = '# Review'): void {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, `---\n${frontmatter}\n---\n${body}\n`);
  }

  async function run(): Promise<string[]> {
    const results: ImportResult[] = [];
    await importRovodevAgents(root, results, (content) => content);
    return results.map(({ toPath }) => toPath);
  }

  const imported = (): Record<string, unknown> =>
    parseFrontmatter(readFileSync(join(root, SOURCE), 'utf8')).frontmatter;

  it('imports only valid top-level native subagents', async () => {
    seed(NATIVE, 'name: reviewer\ndescription: Code review\ntools: [open_files]');
    seed('.rovodev/subagents/no-name.md', 'description: Missing name', '# Skip');
    seed('.rovodev/subagents/no-description.md', 'name: incomplete', '# Skip');
    seed('.rovodev/subagents/nested/agent.md', 'name: nested\ndescription: Not found', '# Skip');
    expect(await run()).toEqual([SOURCE]);
    expect(parseFrontmatter(readFileSync(join(root, SOURCE), 'utf8'))).toEqual({
      frontmatter: { name: 'reviewer', description: 'Code review', tools: ['Read'] },
      body: '# Review',
    });
  });

  it('maps native names back and keeps the ones canonical has no name for', async () => {
    seed(
      NATIVE,
      'name: reviewer\ndescription: d\ntools: [open_files, grep, bash, create_file, delete_file, move_file, find_and_replace_code, getJiraIssue]',
    );
    await run();
    expect(imported().tools).toEqual([
      'Read',
      'Grep',
      'Bash',
      'create_file',
      'delete_file',
      'move_file',
      'find_and_replace_code',
      'getJiraIssue',
    ]);
  });

  it('keeps canonical tools that have no Rovo name and follows native edits for the rest', async () => {
    seed(
      SOURCE,
      'name: reviewer\ndescription: d\ntools: [Read, Edit, Bash(git status), Grep, open_files]',
    );
    seed(NATIVE, 'name: reviewer\ndescription: d\ntools: [open_files, bash]');
    await run();
    expect(imported().tools).toEqual(['Read', 'Edit', 'Bash(git status)', 'open_files', 'Bash']);
  });

  it('keeps a tool that generation held back because of disallowedTools', async () => {
    const canonical = {
      name: 'reviewer',
      description: 'd',
      tools: ['Read', 'Bash'],
      disallowedTools: ['Bash(rm:*)'],
    };
    seed(
      SOURCE,
      'name: reviewer\ndescription: d\ntools: [Read, Bash]\ndisallowedTools: [Bash(rm:*)]',
    );
    seed(NATIVE, 'name: reviewer\ndescription: d\ntools: [open_files]');
    await run();
    expect(imported()).toEqual(canonical);
  });

  it.each(['', 'tools: []', 'tools:'])(
    'does not lift the canonical tool limits when the native file has none: "%s"',
    async (tools) => {
      seed(SOURCE, 'name: reviewer\ndescription: d\ntools: [Read, Edit]');
      seed(NATIVE, `name: reviewer\ndescription: d\n${tools}`.trimEnd());
      await run();
      expect(imported().tools).toEqual(['Read', 'Edit']);
    },
  );

  it('keeps an unrestricted agent with a deny unrestricted', async () => {
    seed(SOURCE, 'name: reviewer\ndescription: d\ntools: []\ndisallowedTools: [Write, Edit, Bash]');
    seed(
      NATIVE,
      'name: reviewer\ndescription: d\ntools: [open_files, expand_code_chunks, expand_folder, grep]',
    );
    await run();
    expect(imported()).toEqual({
      name: 'reviewer',
      description: 'd',
      tools: [],
      disallowedTools: ['Write', 'Edit', 'Bash'],
    });
  });

  it('does not import the agent name as a description when canonical has none', async () => {
    seed(SOURCE, 'name: reviewer\ndescription: ""\ntools: [Read]');
    seed(NATIVE, 'name: reviewer\ndescription: reviewer\ntools: [open_files]');
    await run();
    expect(imported()).toEqual({ name: 'reviewer', description: '', tools: ['Read'] });
  });

  it('imports a description that equals the name when canonical has a real one or no agent', async () => {
    seed(NATIVE, 'name: reviewer\ndescription: reviewer\ntools: [open_files]');
    await run();
    expect(imported().description).toBe('reviewer');
    seed(SOURCE, 'name: reviewer\ndescription: Reviews code\ntools: [Read]');
    await run();
    expect(imported().description).toBe('reviewer');
  });
});
