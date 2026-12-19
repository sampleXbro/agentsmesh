import { join } from 'node:path';
import { mkdir, mkdtemp, readdir, rename, rm } from 'node:fs/promises';
import { extractGithubArchive } from './github-archive.js';
import { exists } from '../../utils/filesystem/fs.js';
import { redactUrlSecrets } from '../../utils/output/redact-url-secrets.js';
import { fetchGitRemoteExtend } from './git-remote.js';
import type { FetchRemoteOptions, FetchRemoteResult } from './remote-fetcher.js';
import type { ParsedGitSource } from './remote-source.js';
import type { ParsedGithubSource } from './remote-source.js';

const DEFAULT_MAX_TARBALL_MB = 500;
const MIN_MAX_TARBALL_MB = 1;
const MAX_MAX_TARBALL_MB = 4096;

function resolveMaxTarballBytes(): number {
  const raw = process.env.AGENTSMESH_MAX_TARBALL_MB;
  if (raw === undefined || raw === '') return DEFAULT_MAX_TARBALL_MB * 1024 * 1024;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
    console.warn(
      `[agentsmesh] AGENTSMESH_MAX_TARBALL_MB="${raw}" is not an integer; using default ${DEFAULT_MAX_TARBALL_MB} MiB.`,
    );
    return DEFAULT_MAX_TARBALL_MB * 1024 * 1024;
  }
  if (parsed < MIN_MAX_TARBALL_MB || parsed > MAX_MAX_TARBALL_MB) {
    console.warn(
      `[agentsmesh] AGENTSMESH_MAX_TARBALL_MB=${parsed} is outside [${MIN_MAX_TARBALL_MB}, ${MAX_MAX_TARBALL_MB}]; using default ${DEFAULT_MAX_TARBALL_MB} MiB.`,
    );
    return DEFAULT_MAX_TARBALL_MB * 1024 * 1024;
  }
  return parsed * 1024 * 1024;
}

/**
 * Hard cap on remote tarball size. Defaults to 500 MiB. Override via
 * `AGENTSMESH_MAX_TARBALL_MB` (integer MiB, clamped to [1, 4096]).
 */
export const MAX_TARBALL_BYTES = resolveMaxTarballBytes();

/**
 * Read a `Response` body into memory but abort if the running byte total
 * exceeds `maxBytes`. Honors a non-zero `Content-Length` as a fast-fail
 * before any chunk is read. Falls back to one-shot `arrayBuffer()` when the
 * response has no readable stream (rare, e.g. some test mocks).
 */
export async function readBoundedResponse(res: Response, maxBytes: number): Promise<Uint8Array> {
  // `res.headers` may be absent in mocked test responses; treat missing as no
  // declared length and fall through to the streaming/buffer paths.
  const lenHeader =
    typeof res.headers?.get === 'function' ? res.headers.get('content-length') : null;
  if (lenHeader !== null) {
    const declared = Number(lenHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error(`remote response declared ${declared} bytes; exceeds cap of ${maxBytes}`);
    }
  }
  const stream = res.body;
  if (!stream) {
    const buf = await res.arrayBuffer();
    if (buf.byteLength > maxBytes) {
      throw new Error(`remote response is ${buf.byteLength} bytes; exceeds cap of ${maxBytes}`);
    }
    return new Uint8Array(buf);
  }
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error(`remote response exceeded cap of ${maxBytes} bytes during streaming`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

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
    await extractGithubArchive(tarballBytes, staging, maxExpandedBytes);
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
    return { resolvedPath: join(extractDir, topDir), version: tag };
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => {});
  }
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
