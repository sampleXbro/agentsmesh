/**
 * File system helpers for agentsmesh: atomic write/read/exists/mkdirp.
 * Traversal helpers live in `fs-traverse.ts`; text-encoding helpers in
 * `fs-text-encoding.ts`. Re-exports keep the public API stable.
 */

import { readFile, open, access, mkdir, rm, lstat, type FileHandle } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import { constants, readFileSync } from 'node:fs';
import { FileSystemError } from '../../core/errors.js';
import {
  UTF8_BOM,
  executableModeFor,
  isBinaryPayloadPath,
  normalizeLineEndings,
  payloadEncodingFor,
  shouldNormalizeLineEndings,
} from './fs-text-encoding.js';
import { renameWithRetry } from './rename-retry.js';

export {
  copyDir,
  ensureCacheSymlink,
  readDirRecursive,
  readDirRecursiveNoSymlinks,
} from './fs-traverse.js';
export { executableModeFor } from './fs-text-encoding.js';
export { renameWithRetry, type RenameRetryOptions } from './rename-retry.js';

interface ErrnoLike {
  code?: string;
  message: string;
}

/**
 * Read file as utf-8 string. Strips BOM. Returns null on ENOENT.
 * @param path - Absolute or relative file path
 * @returns File content or null if not found
 */
export async function readFileSafe(path: string): Promise<string | null> {
  try {
    // Binary payloads (skill images, fonts, archives) are read as latin1 so
    // every byte survives; a UTF-8 decode would replace invalid bytes with
    // U+FFFD and corrupt the file before generation ever runs.
    const data = await readFile(path, payloadEncodingFor(path));
    if (isBinaryPayloadPath(path)) return data;
    return data.startsWith(UTF8_BOM) ? data.slice(UTF8_BOM.length) : data;
  } catch (err) {
    const e = err as ErrnoLike;
    if (e.code === 'ENOENT') return null;
    throw new FileSystemError(
      path,
      `Failed to read ${path}: ${e.message}. Ensure the file exists and is readable.`,
      { cause: err, errnoCode: e.code },
    );
  }
}

/**
 * Write content atomically (write to .tmp, then rename).
 * Creates parent directories.
 *
 * Uses an exclusively created temporary file; rename replaces a destination symlink.
 *
 * @param path - Target file path
 * @param content - Content to write
 * @param options - Optional `mode` (POSIX permission bits). When omitted, the
 *   mode is inferred from the path extension via `executableModeFor`; passing
 *   an explicit value overrides that inference.
 */
export async function writeFileAtomic(
  path: string,
  content: string,
  options?: { mode?: number },
): Promise<void> {
  const dir = dirname(path);
  await mkdir(dir, { recursive: true });
  try {
    const info = await lstat(path);
    if (info.isDirectory()) {
      throw new FileSystemError(
        path,
        `Failed to write ${path}: target exists and is a directory. Remove it or choose a different path.`,
        { errnoCode: 'EISDIR' },
      );
    }
  } catch (err) {
    if (err instanceof FileSystemError) throw err;
    const e = err as ErrnoLike;
    if (e.code !== 'ENOENT') throw err;
  }
  const tmpPath = `${path}.tmp-${randomUUID()}`;
  const payload = shouldNormalizeLineEndings(path) ? normalizeLineEndings(content) : content;
  const mode = options?.mode ?? executableModeFor(path);
  let handle: FileHandle | undefined;
  let ownsTemporaryFile = false;
  try {
    handle = await open(tmpPath, 'wx', mode);
    ownsTemporaryFile = true;
    await handle.writeFile(payload, payloadEncodingFor(path));
    if (mode !== undefined) await handle.chmod(mode);
    await handle.close();
    handle = undefined;
    // Retrying rename, not a plain one: on Windows, replacing a destination
    // fails with EPERM while another process is mid-replace of the same path.
    // Unique temp names (the fix for torn content) removed the accidental
    // serialization writers used to get from sharing one `<path>.tmp`, so
    // concurrent writers now genuinely race here. POSIX is a single rename.
    await renameWithRetry(tmpPath, path);
  } catch (err) {
    await handle?.close().catch(() => {});
    if (ownsTemporaryFile) await rm(tmpPath, { force: true }).catch(() => {});
    const e = err as ErrnoLike;
    throw new FileSystemError(
      path,
      `Failed to write ${path}: ${e.message}. Check permissions and disk space.`,
      { cause: err, errnoCode: e.code },
    );
  }
}

/** For a config file: a blank one holds nothing, so it reads like a missing one. */
export async function readNonBlankFile(path: string): Promise<string | null> {
  const text = await readFileSafe(path);
  return text?.trim() === '' ? null : text;
}

/** Read a UTF-8 file synchronously; '' when it cannot be read. */
export function readTextOrEmpty(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

/** Check if path exists. */
export async function exists(path: string): Promise<boolean> {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

/** Create directory recursively. No-op if already exists. */
export async function mkdirp(path: string): Promise<void> {
  await mkdir(path, { recursive: true });
}
