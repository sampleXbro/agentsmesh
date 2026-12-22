import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GenerateResult } from '../../../../src/core/types.js';
import { emitToSoleConfig } from '../../../../src/targets/catalog/config-location.js';

const PATHS = ['tool.json', '.tool/tool.json'];
let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'am-config-location-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const emit = (): Promise<GenerateResult[]> =>
  emitToSoleConfig(root, { target: 't', toolName: 'Tool', paths: PATHS, content: 'new' });
const written = (path: string): GenerateResult => ({
  target: 't',
  path,
  content: 'new',
  status: 'created',
});

describe('emitToSoleConfig', () => {
  it('writes the first candidate when none exists', async () => {
    expect(await emit()).toEqual([written('tool.json')]);
  });

  it('writes the one that exists', async () => {
    mkdirSync(join(root, '.tool'));
    writeFileSync(join(root, '.tool/tool.json'), '{}');
    expect(await emit()).toEqual([written('.tool/tool.json')]);
  });

  it('skips every existing candidate when there are several', async () => {
    mkdirSync(join(root, '.tool'));
    for (const path of PATHS) writeFileSync(join(root, path), '{}');
    const skipReason =
      'Tool has several config files: tool.json, .tool/tool.json. Keep one, then generate again.';
    expect(await emit()).toEqual(
      PATHS.map((path) => ({ target: 't', path, content: '', status: 'skipped', skipReason })),
    );
  });

  const skipped = (path: string): GenerateResult[] => [
    {
      target: 't',
      path,
      content: '',
      status: 'skipped',
      skipReason: `Tool config path is not a regular file, or its folder links to a place outside the root: ${path}.`,
    },
  ];

  it('skips a candidate that is a folder', async () => {
    mkdirSync(join(root, 'tool.json'));
    expect(await emit()).toEqual(skipped('tool.json'));
  });

  it.skipIf(process.platform === 'win32')('skips a candidate that is a link itself', async () => {
    writeFileSync(join(root, 'real.json'), '{}');
    symlinkSync(join(root, 'real.json'), join(root, 'tool.json'));
    expect(await emit()).toEqual(skipped('tool.json'));
  });

  it.skipIf(process.platform === 'win32')('stops when it cannot look at a candidate', async () => {
    symlinkSync('.tool', join(root, '.tool'));
    await expect(emit()).rejects.toMatchObject({ code: 'ELOOP' });
  });

  describe('a linked folder', () => {
    const link = (target: string): void => {
      mkdirSync(target, { recursive: true });
      symlinkSync(target, join(root, '.tool'), 'junction');
    };

    it('is fine inside the root', async () => {
      link(join(root, 'dotfiles'));
      expect(await emit()).toEqual([written('tool.json')]);
      writeFileSync(join(root, 'dotfiles/tool.json'), '{}');
      expect(await emit()).toEqual([written('.tool/tool.json')]);
    });

    it('is skipped outside the root when it holds a config', async () => {
      const outside = mkdtempSync(join(tmpdir(), 'am-config-outside-'));
      try {
        link(outside);
        expect(await emit()).toEqual([written('tool.json')]);
        writeFileSync(join(outside, 'tool.json'), '{}');
        expect(await emit()).toEqual(skipped('.tool/tool.json'));
      } finally {
        rmSync(outside, { recursive: true, force: true });
      }
    });

    it('that leads to the other candidate makes no second config file', async () => {
      writeFileSync(join(root, 'tool.json'), '{}');
      symlinkSync(root, join(root, '.tool'), 'junction');
      expect(await emit()).toEqual([written('tool.json')]);
    });
  });
});
