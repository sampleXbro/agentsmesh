/**
 * Factory Droid-specific lint warnings.
 *
 * Factory Droid has no dedicated ignore file (relies on .gitignore). Hooks are
 * natively supported via .factory/hooks.json. Permissions are natively supported
 * via commandAllowlist/commandDenylist in .factory/settings.json.
 */

import { AB_HOOKS } from '../../core/canonical-paths.js';
import { unsupportedFeature } from '../../core/lint/capability-gap.js';
import { isBestEffortHookEvent } from '../../core/hook-types.js';
import type { CanonicalFiles, LintDiagnostic } from '../../core/types.js';
import { createWarning } from '../../core/lint/shared/helpers.js';
import { lintRoundedTimeouts } from '../../core/lint/shared/hook-timeouts.js';
import { FACTORY_DROID_TARGET } from './constants.js';
import { acceptsFactoryHook } from './hooks-format.js';

export const lintIgnore = unsupportedFeature(
  'ignore',
  FACTORY_DROID_TARGET,
  'Factory Droid has no dedicated ignore file and relies on .gitignore; canonical ignore patterns are not projected.',
);

export function lintHooks(canonical: CanonicalFiles): LintDiagnostic[] {
  const dropped = Object.entries(canonical.hooks ?? {}).filter(
    ([event, entries]) =>
      Array.isArray(entries) &&
      !isBestEffortHookEvent(event, entries) &&
      entries.some((entry) => !acceptsFactoryHook(event, entry)),
  );
  const rounded = lintRoundedTimeouts(
    canonical,
    FACTORY_DROID_TARGET,
    'Factory Droid',
    acceptsFactoryHook,
  );
  if (dropped.length === 0) return rounded;
  const names = dropped.map(([event]) => event).join(', ');
  const message = `Factory does not support these hook events, handlers or matchers: ${names}.`;
  return [createWarning(AB_HOOKS, FACTORY_DROID_TARGET, message), ...rounded];
}
