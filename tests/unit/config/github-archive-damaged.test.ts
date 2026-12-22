/**
 * A damaged or hostile archive must reject. The parser can fail while the first
 * file is still being opened; an error nobody listens to then ends the process.
 */

import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pack, type Headers } from 'tar-stream';
import { extractGithubArchive } from '../../../src/config/remote/github-archive.js';
import { fetchGithubRemoteExtend } from '../../../src/config/remote/github-remote.js';

const BLOCK = 512;
const LONG = 'x'.repeat(5000);
const CUT = 'Unexpected end of data';
type Entry = readonly [header: Headers, body: string];

async function tar(...entries: readonly Entry[]): Promise<Buffer> {
  const archive = pack();
  for (const [header, body] of entries) archive.entry(header, body);
  archive.finalize();
  return buffer(archive);
}

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'am-gh-damaged-'));
});
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(root, { recursive: true, force: true });
});

const unpack = (bytes: Buffer, maxBytes = 1024 * 1024): Promise<void> =>
  extractGithubArchive(gzipSync(bytes, { level: 1 }), root, maxBytes);

describe('a tar that ends too early', () => {
  it.each<[string, number, readonly Entry[]]>([
    ['inside its only file', BLOCK + 2000, [[{ name: 'top/a.md' }, LONG]]],
    ['right after a file header', BLOCK, [[{ name: 'top/a.md' }, LONG]]],
    [
      'inside a later file',
      BLOCK * 3 + 2000,
      [
        [{ name: 'top/a.md' }, 'ok'],
        [{ name: 'top/b.md' }, LONG],
      ],
    ],
    [
      'inside a file whose name is taken',
      BLOCK * 3 + 2000,
      [
        [{ name: 'top/a.md' }, 'ok'],
        [{ name: 'top/a.md' }, LONG],
      ],
    ],
    [
      'inside a file with an unsafe name',
      BLOCK * 3 + 2000,
      [
        [{ name: 'top/a.md' }, 'ok'],
        [{ name: '../b.md' }, LONG],
      ],
    ],
  ])('is rejected when cut %s', async (_name, length, entries) => {
    await expect(unpack((await tar(...entries)).subarray(0, length))).rejects.toThrow(CUT);
  });
});

it('rejects a file that claims to be larger than its data', async () => {
  const header = { name: 'top/a.md', pax: { size: '999999' } };
  const bytes = await tar([header, 'short']);
  await expect(unpack(bytes)).rejects.toThrow(CUT);
});

it('rejects a folder entry that claims to have content', async () => {
  const [header, content] = [(await tar([{ name: 'top/a.md' }, LONG])).subarray(0, BLOCK), LONG];
  header[156] = '5'.charCodeAt(0);
  const sum = header.reduce((total, byte, i) => total + (i >= 148 && i < 156 ? 32 : byte), 0);
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  await expect(unpack(Buffer.concat([header, Buffer.from(content)]))).rejects.toThrow(
    'Invalid tar header',
  );
});

it('stops at the entry cap also when the entry over it has content', async () => {
  const pipe = (await tar([{ name: 'top/pipe', type: 'fifo' }, ''])).subarray(0, BLOCK);
  const pipes = Buffer.alloc(BLOCK * 100_000, pipe);
  const bytes = Buffer.concat([pipes, await tar([{ name: 'top/a.md' }, LONG])]);
  await expect(unpack(bytes, 1024 ** 3)).rejects.toThrow(
    'Remote archive exceeds cap of 100000 entries',
  );
});

it('leaves nothing in the cache folder', async () => {
  const bytes = gzipSync((await tar([{ name: 'top/a.md' }, LONG])).subarray(0, BLOCK + 2000));
  const response = { ok: true, arrayBuffer: async () => new Uint8Array(bytes).buffer };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
  const source = { org: 'org', repo: 'repo', tag: 'v1.0.0' };
  const key = (): string => 'snapshot';

  await expect(fetchGithubRemoteExtend(source, 'shared', {}, root, key)).rejects.toThrow(CUT);
  expect(readdirSync(root)).toEqual([]);
});
