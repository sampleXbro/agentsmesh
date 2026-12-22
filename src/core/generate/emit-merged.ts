/**
 * The one place a generated file enters the run: read what is on disk, fold the
 * new content in, and replace any pending result for the same target and path.
 * Status and `currentContent` come from the merged value, never from a generator.
 */

import { join } from 'node:path';
import type { GenerateResult } from '../types.js';
import { readFileSafe } from '../../utils/filesystem/fs.js';
import { createOwnedEntryLedger } from './keyed-entry-ownership.js';
import { LeaveFileAloneError, leftAloneReason } from './left-alone.js';
import type { OutputMergeOptions } from './merge-policy.js';

export function computeStatus(existing: string | null, content: string): GenerateResult['status'] {
  if (existing === null) return 'created';
  if (existing !== content) return 'updated';
  return 'unchanged';
}

export interface MergedOutput {
  readonly target: string;
  /** Final path; no layout rewrite applies any more. */
  readonly path: string;
  readonly content: string;
  readonly notices?: string[];
  readonly isCleanup?: boolean;
}

export async function emitMergedResult(
  results: GenerateResult[],
  output: MergedOutput,
  projectRoot: string,
  options?: OutputMergeOptions,
): Promise<void> {
  const { target, path } = output;
  const existing = await readFileSafe(join(projectRoot, path));
  const pendingIdx = results.findIndex(
    (r) => r.path === path && r.target === target && r.status !== 'skipped',
  );
  const pending = pendingIdx >= 0 ? results[pendingIdx] : undefined;
  const previous = options?.previousOwned?.[path];
  const ledger = createOwnedEntryLedger(previous, pending?.ownedEntries);
  const merge = options?.mergeContent;
  // A blank file holds nothing to keep, and not every merger can parse it.
  const base = existing?.trim() === '' ? null : existing;
  const skip = (skipReason: string): void => {
    results.push({ target, path, content: '', status: 'skipped', skipReason });
  };
  let content: string;
  try {
    content = merge?.(base, pending, output.content, path, ledger) ?? output.content;
  } catch (error) {
    if (error instanceof LeaveFileAloneError) return skip(error.message);
    throw error;
  }
  if (merge && existing !== null && content === existing && content !== output.content) {
    const reason = leftAloneReason(path, existing, output.content, (other) =>
      merge(other, undefined, output.content, path, createOwnedEntryLedger(previous)),
    );
    if (reason !== undefined) return skip(reason);
  }
  const ownedEntries = ledger.claimed();
  const notices = [...(pending?.notices ?? []), ...(output.notices ?? [])];
  const isCleanup = output.isCleanup === true && (!pending || pending.isCleanup === true);
  if (pendingIdx >= 0) results.splice(pendingIdx, 1);
  results.push({
    target,
    path,
    content,
    currentContent: existing ?? undefined,
    status: computeStatus(existing, content),
    ...(notices.length > 0 ? { notices } : {}),
    ...(isCleanup ? { isCleanup } : {}),
    ...(ownedEntries ? { ownedEntries } : {}),
  });
}
