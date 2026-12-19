import type { CanonicalFiles, LintDiagnostic } from '../../core/types.js';
import { createWarning } from '../../core/lint/shared/helpers.js';

export function lintCommands(canonical: CanonicalFiles): LintDiagnostic[] {
  return canonical.commands
    .filter((command) => command.description || command.allowedTools.length)
    .map((command) =>
      createWarning(
        command.source,
        'crush',
        'Crush native commands are plain Markdown; description and allowed-tools are not enforced.',
      ),
    );
}
