/**
 * Branch coverage for src/targets/augment-code/settings-helpers.ts:
 * - JSON.parse catch (line 74).
 * - missing file → no-op.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parse } from 'yaml';
import {
  importAugmentIgnore,
  importAugmentSettings,
} from '../../../../src/targets/augment-code/settings-helpers.js';
import type { ImportResult } from '../../../../src/core/types.js';

let projectRoot = '';

beforeEach(() => {
  projectRoot = mkdtempSync(join(tmpdir(), 'am-augment-sett-'));
});

afterEach(() => {
  rmSync(projectRoot, { recursive: true, force: true });
});

describe('importAugmentSettings — branch coverage', () => {
  it('returns silently when settings.json file is missing', async () => {
    const results: ImportResult[] = [];
    await importAugmentSettings(projectRoot, '.augment/settings.json', results);
    expect(results).toEqual([]);
  });

  it('returns silently when settings.json is invalid JSON (catch branch)', async () => {
    mkdirSync(join(projectRoot, '.augment'), { recursive: true });
    writeFileSync(join(projectRoot, '.augment', 'settings.json'), '{ broken');
    const results: ImportResult[] = [];
    await importAugmentSettings(projectRoot, '.augment/settings.json', results);
    expect(results).toEqual([]);
  });

  it('imports mcpServers object when present', async () => {
    mkdirSync(join(projectRoot, '.augment'), { recursive: true });
    writeFileSync(
      join(projectRoot, '.augment', 'settings.json'),
      JSON.stringify({ mcpServers: { srv: { command: 'node', args: [], env: {} } } }),
    );
    const results: ImportResult[] = [];
    await importAugmentSettings(projectRoot, '.augment/settings.json', results);
    expect(results.find((r) => r.feature === 'mcp')).toBeDefined();
  });

  it('skips mcpServers when it is null', async () => {
    mkdirSync(join(projectRoot, '.augment'), { recursive: true });
    writeFileSync(
      join(projectRoot, '.augment', 'settings.json'),
      JSON.stringify({ mcpServers: null }),
    );
    const results: ImportResult[] = [];
    await importAugmentSettings(projectRoot, '.augment/settings.json', results);
    expect(results.find((r) => r.feature === 'mcp')).toBeUndefined();
  });
});

describe('Augment settings import with mixed native policies', () => {
  function writeSettings(data: unknown): void {
    mkdirSync(join(projectRoot, '.augment'), { recursive: true });
    writeFileSync(join(projectRoot, '.augment/settings.json'), JSON.stringify(data));
  }

  it('imports only representable tool decisions and ignores advanced policy entries', async () => {
    writeSettings({
      toolPermissions: [
        null,
        'invalid',
        {},
        { toolName: 'missing-decision' },
        { toolName: 'wrong-type', permission: true },
        { toolName: 'read', permission: { type: 'allow' } },
        { toolName: 'write', permission: { type: 'deny' } },
        { toolName: 'edit', permission: { type: 'ask-user' } },
        { toolName: 'shell', shellInputRegex: '^pwd$', permission: { type: 'allow' } },
        { toolName: 'unknown', permission: { type: 'webhook-policy' } },
      ],
    });
    const results: ImportResult[] = [];
    await importAugmentSettings(projectRoot, '.augment/settings.json', results);
    expect(results.map(({ feature }) => feature)).toEqual(['permissions']);
    expect(parse(readFileSync(join(projectRoot, '.agentsmesh/permissions.yaml'), 'utf8'))).toEqual({
      allow: ['read'],
      deny: ['write'],
      ask: ['edit'],
    });
  });

  it.each([
    { hooks: {}, toolPermissions: [null] },
    { hooks: [] },
    { hooks: { PreToolUse: false, PostToolUse: [null, 4, { hooks: 'none' }] } },
  ])('does not emit empty hook or permission files from %j', async (data) => {
    writeSettings(data);
    const results: ImportResult[] = [];
    await importAugmentSettings(projectRoot, '.augment/settings.json', results);
    expect(results).toEqual([]);
  });

  it('retains a command timeout and substitutes only a missing matcher', async () => {
    writeSettings({
      hooks: {
        PreToolUse: [
          { hooks: [{ command: 'echo docs', timeout: 2 }, { command: 4 }, {}] },
          { matcher: 'read', hooks: [{ command: 'echo read' }] },
        ],
      },
    });
    const results: ImportResult[] = [];
    await importAugmentSettings(projectRoot, '.augment/settings.json', results);
    expect(results.map(({ feature }) => feature)).toEqual(['hooks']);
    expect(parse(readFileSync(join(projectRoot, '.agentsmesh/hooks.yaml'), 'utf8'))).toEqual({
      PreToolUse: [
        { matcher: '.*', type: 'command', command: 'echo docs', timeout: 2 },
        { matcher: 'read', type: 'command', command: 'echo read' },
      ],
    });
  });

  it('does not create canonical ignore output for missing or comment-only ignore files', async () => {
    const results: ImportResult[] = [];
    await importAugmentIgnore(projectRoot, '.augmentignore', results);
    writeFileSync(join(projectRoot, '.augmentignore'), '# comment\r\n  \r\n');
    await importAugmentIgnore(projectRoot, '.augmentignore', results);
    expect(results).toEqual([]);
  });
});
