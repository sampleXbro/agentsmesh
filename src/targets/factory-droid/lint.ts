/**
 * Factory Droid-specific lint warnings.
 *
 * Factory Droid has no dedicated ignore file (relies on .gitignore). Hooks are
 * natively supported via .factory/hooks.json. Permissions are natively supported
 * via commandAllowlist/commandDenylist in .factory/settings.json.
 */

import { unsupportedFeature } from '../../core/lint/capability-gap.js';
import { isBestEffortHookEvent } from '../../core/hook-types.js';
import type { CanonicalFiles, LintDiagnostic } from '../../core/types.js';
import { createWarning } from '../../core/lint/shared/helpers.js';
import { acceptsFactoryHook } from './hooks.js';

export const lintIgnore = unsupportedFeature(
  'ignore',
  'factory-droid',
  'Factory Droid has no dedicated ignore file and relies on .gitignore; canonical ignore patterns are not projected.',
);

export function lintHooks(canonical: CanonicalFiles): LintDiagnostic[] {
  const dropped = Object.entries(canonical.hooks ?? {}).filter(
    ([event, entries]) =>
      Array.isArray(entries) &&
      !isBestEffortHookEvent(event, entries) &&
      entries.some((entry) => !acceptsFactoryHook(event, entry)),
  );
  return dropped.length === 0
    ? []
    : [
        createWarning(
          '.agentsmesh/hooks.yaml',
          'factory-droid',
          `Factory does not support these hook events, handlers or matchers: ${dropped.map(([event]) => event).join(', ')}.`,
        ),
      ];
}
