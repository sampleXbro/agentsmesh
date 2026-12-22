import { join } from 'node:path';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { buffer } from 'node:stream/consumers';
import { gzipSync } from 'node:zlib';
import { pack } from 'tar-stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchGithubRemoteExtend } from '../../../src/config/remote/github-remote.js';

const mockFetchGitRemoteExtend = vi.hoisted(() => vi.fn());
const mockTarExtract = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));

vi.mock('../../../src/config/remote/git-remote.js', () => ({
  fetchGitRemoteExtend: mockFetchGitRemoteExtend,
}));

vi.mock('../../../src/config/remote/github-archive.js', () => ({
  extractGithubArchive: mockTarExtract,
}));

function buildCacheKey(provider: string, identifier: string, ref: string): string {
  // Avoid `:` in the path: it's reserved on Windows filenames (NTFS alternate
  // streams) and the cache key is used directly as a directory name.
  const safe = (value: string): string => value.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${safe(provider)}__${safe(identifier)}__${safe(ref)}`;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('fetchGithubRemoteExtend', () => {
  it('rethrows latest-tag lookup failures when default-branch fallback is disabled', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        statusText: 'Not Found',
      }),
    );

    await expect(
      fetchGithubRemoteExtend(
        { org: 'sampleXbro', repo: 'agentsmesh-acrshmp', tag: 'latest' },
        'shared-rules',
        {},
        '/tmp/cache',
        buildCacheKey,
      ),
    ).rejects.toThrow(/Failed to resolve latest release/);

    expect(mockFetchGitRemoteExtend).not.toHaveBeenCalled();
  });

  it('falls back to cloning the default branch when no release exists and the source omitted @tag', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        statusText: 'Not Found',
      }),
    );
    mockFetchGitRemoteExtend.mockResolvedValue({
      resolvedPath: join('/tmp', 'repo'),
      version: 'abc123',
    });

    const result = await fetchGithubRemoteExtend(
      { org: 'sampleXbro', repo: 'agentsmesh-acrshmp', tag: 'latest' },
      'shared-rules',
      {},
      '/tmp/cache',
      buildCacheKey,
      true,
    );

    expect(mockFetchGitRemoteExtend).toHaveBeenCalledWith(
      { url: 'https://github.com/sampleXbro/agentsmesh-acrshmp.git' },
      'shared-rules',
      {},
      '/tmp/cache',
      buildCacheKey,
    );
    expect(result).toEqual({
      resolvedPath: join('/tmp', 'repo'),
      version: 'abc123',
    });
  });

  it('retries GitHub default-branch fallback over SSH when HTTPS clone auth fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        statusText: 'Not Found',
      }),
    );
    mockFetchGitRemoteExtend
      .mockRejectedValueOnce(new Error('https auth failed'))
      .mockResolvedValueOnce({
        resolvedPath: join('/tmp', 'repo'),
        version: 'def456',
      });

    const result = await fetchGithubRemoteExtend(
      { org: 'sampleXbro', repo: 'agentsmesh-acrshmp', tag: 'latest' },
      'shared-rules',
      {},
      '/tmp/cache',
      buildCacheKey,
      true,
    );

    expect(mockFetchGitRemoteExtend.mock.calls).toEqual([
      [
        { url: 'https://github.com/sampleXbro/agentsmesh-acrshmp.git' },
        'shared-rules',
        {},
        '/tmp/cache',
        buildCacheKey,
      ],
      [
        { url: 'ssh://git@github.com/sampleXbro/agentsmesh-acrshmp.git' },
        'shared-rules',
        {},
        '/tmp/cache',
        buildCacheKey,
      ],
    ]);
    expect(result).toEqual({
      resolvedPath: join('/tmp', 'repo'),
      version: 'def456',
    });
  });

  it('uses only the tokenized HTTPS clone URL during default-branch fallback when a token is available', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        statusText: 'Not Found',
      }),
    );
    mockFetchGitRemoteExtend.mockRejectedValueOnce(new Error('token auth failed'));

    await expect(
      fetchGithubRemoteExtend(
        { org: 'sampleXbro', repo: 'agentsmesh-acrshmp', tag: 'latest' },
        'shared-rules',
        { token: 'ghp secret/token' },
        '/tmp/cache',
        buildCacheKey,
        true,
      ),
    ).rejects.toThrow('token auth failed');

    expect(mockFetchGitRemoteExtend.mock.calls).toEqual([
      [
        {
          url: 'https://x-access-token:ghp%20secret%2Ftoken@github.com/sampleXbro/agentsmesh-acrshmp.git',
        },
        'shared-rules',
        { token: 'ghp secret/token' },
        '/tmp/cache',
        buildCacheKey,
      ],
    ]);
  });

  it('returns resolvedPath even when .agentsmesh/ is absent (native format repo)', async () => {
    const cacheDir = join(tmpdir(), 'am-gh-remote-native-test');
    mkdirSync(cacheDir, { recursive: true });

    // latest tag resolves to v1.0.0; tarball download succeeds
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce({ ok: true, json: async () => ({ tag_name: 'v1.0.0' }) })
        .mockResolvedValueOnce({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) }),
    );

    // The archive reader is mocked — instead of real extraction, create the top-level dir manually
    // so findExtractTopDir returns a result (without .agentsmesh/ inside)
    mockTarExtract.mockImplementationOnce(async (_bytes: Uint8Array, cwd: string) => {
      mkdirSync(join(cwd, 'org-repo-v1.0.0'), { recursive: true });
    });

    const result = await fetchGithubRemoteExtend(
      { org: 'org', repo: 'repo', tag: 'latest' },
      'test-extend',
      {},
      cacheDir,
      buildCacheKey,
      false,
    );

    expect(result.version).toBe('v1.0.0');
    expect(result.resolvedPath).toContain('org-repo');
    // No throw — caller handles missing .agentsmesh/

    rmSync(cacheDir, { recursive: true, force: true });
  });

  it('rethrows non-Error tarball-fetch failures verbatim when no cached fallback exists', async () => {
    // First fetch (latest tag) succeeds; second fetch (tarball) rejects with
    // a string. The catch block's `: err` branch must propagate the primitive
    // unwrapped — no `new Error` wrapping, no `redactUrlSecrets` rewrite.
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce({ ok: true, json: async () => ({ tag_name: 'v1.0.0' }) })
        .mockRejectedValueOnce('network-boom-string'),
    );

    await expect(
      fetchGithubRemoteExtend(
        { org: 'org', repo: 'repo', tag: 'latest' },
        'shared-rules',
        { allowOfflineFallback: false },
        '/tmp/cache-nonexistent-am-test',
        buildCacheKey,
        false,
      ),
    ).rejects.toBe('network-boom-string');
  });
});

describe('fetchGithubRemoteExtend with a real archive', () => {
  const SNAPSHOT = 'github__org_repo__v1_0_0';
  let cacheDir: string;
  let warnings: string[];

  beforeEach(async () => {
    cacheDir = mkdtempSync(join(tmpdir(), 'am-gh-remote-real-'));
    warnings = [];
    vi.spyOn(console, 'warn').mockImplementation((message: string) => {
      warnings.push(message);
    });
    const real = await vi.importActual<
      typeof import('../../../src/config/remote/github-archive.js')
    >('../../../src/config/remote/github-archive.js');
    mockTarExtract.mockImplementation(real.extractGithubArchive);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    mockTarExtract.mockResolvedValue(undefined);
    rmSync(cacheDir, { recursive: true, force: true });
  });

  async function archiveOf(names: readonly string[]): Promise<Buffer> {
    const archive = pack();
    for (const name of names) archive.entry({ name }, `new ${name}`);
    archive.finalize();
    return gzipSync(await buffer(archive));
  }

  async function fetchArchive(names: readonly string[], refresh = false): Promise<string> {
    return fetchBytes(await archiveOf(names), refresh);
  }

  async function fetchBytes(bytes: Buffer, refresh: boolean): Promise<string> {
    const response = { ok: true, arrayBuffer: async () => new Uint8Array(bytes).buffer };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
    const result = await fetchGithubRemoteExtend(
      { org: 'org', repo: 'repo', tag: 'v1.0.0' },
      'shared-rules',
      { refresh },
      cacheDir,
      buildCacheKey,
    );
    return result.resolvedPath;
  }

  function seedSnapshot(): string {
    const file = join(cacheDir, SNAPSHOT, 'top', 'old.md');
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, 'old');
    return file;
  }

  it('says nothing when every file was extracted', async () => {
    expect(await fetchArchive(['top/a.md'])).toBe(join(cacheDir, SNAPSHOT, 'top'));
    expect(readdirSync(join(cacheDir, SNAPSHOT, 'top'))).toEqual(['a.md']);
    expect(warnings).toEqual([]);
  });

  it('names the files it left out in one warning', async () => {
    await fetchArchive(['top/a.md', 'top/aux.md', 'top/b\u001b[2J.md']);
    expect(warnings).toEqual([
      '[agentsmesh] Extend "shared-rules": skipped 2 archive entries (links, or names this system cannot store): top/aux.md, top/b?[2J.md',
    ]);
  });

  it('counts one left-out file in the singular', async () => {
    await fetchArchive(['top/a.md', 'top/x.']);
    expect(warnings).toEqual([
      '[agentsmesh] Extend "shared-rules": skipped 1 archive entry (links, or names this system cannot store): top/x.',
    ]);
  });

  it('shortens a long list of left-out files', async () => {
    const bad = Array.from({ length: 7 }, (_, index) => `top/${index}:.md`);
    await fetchArchive(['top/a.md', ...bad]);
    expect(warnings).toEqual([
      '[agentsmesh] Extend "shared-rules": skipped 7 archive entries (links, or names this system cannot store): top/0:.md, top/1:.md, top/2:.md, top/3:.md, top/4:.md (+2 more)',
    ]);
  });

  it('cuts a very long name', async () => {
    await fetchArchive(['top/a.md', `top/${'d/'.repeat(600)}x.md`]);
    expect(warnings).toEqual([
      `[agentsmesh] Extend "shared-rules": skipped 1 archive entry (links, or names this system cannot store): top/${'d/'.repeat(98)}`,
    ]);
  });

  it('keeps the cached snapshot and no staging folder when the new archive is bad', async () => {
    const old = seedSnapshot();
    const cutShort = (await archiveOf(['top/a.md', 'top/b.md'])).subarray(0, -20);
    await expect(fetchBytes(cutShort, true)).rejects.toThrow('unexpected end of file');
    expect(readdirSync(cacheDir)).toEqual([SNAPSHOT]);
    expect(readFileSync(old, 'utf8')).toBe('old');
  });

  it('replaces the cached snapshot after a good download', async () => {
    const old = seedSnapshot();
    await fetchArchive(['top/a.md'], true);
    expect(existsSync(old)).toBe(false);
    expect(readdirSync(cacheDir)).toEqual([SNAPSHOT]);
    expect(readFileSync(join(cacheDir, SNAPSHOT, 'top', 'a.md'), 'utf8')).toBe('new top/a.md');
  });
});
