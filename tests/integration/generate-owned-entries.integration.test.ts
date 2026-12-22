/**
 * Files the user owns too: a server agentsmesh wrote goes away when canonical
 * drops it, and nothing else in the file is ever removed.
 */

import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse as parseJsonc } from 'jsonc-parser';
import { runCheck } from '../../src/cli/commands/check.js';
import { runGenerate } from '../../src/cli/commands/generate.js';
import { readLock } from '../../src/config/core/lock.js';
import type { OwnedEntriesByPath } from '../../src/core/generate/keyed-entry-ownership.js';
import { resetRegistry } from '../../src/targets/catalog/registry.js';

type Flags = Record<string, string | boolean>;

const MCP = '.agentsmesh/mcp.json';
const OURS = { ours: { command: 'npx', args: ['ours'] } };
const MINE = { command: 'mine' };

let root: string;

function write(rel: string, content: string): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), content);
}

const read = (rel: string): string => readFileSync(join(root, rel), 'utf8');
const json = (rel: string): Record<string, Record<string, unknown>> =>
  parseJsonc(read(rel)) as Record<string, Record<string, unknown>>;
const servers = (value: Record<string, unknown>): string => JSON.stringify({ mcpServers: value });

function config(targets: string, features: string, dir = ''): void {
  write(`${dir}agentsmesh.yaml`, `version: 1\ntargets: [${targets}]\nfeatures: [${features}]\n`);
}

async function generate(flags: Flags = {}): Promise<string[]> {
  const result = await runGenerate(flags, root, { printMatrix: false });
  expect(result.exitCode).toBe(0);
  return result.data.files.map((file) => file.path).sort();
}

const owned = async (): Promise<OwnedEntriesByPath | undefined> =>
  (await readLock(join(root, '.agentsmesh')))?.ownedEntries;

async function expectInSync(flags: Flags = {}): Promise<void> {
  expect((await runCheck(flags, root)).exitCode).toBe(0);
  expect((await runGenerate({ ...flags, check: true }, root)).exitCode).toBe(0);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'am-owned-entries-'));
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetRegistry();
  rmSync(root, { recursive: true, force: true });
});

describe.each([
  { target: 'claude-code', path: '.mcp.json', container: 'mcpServers' },
  { target: 'copilot', path: '.vscode/mcp.json', container: 'servers' },
  { target: 'kilo-code', path: 'kilo.jsonc', container: 'mcp' },
  { target: 'opencode', path: 'opencode.json', container: 'mcp' },
  { target: 'pi-agent', path: '.pi/mcp.json', container: 'mcpServers' },
])('$target $path', ({ target, path, container }) => {
  beforeEach(async () => {
    config(target, 'mcp');
    write(path, JSON.stringify({ keep: 1, [container]: { mine: MINE } }));
    write(MCP, servers(OURS));
    await generate();
    expect(Object.keys(json(path)[container]!)).toEqual(['mine', 'ours']);
    expect((await owned())?.[path]).toEqual({ [container]: ['ours'] });
  });

  const expectOursGone = async (): Promise<void> => {
    expect(json(path)).toEqual({ keep: 1, [container]: { mine: MINE } });
    expect(await owned()).toBeUndefined();
    await expectInSync();
    const after = read(path);
    await generate();
    expect(read(path)).toBe(after);
  };

  it('drops our server when the last one is deleted from canonical', async () => {
    rmSync(join(root, MCP));
    expect((await runGenerate({ check: true }, root)).exitCode).toBe(1);
    await generate();
    await expectOursGone();
  });

  it('drops our server when the feature is switched off', async () => {
    config(target, 'rules');
    await generate();
    await expectOursGone();
  });

  it('keeps a server the user added after the last run', async () => {
    const edited = json(path);
    write(path, JSON.stringify({ ...edited, [container]: { ...edited[container], later: MINE } }));
    write(MCP, servers({ next: OURS.ours }));
    await generate();
    expect(Object.keys(json(path)[container]!)).toEqual(['mine', 'later', 'next']);
    expect((await owned())?.[path]).toEqual({ [container]: ['next'] });
  });
});

it('leaves the files of other targets, and their record, to a full run', async () => {
  config('claude-code, copilot', 'mcp');
  write(MCP, servers(OURS));
  await generate();
  const vscode = read('.vscode/mcp.json');
  rmSync(join(root, MCP));

  await generate({ targets: 'claude-code' });
  expect(json('.mcp.json')).toEqual({ mcpServers: {} });
  expect(read('.vscode/mcp.json')).toBe(vscode);
  expect(Object.keys((await owned()) ?? {})).toEqual(['.github/mcp.json', '.vscode/mcp.json']);

  await generate();
  expect(json('.vscode/mcp.json')).toEqual({ servers: {} });
  expect(await owned()).toBeUndefined();
});

