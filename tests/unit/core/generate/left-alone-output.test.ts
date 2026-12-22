/** A shared file that could not be merged is reported, not passed off as up to date. */

import { describe, expect, it } from 'vitest';
import { configSchema } from '../../../../src/config/core/schema.js';
import { generate } from '../../../../src/core/generate/engine.js';
import type { CanonicalFiles, GenerateResult } from '../../../../src/core/types.js';
import { useTempProject } from '../../../helpers/temp-project.js';
import { makeCanonical } from '../../targets/canonical-factory.js';

const project = useTempProject('am-left-alone-');
const SERVER = { type: 'stdio', command: 'docs-mcp', args: [], env: {} };
const canonical: CanonicalFiles = makeCanonical({
  mcp: { mcpServers: { docs: SERVER } },
  permissions: { allow: ['Read'], deny: ['Bash(rm:*)'] },
});

async function resultFor(target: string, file: string): Promise<GenerateResult> {
  const config = configSchema.parse({
    version: 1,
    targets: [target],
    features: ['mcp', 'permissions'],
  });
  const results = await generate({ config, canonical, projectRoot: project.root() });
  const here = results.filter(({ path }) => path === file);
  expect(here).toHaveLength(1);
  return here[0]!;
}

const BROKEN = '{ "theme": "dark", ';
const COMMENTED = '{\n  // my note\n  "theme": "dark"\n}\n';

describe('a shared JSON file that cannot be merged', () => {
  it.each([
    ['cursor', '.cursor/mcp.json'],
    ['claude-code', '.claude/settings.json'],
    ['crush', 'crush.json'],
    ['opencode', 'opencode.json'],
    ['kilo-code', 'kilo.jsonc'],
    ['gemini-cli', '.gemini/settings.json'],
  ])('%s: skips %s when it is broken', async (target, file) => {
    project.write(file, BROKEN);

    expect(await resultFor(target, file)).toEqual({
      target,
      path: file,
      content: '',
      status: 'skipped',
      skipReason: `${file} is not valid JSON, so agentsmesh left it as it is. Fix it, then generate again.`,
    });
  });

  it.each([
    ['cursor', '.cursor/mcp.json'],
    ['claude-code', '.claude/settings.json'],
    ['crush', 'crush.json'],
  ])('%s: skips %s when a rewrite would lose its comments', async (target, file) => {
    project.write(file, COMMENTED);

    expect(await resultFor(target, file)).toEqual({
      target,
      path: file,
      content: '',
      status: 'skipped',
      skipReason: `${file} has comments or trailing commas, which agentsmesh would lose, so it left the file as it is. Remove them, then generate again.`,
    });
  });

  it('skips a file that holds a list', async () => {
    project.write('.cursor/mcp.json', '[]');

    expect(await resultFor('cursor', '.cursor/mcp.json')).toMatchObject({
      status: 'skipped',
      skipReason:
        '.cursor/mcp.json does not hold a JSON object, so agentsmesh left it as it is. Fix it, then generate again.',
    });
  });

  it.each([
    ['cursor', '.cursor/mcp.json'],
    ['claude-code', '.claude/settings.json'],
    ['opencode', 'opencode.json'],
    ['kilo-code', 'kilo.jsonc'],
    ['roo-code', '.vscode/settings.json'],
    ['pi-agent', '.pi/settings.json'],
  ])('%s: fills %s when it is blank', async (target, file) => {
    project.write(file, '\n');

    const result = await resultFor(target, file);

    expect(result.status).toBe('updated');
    expect(result.content.trim()).not.toBe('');
    expect(JSON.parse(result.content)).not.toEqual({});
  });

  it.each([
    ['opencode', 'opencode.jsonc'],
    ['kilo-code', 'kilo.jsonc'],
  ])('%s: a commented %s that is up to date is unchanged', async (target, file) => {
    project.write(file, COMMENTED);
    const first = await resultFor(target, file);
    expect(first.status).toBe('updated');
    expect(first.content).toContain('// my note');
    project.write(file, first.content);

    expect((await resultFor(target, file)).status).toBe('unchanged');
  });
});

