/** `.cline/mcp.json` was written by earlier versions, but Cline never reads it. */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runGenerate } from '../../../../src/cli/commands/generate.js';

const MCP = '.cline/mcp.json';
const MINE = { command: 'mine', args: [], disabled: true };
const OURS = { type: 'stdio', command: 'npx', args: ['ours'], env: {} };

let root = '';

function write(path: string, value: unknown): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), typeof value === 'string' ? value : JSON.stringify(value));
}

async function generateMcp(): Promise<Array<[string, string]>> {
  const result = await runGenerate({}, root, { printMatrix: false });
  expect(result.exitCode).toBe(0);
  return result.data.files.map((file) => [file.path, file.status]);
}

function readServers(): unknown {
  return JSON.parse(readFileSync(join(root, MCP), 'utf8'));
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'am-cline-project-mcp-'));
  write('agentsmesh.yaml', 'version: 1\ntargets: [cline]\nfeatures: [mcp]\n');
  write('.agentsmesh/mcp.json', { mcpServers: { ours: OURS } });
  write(MCP, { mcpServers: { mine: MINE, ours: OURS } });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('existing .cline/mcp.json', () => {
  it('is left alone when the lock records no server in it', async () => {
    expect(await generateMcp()).toEqual([]);
    expect(readServers()).toEqual({ mcpServers: { mine: MINE, ours: OURS } });
  });

  it('loses only the servers the lock records', async () => {
    write(
      '.agentsmesh/.lock',
      [
        'generated_at: 2026-01-01T00:00:00.000Z',
        'generated_by: test',
        'lib_version: 0.0.0',
        'checksums: {}',
        'extends: {}',
        'packs: {}',
        'owned_entries:',
        `  ${MCP}:`,
        '    mcpServers: [ours]',
        '',
      ].join('\n'),
    );

    expect(await generateMcp()).toEqual([[MCP, 'updated']]);
    expect(readServers()).toEqual({ mcpServers: { mine: MINE } });
    expect(await generateMcp()).toEqual([]);
    expect(readServers()).toEqual({ mcpServers: { mine: MINE } });
  });
});
