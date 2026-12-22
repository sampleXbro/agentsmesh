/** Lint for tools that take a hook timeout only in whole seconds. */
import { AB_HOOKS } from '../../canonical-paths.js';
import { getHookCommand, toWholeSeconds } from '../../hook-command.js';
import type { CanonicalFiles, HookEntry, LintDiagnostic } from '../../types.js';
import { createWarning } from './helpers.js';

/** At most one warning; it names every written hook whose timeout generation rounds up. */
export function lintRoundedTimeouts(
  canonical: CanonicalFiles,
  target: string,
  toolName: string,
  isWritten: (event: string, entry: HookEntry) => boolean,
): LintDiagnostic[] {
  const rounded = Object.entries(canonical.hooks ?? {}).flatMap(([event, entries]) =>
    (Array.isArray(entries) ? entries : [])
      .filter((entry) => isWritten(event, entry))
      .flatMap((entry) => {
        const seconds = toWholeSeconds(entry.timeout);
        return seconds === undefined || seconds === entry.timeout
          ? []
          : [`${event} "${getHookCommand(entry)}" (${entry.timeout} to ${seconds})`];
      }),
  );
  if (rounded.length === 0) return [];
  const message = `${toolName} takes hook timeouts in whole seconds, so these are rounded up: ${rounded.join(', ')}.`;
  return [createWarning(AB_HOOKS, target, message)];
}
