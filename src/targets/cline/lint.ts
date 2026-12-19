/**
 * Cline-specific lint hooks.
 */

import { isBestEffortHookEvent } from '../../core/hook-types.js';
import { acceptsClineHook } from './hook-generator.js';
import type { CanonicalFiles, LintDiagnostic } from '../../core/types.js';
import { createWarning } from '../../core/lint/shared/helpers.js';

export function lintCommands(canonical: CanonicalFiles): LintDiagnostic[] {
  return canonical.commands
    .filter((command) => command.description.length > 0 || command.allowedTools.length > 0)
    .map((command) =>
      createWarning(
        command.source,
        'cline',
        'cline workflow files are plain Markdown; command description and allowed-tools metadata are not projected.',
      ),
    );
}

export function lintHooks(canonical: CanonicalFiles): LintDiagnostic[] {
  const skipped = Object.entries(canonical.hooks ?? {}).filter(
    ([event, entries]) =>
      Array.isArray(entries) &&
      !isBestEffortHookEvent(event, entries) &&
      entries.some((entry) => !acceptsClineHook(event, entry)),
  );
  return skipped.length === 0
    ? []
    : [
        createWarning(
          '.agentsmesh/hooks.yaml',
          'cline',
          `Cline hook dispatchers cannot project unsupported events, prompt hooks, or invalid/unsupported matchers: ${skipped.map(([event]) => event).join(', ')}.`,
        ),
      ];
}

export function lintPermissions(canonical: CanonicalFiles): LintDiagnostic[] {
  if (!canonical.permissions) return [];
  const { allow = [], deny = [], ask = [] } = canonical.permissions;
  if (allow.length === 0 && deny.length === 0 && ask.length === 0) return [];
  return [
    createWarning(
      '.agentsmesh/permissions.yaml',
      'cline',
      'cline has no dedicated permissions file in either scope; canonical allow/deny/ask rules are not projected. ' +
        'Approval is controlled via the --auto-approve CLI flag, the CLINE_COMMAND_PERMISSIONS environment variable ' +
        "(JSON allow/deny command-glob policy), or the extension UI's Auto Approve / YOLO Mode — set these directly.",
    ),
  ];
}
