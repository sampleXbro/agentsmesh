import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  archiveEntryParts,
  extractGithubArchive,
} from '../../../src/config/remote/github-archive.js';
import { writeTarFixture } from '../../helpers/tar-fixture.js';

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
