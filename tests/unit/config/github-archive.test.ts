import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pack, type Headers } from 'tar-stream';
import {
  archiveEntryParts,
  extractGithubArchive,
} from '../../../src/config/remote/github-archive.js';
import { writeTarFixture } from '../../helpers/tar-fixture.js';

interface TarEntry {
  readonly header: Headers;
  readonly body?: string;
}

/** A `.tar.gz` with exactly these entries: `pack()` does not check names or links. */
async function tarball(entries: readonly TarEntry[]): Promise<Buffer> {
  const archive = pack();
  for (const { header, body } of entries) archive.entry(header, body ?? '');
  archive.finalize();
  return gzipSync(await buffer(archive));
}

describe('GitHub archive extraction', () => {
  it('only admits files and directories with portable relative paths', () => {
    expect(archiveEntryParts({ name: './fixture/RULES.md', type: 'file' })).toEqual([
      'fixture',
      'RULES.md',
    ]);
    expect(archiveEntryParts({ name: 'fixture/subdirectory/', type: 'directory' })).toEqual([
      'fixture',
      'subdirectory',
    ]);
    for (const name of ['../file', '/file', 'C:/file', 'fixture\\file', 'fixture/name.']) {
      expect(archiveEntryParts({ name, type: 'file' })).toBeNull();
    }
    for (const type of [
      'symlink',
      'link',
      'fifo',
      'character-device',
      'block-device',
      undefined,
    ] as const) {
      expect(archiveEntryParts({ name: 'fixture/entry', type })).toBeNull();
    }
  });

  it('extracts an ordinary GitHub-style archive and enforces the expansion cap', async () => {
    const root = await mkdtemp(join(tmpdir(), 'am-gh-archive-'));
    try {
      await mkdir(join(root, 'fixture', '.agentsmesh'), { recursive: true });
      await writeFile(join(root, 'fixture', '.agentsmesh', 'README.md'), 'A regular file.');
      const output = join(root, 'seed.tar.gz');
      await writeTarFixture(root, output, 'fixture');
      const archive = await readFile(output);
      const expanded = join(root, 'expanded');
      await mkdir(expanded);
      await extractGithubArchive(archive, expanded, 16 * 1024);
      expect(await readFile(join(expanded, 'fixture', '.agentsmesh', 'README.md'), 'utf8')).toBe(
        'A regular file.',
      );
      const limited = join(root, 'limited');
      await mkdir(limited);
      await expect(extractGithubArchive(archive, limited, 1)).rejects.toThrow('exceeds cap');
      expect(existsSync(join(limited, 'fixture'))).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('hostile and unusual archives', () => {
  let root: string;
  let target: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'am-gh-hostile-'));
    // Deep enough that `../` entries would land inside `root`, where the listing shows them.
    target = join(root, 'cache', 'staging');
    await mkdir(target, { recursive: true });
  });

  afterEach(() => rm(root, { recursive: true, force: true }));

  async function unpack(entries: readonly TarEntry[]): Promise<string[]> {
    const skipped: string[] = [];
    await extractGithubArchive(await tarball(entries), target, 1024 * 1024, (name) =>
      skipped.push(name),
    );
    return skipped;
  }

  /** Every file and link below `root`, so a write outside `target` cannot hide. */
  async function listing(): Promise<string[]> {
    const entries = await readdir(root, { recursive: true, withFileTypes: true });
    return entries
      .filter((entry) => !entry.isDirectory())
      .map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1))
      .map((path) => path.replaceAll('\\', '/'))
      .sort();
  }

  const good: TarEntry = { header: { name: 'top/good.md' }, body: 'good' };
  const only = ['cache/staging/top/good.md'];

  it.each([
    '../evil.md',
    '../../evil.md',
    'top/../../evil.md',
    'top/sub/../evil.md',
    '/etc/am-evil.md',
    '//etc/am-evil.md',
    '..\\evil.md',
    'C:\\evil.md',
    'C:/evil.md',
  ])('never writes %j', async (name) => {
    expect(await unpack([{ header: { name }, body: 'evil' }, good])).toEqual([name]);
    expect(await listing()).toEqual(only);
    expect(existsSync('/etc/am-evil.md')).toBe(false);
  });

  it('does not create links, so a file under a link name stays inside', async () => {
    const link: Headers = { name: 'top/link', type: 'symlink', linkname: '../../..' };
    const hard: Headers = { name: 'top/hard', type: 'link', linkname: '/etc/hosts' };
    const skipped = await unpack([
      { header: link },
      { header: hard },
      { header: { name: 'top/link/evil.md' }, body: 'evil' },
      { header: { name: 'top/hard' }, body: 'plain' },
      good,
    ]);
    expect(skipped).toEqual(['top/link', 'top/hard']);
    expect(await listing()).toEqual([
      'cache/staging/top/good.md',
      'cache/staging/top/hard',
      'cache/staging/top/link/evil.md',
    ]);
    expect(await readFile(join(target, 'top/hard'), 'utf8')).toBe('plain');
  });

  // Windows gives another code for it.
  it.skipIf(process.platform === 'win32')('stops when a file cannot be written', async () => {
    const name = `top/${'n'.repeat(300)}.md`;
    await expect(unpack([{ header: { name }, body: 'x' }])).rejects.toMatchObject({
      code: 'ENAMETOOLONG',
    });
  });

  it('skips and reports names that some systems cannot store', async () => {
    const tooLong = `top/${'d/'.repeat(600)}x.md`;
    const names = ['top/aux.md', 'top/a:b.md', 'top/x.', 'top/nul/in-device-dir.md', tooLong];
    const entries = names.map((name) => ({ header: { name }, body: 'x' }));
    expect(await unpack([...entries, good])).toEqual(names);
    expect(await listing()).toEqual(only);
  });

  it('does not report directories: only files carry content', async () => {
    const dirs = ['./', 'top/', 'top/con/'].map((name) => ({
      header: { name, type: 'directory' as const },
    }));
    expect(await unpack([...dirs, good])).toEqual([]);
    expect(await listing()).toEqual(only);
  });

  it.each([
    ['the same file twice', 'top/a.md', 'top/a.md'],
    ['a file and then a folder', 'top/a', 'top/a/b.md'],
    ['a folder and then a file', 'top/a/b.md', 'top/a'],
  ])('keeps the first and reports the second of %s', async (_label, first, second) => {
    const entries = [first, second].map((name, index) => ({
      header: { name },
      body: `body ${index}`,
    }));
    expect(await unpack([...entries, good])).toEqual([second]);
    expect(await listing()).toEqual([`cache/staging/${first}`, ...only]);
    expect(await readFile(join(target, first), 'utf8')).toBe('body 0');
  });

  it.each([
    ['names that differ only in case', 'top/Readme.md', 'top/README.md'],
    ['folders that differ only in case', 'top/Docs/a.md', 'top/docs/A.md'],
    ['names that differ only in Unicode form', 'top/caf\u00e9.md', 'top/cafe\u0301.md'],
  ])('loads an archive with %s', async (_label, first, second) => {
    await writeFile(join(root, 'probe-\u00e9'), '');
    const sameCase = existsSync(join(root, 'PROBE-\u00e9'));
    const sameForm = existsSync(join(root, 'probe-e\u0301'));
    const clash = first.toLowerCase() === second.toLowerCase() ? sameCase : sameForm;
    await rm(join(root, 'probe-\u00e9'));

    const entries = [first, second].map((name) => ({ header: { name }, body: name }));
    expect(await unpack([...entries, good])).toEqual(clash ? [second] : []);
    expect(await listing()).toHaveLength(clash ? 2 : 3);
    expect(await readFile(join(target, first), 'utf8')).toBe(first);
    expect(await readFile(join(target, second), 'utf8')).toBe(clash ? first : second);
  });

  it('keeps a file when a folder entry of the same name follows', async () => {
    const dir = { header: { name: 'top/good.md/', type: 'directory' as const } };
    expect(await unpack([good, dir])).toEqual([]);
    expect(await listing()).toEqual(only);
    expect(await readFile(join(target, 'top/good.md'), 'utf8')).toBe('good');
  });

  it('accepts a folder entry that is listed twice or after its files', async () => {
    const dir = { header: { name: 'top/', type: 'directory' as const } };
    expect(await unpack([dir, good, dir])).toEqual([]);
    expect(await listing()).toEqual(only);
  });

  it.skipIf(process.platform === 'win32')('drops setuid, setgid and write bits', async () => {
    await unpack([
      { header: { name: 'top/run.sh', mode: 0o4755 }, body: '#!/bin/sh' },
      { header: { name: 'top/open.md', mode: 0o2666 }, body: 'open' },
    ]);
    const mode = async (name: string): Promise<number> =>
      (await stat(join(target, name))).mode & 0o7777;
    const allowed = 0o777 & ~process.umask();
    expect(await mode('top/run.sh')).toBe(0o755 & allowed);
    expect(await mode('top/open.md')).toBe(0o644 & allowed);
  });

  it('stops at the entry cap', async () => {
    const one = pack();
    one.entry({ name: 'top/pipe', type: 'fifo' });
    one.finalize();
    const header = (await buffer(one)).subarray(0, 512);
    const archive = gzipSync(Buffer.alloc(512 * 100_001, header), { level: 1 });
    await expect(extractGithubArchive(archive, target, 1024 ** 3)).rejects.toThrow(
      'Remote archive exceeds cap of 100000 entries',
    );
    expect(await listing()).toEqual([]);
  });
});