it('remembers its servers while the file cannot be read', async () => {
  config('claude-code', 'mcp');
  write(MCP, servers(OURS));
  await generate();
  const broken = `// note\n${read('.mcp.json')}`;
  write('.mcp.json', broken);
  write(MCP, servers({ next: OURS.ours }));

  await generate();
  expect(read('.mcp.json')).toBe(broken);
  expect(await owned()).toEqual({ '.mcp.json': { mcpServers: ['ours'] } });

  write('.mcp.json', broken.replace('// note\n', ''));
  await generate();
  expect(Object.keys(json('.mcp.json').mcpServers!)).toEqual(['next']);
});

it('removes nothing while OpenCode has two config files, and recovers after', async () => {
  const nested = '.opencode/opencode.jsonc';
  config('opencode', 'mcp');
  write(nested, '{}');
  write(MCP, servers(OURS));
  await generate();
  const before = read(nested);

  write('opencode.json', '{"theme":"mine"}');
  write(MCP, servers({ next: OURS.ours }));
  await generate();
  expect(read(nested)).toBe(before);
  expect(read('opencode.json')).toBe('{"theme":"mine"}');
  expect(await owned()).toEqual({ [nested]: { mcp: ['ours'] } });

  rmSync(join(root, 'opencode.json'));
  await generate();
  expect(Object.keys(json(nested).mcp!)).toEqual(['next']);
});

it('keeps a server of ours that the user switched off', async () => {
  config('claude-code', 'mcp');
  write(MCP, servers(OURS));
  await generate();
  const off = { ...OURS.ours, disabled: true };
  write('.mcp.json', servers({ ours: off }));
  rmSync(join(root, MCP));

  await generate();
  expect(json('.mcp.json')).toEqual({ mcpServers: { ours: off } });
  expect(await owned()).toBeUndefined();
});

it('keeps every server the user had on a first global run', async () => {
  vi.stubEnv('HOME', root);
  vi.stubEnv('USERPROFILE', root);
  const path = '.cline/data/settings/cline_mcp_settings.json';
  const mine = { mine: MINE, socket: { type: 'ws', url: 'ws://localhost:1' } };
  config('cline', 'mcp', '.agentsmesh/');
  write(path, servers(mine));
  write(MCP, servers(OURS));

  await generate({ global: true });
  expect(json(path).mcpServers).toMatchObject(mine);
  expect(Object.keys(json(path).mcpServers!)).toEqual(['mine', 'socket', 'ours']);
  await expectInSync({ global: true });
});

it('drops only our permission keys from an OpenCode config', async () => {
  config('opencode', 'permissions');
  write('opencode.json', JSON.stringify({ permission: { webfetch: 'ask' } }));
  write('.agentsmesh/permissions.yaml', 'allow: [bash]\ndeny: []\n');
  await generate();
  expect(json('opencode.json')).toEqual({ permission: { webfetch: 'ask', bash: 'allow' } });
  expect(await owned()).toEqual({ 'opencode.json': { permission: ['bash'] } });

  rmSync(join(root, '.agentsmesh/permissions.yaml'));
  await generate();
  expect(json('opencode.json')).toEqual({ permission: { webfetch: 'ask' } });
});

it('gives a plugin the same record', async () => {
  cpSync(join(process.cwd(), 'tests/fixtures/plugins/rich-plugin'), join(root, 'plugin'), {
    recursive: true,
  });
  const source = pathToFileURL(join(root, 'plugin/index.js')).href;
  const yaml = (features: string): string =>
    `version: 1\ntargets: []\nfeatures: [${features}]\nplugins:\n  - id: rich-plugin\n    source: ${source}\npluginTargets: [rich-plugin]\n`;
  write('agentsmesh.yaml', yaml('mcp'));
  write('.rich/mcp.json', servers({ mine: MINE }));
  write(MCP, servers(OURS));

  await generate();
  expect(Object.keys(json('.rich/mcp.json').mcpServers!)).toEqual(['mine', 'ours']);
  expect(await owned()).toEqual({ '.rich/mcp.json': { mcpServers: ['ours'] } });

  write('agentsmesh.yaml', yaml('rules'));
  await generate();
  expect(json('.rich/mcp.json')).toEqual({ mcpServers: { mine: MINE } });
});
