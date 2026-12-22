import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildOutputChecksums } from '../../../../src/config/core/lock-outputs.js';
import { writeLock } from '../../../../src/config/core/lock.js';
import { isPristineLockedOutput } from '../../../../src/core/generate/pristine-output.js';

const PATH = '.tool/hooks.json';
const CONTENT = '{\n  "a": 1\n}\n';
let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'am-pristine-'));
  mkdirSync(join(root, '.agentsmesh'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

async function lock(path: string | null): Promise<void> {
  await writeLock(join(root, '.agentsmesh'), {
    generatedAt: '',
    generatedBy: '',
    libVersion: '',
    checksums: {},
    extends: {},
    packs: {},
    ...(path === null
      ? {}
      : {
          outputs: buildOutputChecksums([
            { target: 't', path, content: CONTENT, status: 'created' },
          ]),
        }),
  });
}

describe('isPristineLockedOutput', () => {
  it('is true for the recorded content, whatever its line endings or BOM', async () => {
    await lock(PATH);
    expect(await isPristineLockedOutput(root, PATH, CONTENT)).toBe(true);
    const windows = `\uFEFF${CONTENT.replaceAll('\n', '\r\n')}`;
    expect(await isPristineLockedOutput(root, PATH, windows)).toBe(true);
  });

  it('is false for edited content', async () => {
    await lock(PATH);
    expect(await isPristineLockedOutput(root, PATH, `${CONTENT} `)).toBe(false);
  });

  it('is false without a record of the file, of any output, or without a lock', async () => {
    expect(await isPristineLockedOutput(root, PATH, CONTENT)).toBe(false);
    await lock(null);
    expect(await isPristineLockedOutput(root, PATH, CONTENT)).toBe(false);
    await lock('other.json');
    expect(await isPristineLockedOutput(root, PATH, CONTENT)).toBe(false);
  });
});
