/** Results for hooks that are not installed because the user's file cannot take them. */
import type { GenerateResult } from '../result-types.js';

export interface SkippedFileArgs {
  readonly target: string;
  readonly path: string;
  /** The file on disk; null when it is missing. */
  readonly before: string | null;
}

export interface SkippedHooksArgs extends SkippedFileArgs {
  readonly ownershipPath: string;
  readonly beforeOwnership: string | null;
  readonly reason: string;
}

export function skippedFile(
  { target, path, before }: SkippedFileArgs,
  skipReason: string,
): GenerateResult {
  return { target, path, content: before ?? '', status: 'skipped', skipReason };
}

/**
 * Results of a run that must not touch the native hooks file. The ownership
 * record is reported unchanged, or stale cleanup would delete it and the
 * generated groups could never be revoked again.
 */
export function skippedHookResults(args: SkippedHooksArgs): GenerateResult[] {
  const { target, ownershipPath, beforeOwnership, reason } = args;
  const skipped = skippedFile(args, reason);
  if (beforeOwnership === null) return [skipped];
  return [
    skipped,
    {
      target,
      path: ownershipPath,
      content: beforeOwnership,
      currentContent: beforeOwnership,
      status: 'unchanged',
    },
  ];
}

/**
 * One skipped result when the user's `hooks.json` has no list for some of the
 * generated events. The other events are still written to the same file.
 */
export function skippedEvents(
  file: SkippedFileArgs,
  toolName: string,
  users: Readonly<Record<string, unknown>>,
  generated: Readonly<Record<string, unknown>>,
): GenerateResult[] {
  const events = Object.keys(generated).filter(
    (event) => users[event] !== undefined && !Array.isArray(users[event]),
  );
  if (events.length === 0) return [];
  const list = events.join(', ');
  const reason = `${toolName} hooks.json has a value that is not a list for ${list}, so canonical hooks for ${list} are not written. Make it a list or remove it, then generate again.`;
  return [skippedFile(file, reason)];
}
