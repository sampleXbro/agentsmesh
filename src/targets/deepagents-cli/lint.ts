/**
 * Deep Agents CLI-specific lint functions.
 *
 * Deep Agents CLI does not support ignore as a standalone config file.
 * Commands are projected as skills via supportsConversion. Agents are natively
 * supported via `.deepagents/agents/{name}/AGENTS.md`. Hooks v2 is supported
 * in both scopes; only user-level shell permissions are supported.
 */

import { unsupportedFeature } from '../../core/lint/capability-gap.js';
import type { CanonicalFiles, LintDiagnostic } from '../../core/types.js';
import type { TargetLayoutScope } from '../catalog/target-descriptor.js';
import { createWarning } from '../../core/lint/shared/helpers.js';
import { isBestEffortHookEvent } from '../../core/hook-types.js';
import { lintRoundedTimeouts } from '../../core/lint/shared/hook-timeouts.js';
import { acceptsDeepagentsHook } from './native-hooks-format.js';
import { unmappedPermissionEntries } from './permissions-format.js';

/**
 * Project scope has no permission surface at all, so it always warns. Global
 * scope writes `shell.allow_list` in `~/.deepagents/config.toml`, which holds
 * only shell-command allow entries — so it names every canonical entry that
 * cannot be projected (deny, ask, and non-shell allow patterns).
 */
export function lintPermissions(canonical: CanonicalFiles, options?: unknown): LintDiagnostic[] {
  const scope = (options as { scope?: TargetLayoutScope } | undefined)?.scope;
  if (!canonical.permissions) return [];
  const { allow = [], deny = [], ask = [] } = canonical.permissions;
  if (allow.length === 0 && deny.length === 0 && ask.length === 0) return [];

  if (scope !== 'global') {
    return [
      createWarning(
        '.agentsmesh/permissions.yaml',
        'deepagents-cli',
        'Deep Agents CLI reads permissions only from the global ~/.deepagents/config.toml (there is no project config tier); canonical permissions are not projected for the project.',
      ),
    ];
  }

  const unmapped = unmappedPermissionEntries(canonical.permissions);
  const parts = (['allow', 'deny', 'ask'] as const)
    .filter((list) => unmapped[list].length > 0)
    .map((list) => `${list} ${unmapped[list].join(', ')}`);
  if (parts.length === 0) return [];
  return [
    createWarning(
      '.agentsmesh/permissions.yaml',
      'deepagents-cli',
      `Deep Agents CLI ~/.deepagents/config.toml expresses only a shell allow list (shell.allow_list) — it has no deny rules, no ask rules, and no per-tool patterns; these entries are not projected: ${parts.join('; ')}.`,
    ),
  ];
}

export const lintIgnore = unsupportedFeature(
  'ignore',
  'deepagents-cli',
  'Deep Agents CLI has no dedicated ignore file and relies on .gitignore; canonical ignore patterns are not projected.',
);

export function lintHooks(canonical: CanonicalFiles, _options?: unknown): LintDiagnostic[] {
  const dropped = Object.entries(canonical.hooks ?? {}).filter(
    ([event, entries]) =>
      Array.isArray(entries) &&
      !isBestEffortHookEvent(event, entries) &&
      entries.some((entry) => !acceptsDeepagentsHook(event, entry)),
  );
  const warnings = lintRoundedTimeouts(
    canonical,
    'deepagents-cli',
    'Deep Agents',
    acceptsDeepagentsHook,
  );
  if (dropped.length === 0) return warnings;
  return [
    createWarning(
      '.agentsmesh/hooks.yaml',
      'deepagents-cli',
      `Deep Agents Hooks v2 cannot project unsupported events, handlers or matchers: ${dropped.map(([event]) => event).join(', ')}.`,
    ),
    ...warnings,
  ];
}
