/**
 * Rovo Dev-specific lint hooks.
 *
 * Rovo Dev does not support ignore as a standalone config file.
 * Hooks and permissions are written to `~/.rovodev/config.yml` by
 * emitScopedSettings (global only). MCP has no project-level config file either,
 * only `~/.rovodev/mcp_config.json`. Subagents are linted in `agents.ts`.
 */

import { unsupportedFeature } from '../../core/lint/capability-gap.js';
import type { CanonicalFiles, LintDiagnostic } from '../../core/types.js';
import type { TargetLayoutScope } from '../catalog/target-descriptor.js';
import { createWarning } from '../../core/lint/shared/helpers.js';
import { acceptsRovoPermission, blockedRovoRules } from './permissions.js';

export const lintIgnore = unsupportedFeature(
  'ignore',
  'rovodev',
  'Rovo Dev has no dedicated ignore file and relies on .gitignore; canonical ignore patterns are not projected.',
);

export function lintMcp(canonical: CanonicalFiles, options?: unknown): LintDiagnostic[] {
  const scope = (options as { scope?: TargetLayoutScope } | undefined)?.scope;
  if (scope === 'global') return [];
  if (!canonical.mcp || Object.keys(canonical.mcp.mcpServers).length === 0) return [];
  return [
    createWarning(
      '.agentsmesh/mcp.json',
      'rovodev',
      'Rovo Dev only reads MCP servers from ~/.rovodev/mcp_config.json (global); project-level MCP is not projected.',
    ),
  ];
}

export function lintPermissions(canonical: CanonicalFiles, options?: unknown): LintDiagnostic[] {
  const permissions = canonical.permissions;
  if (!permissions) return [];
  const all = [
    ...(permissions.allow ?? []),
    ...(permissions.deny ?? []),
    ...(permissions.ask ?? []),
  ];
  if (!all.length) return [];
  const scope = (options as { scope?: TargetLayoutScope } | undefined)?.scope;
  if (scope !== 'global') {
    return [
      createWarning(
        '.agentsmesh/permissions.yaml',
        'rovodev',
        'Rovo Dev CLI permission rules are user-scoped; project permissions are not projected.',
      ),
    ];
  }
  const unsupported = all.filter((rule) => !acceptsRovoPermission(rule));
  const blocked = blockedRovoRules(permissions).map((rule) => rule.trim());
  const messages = [
    ...(unsupported.length > 0
      ? [`Rovo Dev cannot represent these canonical permission rules: ${unsupported.join(', ')}.`]
      : []),
    ...(blocked.length > 0
      ? [
          `Rovo Dev does not get these permission rules, because a Bash deny already blocks them: ${blocked.join(', ')}.`,
        ]
      : []),
  ];
  return messages.map((message) =>
    createWarning('.agentsmesh/permissions.yaml', 'rovodev', message),
  );
}
