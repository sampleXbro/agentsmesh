import { join } from 'node:path';
import { mkdir, mkdtemp, readdir, rename, rm } from 'node:fs/promises';
import { extractGithubArchive } from './github-archive.js';
import { MAX_MAX_TARBALL_MB, MAX_TARBALL_BYTES, readBoundedResponse } from './tarball-limits.js';
import { exists } from '../../utils/filesystem/fs.js';
import { redactUrlSecrets } from '../../utils/output/redact-url-secrets.js';
import { fetchGitRemoteExtend } from './git-remote.js';
import type { FetchRemoteOptions, FetchRemoteResult } from './remote-fetcher.js';
import type { ParsedGitSource } from './remote-source.js';
import type { ParsedGithubSource } from './remote-source.js';

export { MAX_TARBALL_BYTES, readBoundedResponse } from './tarball-limits.js';

const MAX_LISTED_ENTRIES = 5;
const MAX_LISTED_NAME = 200;

export async function resolveLatestTag(org: string, repo: string, token?: string): Promise<string> {
  const url = `https://api.github.com/repos/${org}/${repo}/releases/latest`;
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await globalThis.fetch(url, { headers });
  if (!res.ok) {
    throw new Error(
      `Failed to resolve latest release for ${org}/${repo}: ${res.status} ${res.statusText}`,
    );
  }
  const data = (await res.json()) as { tag_name?: string };
  if (!data.tag_name || typeof data.tag_name !== 'string') {
    throw new Error(`No tag_name in releases/latest response for ${org}/${repo}`);
  }
  return data.tag_name;
}

export async function fetchGithubRemoteExtend(
  parsed: ParsedGithubSource,
  extendName: string,
  options: FetchRemoteOptions,
  cacheDir: string,
  buildCacheKey: (provider: string, identifier: string, ref: string) => string,
  allowDefaultBranchFallback = false,
): Promise<FetchRemoteResult> {
  const token = options.token ?? process.env.AGENTSMESH_GITHUB_TOKEN;
  const refresh = options.refresh === true;
  let tag = parsed.tag;
  if (tag === 'latest') {
    try {
      tag = await resolveLatestTag(parsed.org, parsed.repo, token);
    } catch (err) {
      if (!allowDefaultBranchFallback) throw err;
      return fetchGithubDefaultBranch(parsed, extendName, options, cacheDir, buildCacheKey, token);
    }
  }
  const cacheKey = buildCacheKey('github', `${parsed.org}/${parsed.repo}`, tag);
  const extractDir = join(cacheDir, cacheKey);

  if (!refresh && (await exists(extractDir))) {
    const topDir = await findExtractTopDir(extractDir);
    if (topDir) return { resolvedPath: join(extractDir, topDir), version: tag };
  }

  const tarballUrl = `https://github.com/${parsed.org}/${parsed.repo}/tarball/${tag}`;
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;

  let tarballBytes: Uint8Array;
  try {
    const res = await globalThis.fetch(tarballUrl, { headers, redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`);
    tarballBytes = await readBoundedResponse(res, MAX_TARBALL_BYTES);
  } catch (err) {
    const allowFallback = options.allowOfflineFallback !== false;
    if (allowFallback && (await exists(extractDir))) {
      const topDir = await findExtractTopDir(extractDir);
      if (topDir) {
        const rawMsg = err instanceof Error ? err.message : String(err);
        console.warn(
          `[agentsmesh] Network failed for ${extendName}; using cached version. Error: ${redactUrlSecrets(rawMsg)}`,
        );
        return { resolvedPath: join(extractDir, topDir), version: tag };
      }
    }
    throw err instanceof Error
      ? Object.assign(new Error(redactUrlSecrets(err.message)), { cause: err.cause })
      : err;
  }

  await mkdir(cacheDir, { recursive: true });
  const staging = await mkdtemp(join(cacheDir, '.extract-'));
  try {
    // Limit both compressed HTTP bytes and decompressed tar data.
    const maxExpandedBytes = Math.min(MAX_TARBALL_BYTES * 8, MAX_MAX_TARBALL_MB * 1024 * 1024);
    const skipped: string[] = [];
    await extractGithubArchive(tarballBytes, staging, maxExpandedBytes, (name) =>
      skipped.push(name),
    );
    const topDir = await findExtractTopDir(staging);
    if (!topDir) {
      throw new Error(
        `Extend "${extendName}": archive has no top-level directory. ` +
          `Expected a single top-level directory inside the archive.`,
      );
    }
    // Never use a partial or invalid download as the cached snapshot.
    await rm(extractDir, { recursive: true, force: true });
    await rename(staging, extractDir);
    warnSkippedEntries(extendName, skipped);
    return { resolvedPath: join(extractDir, topDir), version: tag };
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => {});
  }
}

function warnSkippedEntries(extendName: string, skipped: readonly string[]): void {
  if (skipped.length === 0) return;
  const more = skipped.length - MAX_LISTED_ENTRIES;
  // Archive names are untrusted: cut long ones and keep control characters off the terminal.
  const listed = skipped
    .slice(0, MAX_LISTED_ENTRIES)
    .map((name) => name.slice(0, MAX_LISTED_NAME).replace(/\p{Cc}/gu, '?'))
    .join(', ');
  console.warn(
    `[agentsmesh] Extend "${extendName}": skipped ${skipped.length} archive ` +
      `${skipped.length === 1 ? 'entry' : 'entries'} (links, or names this system cannot store): ` +
      `${listed}${more > 0 ? ` (+${more} more)` : ''}`,
  );
}

async function findExtractTopDir(extractDir: string): Promise<string | null> {
  const entries = await readdir(extractDir, { withFileTypes: true });
  const dirs = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'));
  return dirs.length === 1 ? dirs[0]!.name : null;
}

function buildGithubCloneUrl(org: string, repo: string, token?: string): string {
  if (!token) return `https://github.com/${org}/${repo}.git`;
  return `https://x-access-token:${encodeURIComponent(token)}@github.com/${org}/${repo}.git`;
}

async function fetchGithubDefaultBranch(
  parsed: ParsedGithubSource,
  extendName: string,
  options: FetchRemoteOptions,
  cacheDir: string,
  buildCacheKey: (provider: string, identifier: string, ref: string) => string,
  token?: string,
): Promise<FetchRemoteResult> {
  const cloneUrls = token
    ? [buildGithubCloneUrl(parsed.org, parsed.repo, token)]
    : [
        buildGithubCloneUrl(parsed.org, parsed.repo),
        `ssh://git@github.com/${parsed.org}/${parsed.repo}.git`,
      ];

  let lastError: unknown;
  for (const url of cloneUrls) {
    const gitSource: ParsedGitSource = { url };
    try {
      return await fetchGitRemoteExtend(gitSource, extendName, options, cacheDir, buildCacheKey);
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Failed to clone GitHub default branch');
}
