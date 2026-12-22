import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ImportResult } from '../../../../src/core/types.js';
import { importCodexAgentsFromToml } from '../../../../src/targets/codex-cli/importer-agents.js';
import { parseFrontmatter } from '../../../../src/utils/text/markdown.js';

const CANONICAL = '.agentsmesh/agents/writer.md';

describe('importCodexAgentsFromToml into an existing canonical agent', () => {
  let root = '';

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'am-codex-agents-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function seed(path: string, content: string): void {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }

  async function reimport(
    canonical: string | null,
    toml: { description?: string; features?: string },
  ): Promise<Record<string, unknown>> {
    if (canonical !== null) seed(CANONICAL, canonical);
    seed(
      '.codex/agents/writer.toml',
      [
        'name = "writer"',
        `description = "${toml.description ?? 'Writes docs'}"`,
        'developer_instructions = "Body."',
        ...(toml.features ? ['', '[features]', toml.features] : []),
      ].join('\n'),
    );
    const results: ImportResult[] = [];
    await importCodexAgentsFromToml(root, results, (content) => content);
    expect(results.map(({ toPath }) => toPath)).toEqual([CANONICAL]);
    return parseFrontmatter(readFileSync(join(root, CANONICAL), 'utf8')).frontmatter;
  }

  const agent = (denied: string): string =>
    `---\nname: writer\ndescription: Writes docs\n${denied}\n---\nBody.\n`;

  it.each([
    ['disallowed-tools: [Bash, Write]', ['Bash', 'Write']],
    ['disallowed-tools: [Write]', ['Bash', 'Write']],
    ['disallowedTools: [Write, Bash, "Bash(rm:*)"]', ['Write', 'Bash', 'Bash(rm:*)']],
    ['tools: [Read]', ['Bash']],
  ])('merges Bash into the existing list: %s', async (denied, expected) => {
    const frontmatter = await reimport(agent(denied), { features: 'shell_tool = false' });
    expect(frontmatter.disallowedTools).toEqual(expected);
    expect(frontmatter['disallowed-tools']).toBeUndefined();
  });

  it('removes only Bash when the shell tool is turned on', async () => {
    const both = agent('disallowed-tools: [Bash, Write, "Bash(rm:*)"]');
    const kept = await reimport(both, { features: 'shell_tool = true' });
    expect(kept.disallowedTools).toEqual(['Write', 'Bash(rm:*)']);
    const alone = await reimport(agent('disallowedTools: [Bash]'), {
      features: 'shell_tool = true',
    });
    expect(alone).toEqual({ name: 'writer', description: 'Writes docs', tools: [] });
  });

  it.each([undefined, 'other = true', 'shell_tool = "off"'])(
    'keeps the whole list when the file says nothing about the shell (%s)',
    async (features) => {
      const { disallowedTools } = await reimport(agent('disallowed-tools: [Bash, Write]'), {
        ...(features !== undefined && { features }),
      });
      expect(disallowedTools).toEqual(['Bash', 'Write']);
    },
  );

  it.each(['description: ""\n', ''])(
    'does not import a description equal to the agent name when canonical has none ("%s")',
    async (description) => {
      const canonical = `---\nname: writer\n${description}---\nBody.\n`;
      expect(await reimport(canonical, { description: 'writer' })).toEqual({
        name: 'writer',
        description: '',
        tools: [],
      });
    },
  );

  it('imports that description for a new agent and over a real one', async () => {
    expect((await reimport(null, { description: 'writer' })).description).toBe('writer');
    const changed = await reimport(agent('tools: [Read]'), { description: 'writer' });
    expect(changed.description).toBe('writer');
  });
});
