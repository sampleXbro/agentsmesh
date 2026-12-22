/** Lint canonical rules and leftover MCP files for the kilo-code target. */

import { AB_MCP } from '../../core/canonical-paths.js';
import type { CanonicalFiles, LintDiagnostic } from '../../core/types.js';
import { createRuleLinter, type TargetRuleLinter } from '../../core/lint/rule-linter.js';
import { createWarning } from '../../core/lint/shared/helpers.js';
import { KILO_CODE_MCP_FILE, KILO_CODE_TARGET } from './constants.js';
import { readRetiredServers } from './retired-mcp.js';

const lintKiloRules = createRuleLinter(KILO_CODE_TARGET);

/** Kilo still starts servers from the file earlier versions wrote, also removed ones. */
function lintRetiredMcp(canonical: CanonicalFiles, projectRoot: string): LintDiagnostic[] {
  if (canonical.mcp === null) return [];
  const known = canonical.mcp.mcpServers;
  const active = readRetiredServers(projectRoot).active.filter(
    (name) => !Object.hasOwn(known, name),
  );
  if (active.length === 0) return [];
  return [
    createWarning(
      KILO_CODE_MCP_FILE,
      KILO_CODE_TARGET,
      `agentsmesh no longer writes this file, but Kilo Code still starts these servers from it: ${active.join(', ')}. Delete the file, or add the servers to ${AB_MCP}.`,
    ),
  ];
}

export const lintRules: TargetRuleLinter = (canonical, projectRoot, projectFiles, options) => [
  ...lintKiloRules(canonical, projectRoot, projectFiles, options),
  ...(options?.scope === 'global' ? [] : lintRetiredMcp(canonical, projectRoot)),
];