it.each([
  ['opencode', 'opencode.json'],
  ['kilo-code', 'kilo.jsonc'],
])('%s: writes the servers when `mcp` is null in %s', async (target, file) => {
  project.write(file, '{ "theme": "dark", "mcp": null }');

  const { content, ownedEntries } = await resultFor(target, file);

  expect(JSON.parse(content)).toMatchObject({
    theme: 'dark',
    mcp: { docs: { type: 'local', command: ['docs-mcp'] } },
  });
  expect(ownedEntries?.mcp).toEqual(['docs']);
});

it.each([
  ['opencode', 'opencode.json'],
  ['kilo-code', 'kilo.jsonc'],
])('%s: skips %s when `mcp` is a list', async (target, file) => {
  project.write(file, '{ "mcp": [] }');

  expect(await resultFor(target, file)).toMatchObject({
    status: 'skipped',
    skipReason: `${file} has an "mcp" value that is not an object, so agentsmesh left it as it is. Fix it, then generate again.`,
  });
});

it('skips a broken Codex config on the first run already', async () => {
  project.write('.codex/config.toml', 'model = "o3"\nbroken =\n');

  expect(await resultFor('codex-cli', '.codex/config.toml')).toMatchObject({
    status: 'skipped',
    skipReason:
      '.codex/config.toml is not valid TOML, so agentsmesh left it as it is. Fix it, then generate again.',
  });
});

it('skips a broken file whose name has no extension', async () => {
  project.write('.roomodes', 'customModes: [a\n');
  const agent = {
    source: 'reviewer.md',
    name: 'reviewer',
    description: 'Reviews',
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
  };
  const config = configSchema.parse({ version: 1, targets: ['roo-code'], features: ['agents'] });
  const results = await generate({
    config,
    canonical: makeCanonical({ agents: [agent] }),
    projectRoot: project.root(),
  });

  expect(results.find(({ path }) => path === '.roomodes')).toMatchObject({
    status: 'skipped',
    skipReason:
      '.roomodes is not valid YAML, so agentsmesh left it as it is. Fix it, then generate again.',
  });
});

it('a TOML file with an integer above 2^53 is up to date after one run', async () => {
  project.write('.codex/config.toml', 'limit = 9223372036854775807\n');
  const first = await resultFor('codex-cli', '.codex/config.toml');
  expect(first.content).toContain('limit = 9223372036854775807');
  project.write('.codex/config.toml', first.content);

  expect((await resultFor('codex-cli', '.codex/config.toml')).status).toBe('unchanged');
});

describe('a shared YAML file', () => {
  const FILE = '.aider.conf.yml';
  const withRoot = makeCanonical({
    rules: [
      { source: '_root.md', root: true, targets: [], description: '', globs: [], body: 'Hi.' },
    ],
  });
  const aiderResult = async (text: string): Promise<GenerateResult | undefined> => {
    project.write(FILE, text);
    const config = configSchema.parse({ version: 1, targets: ['aider'], features: ['rules'] });
    const results = await generate({ config, canonical: withRoot, projectRoot: project.root() });
    return results.find(({ path }) => path === FILE);
  };

  it.each([
    ['is broken', 'read: [a\n', 'is not valid YAML'],
    ['holds a list', '- a\n', 'does not hold a YAML map'],
  ])('is skipped when it %s', async (_name, text, problem) => {
    expect(await aiderResult(text)).toEqual({
      target: 'aider',
      path: FILE,
      content: '',
      status: 'skipped',
      skipReason: `${FILE} ${problem}, so agentsmesh left it as it is. Fix it, then generate again.`,
    });
  });

  it('is filled when it holds comments only, as in the sample file of Aider', async () => {
    const result = await aiderResult('# model: sonnet\n# read: NOTES.md\n');

    expect(result?.status).toBe('updated');
    expect(result?.content).toBe(
      '# model: sonnet\n# read: NOTES.md\n\nread:\n  - CONVENTIONS.md # agentsmesh: generated conventions reference\n',
    );
  });
});
