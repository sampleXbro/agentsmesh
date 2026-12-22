/**
 * Lines for outputs a run refused to write, and for notices about written ones.
 * Shared by generate, diff, convert, the init wizard and the MCP tools.
 */

import type { OutputNotice, SkippedOutput } from '../generate-data.js';

/**
 * Format a generated-output path for user-facing log lines.
 * In global mode the path is resolved against the user home directory, not the
 * project root — prefix with `~/` so users don't misread a log line like
 * `✓ updated .claude/settings.json` as a project-local write.
 */
export function formatDisplayPath(scope: 'project' | 'global', relPath: string): string {
  const posix = relPath.replaceAll('\\', '/');
  return scope === 'global' ? `~/${posix}` : posix;
}

/** One line per skipped output and notice, ready for a warning. */
export function outputWarnings(
  scope: 'project' | 'global',
  data: { readonly skipped?: readonly SkippedOutput[]; readonly notices?: readonly OutputNotice[] },
): string[] {
  return [
    ...(data.skipped ?? []).map(
      ({ path, target, reason }) =>
        `Skipped ${formatDisplayPath(scope, path)} (${target}): ${reason}`,
    ),
    ...(data.notices ?? []).map(
      ({ path, target, message }) => `${formatDisplayPath(scope, path)} (${target}): ${message}`,
    ),
  ];
}
