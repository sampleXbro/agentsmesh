/**
 * Some tools read one config from several places (`opencode.json`,
 * `.opencode/opencode.jsonc`, ...). Generation must write the one the user
 * already has, and must not guess when there are several.
 */

import { lstat, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { GenerateResult } from '../../core/result-types.js';
import { resolvesInsideRootSync } from '../../utils/filesystem/path-containment.js';

interface ConfigCandidate {
  readonly path: string;
  readonly isWritable: boolean;
  /** Two candidates are one file when a folder links to the other. */
  readonly realPath: string;
}

/** Null when nothing is there. A linked folder is fine while it stays inside the root. */
async function inspectCandidate(root: string, path: string): Promise<ConfigCandidate | null> {
  const file = join(root, path);
  try {
    const stat = await lstat(file);
    const isWritable = stat.isFile() && resolvesInsideRootSync(root, dirname(file));
    return { path, isWritable, realPath: stat.isFile() ? await realpath(file) : file };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw error;
  }
}

export interface SoleConfigOutput {
  readonly target: string;
  readonly toolName: string;
  /** Candidates relative to the root, the default one first. */
  readonly paths: readonly string[];
  readonly content: string;
}

/**
 * The output for the one config file that exists, or for the default path. When
 * there is no safe choice every existing candidate is skipped, so none of them
 * loses what an earlier run wrote there.
 */
export async function emitToSoleConfig(
  root: string,
  { target, toolName, paths, content }: SoleConfigOutput,
): Promise<GenerateResult[]> {
  const found = await Promise.all(paths.map((path) => inspectCandidate(root, path)));
  const present = found
    .filter((candidate) => candidate !== null)
    .filter(({ realPath }, index, all) => index === all.findIndex((c) => c.realPath === realPath));
  const names = present.map(({ path }) => path).join(', ');
  let skipReason: string | undefined;
  if (present.some(({ isWritable }) => !isWritable)) {
    skipReason = `${toolName} config path is not a regular file, or its folder links to a place outside the root: ${names}.`;
  } else if (present.length > 1) {
    skipReason = `${toolName} has several config files: ${names}. Keep one, then generate again.`;
  }
  return skipReason === undefined
    ? [{ target, path: present[0]?.path ?? paths[0]!, content, status: 'created' }]
    : present.map(({ path }) => ({ target, path, content: '', status: 'skipped', skipReason }));
}
