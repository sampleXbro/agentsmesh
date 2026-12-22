/**
 * Copilot-specific lint hooks.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { CanonicalFiles, LintDiagnostic, McpServer } from '../../core/types.js';
import type { TargetLayoutScope } from '../catalog/target-descriptor.js';
import {
  createWarning,
  createUnsupportedHookWarning,
  unsupportedHookEventNames,
} from '../../core/lint/shared/helpers.js';
import { parseJsoncObject } from '../../utils/text/jsonc-object.js';
import { isRecord } from '../../utils/types/guards.js';
import { COPILOT_PROJECT_CLI_MCP, COPILOT_ROOT_MCP, COPILOT_TARGET } from './constants.js';
import { importCopilotMcpEntries } from './global-mcp.js';
import { CANONICAL_TO_COPILOT } from './hook-format.js';

/**
 * Copilot CLI's `~/.copilot/permissions-config.json` only records saved
 * tool/directory approval decisions — per docs.github.com/en/copilot/reference/
 * copilot-cli-reference/cli-config-dir-reference, it "doesn't support deny
 * rules, 'ask' rules, default modes, URL rules, tool filtering, or
 * repository-local shared policy." Global scope is capped at 'partial'; this
 * warns instead of generating a file that would overclaim control. There is
 * no project-scope permissions surface at all (capability stays 'none').
 */
export function lintPermissions(canonical: CanonicalFiles, options?: unknown): LintDiagnostic[] {
  const scope = (options as { scope?: TargetLayoutScope } | undefined)?.scope;
  if (scope !== 'global') return [];
  if (!canonical.permissions) return [];
  const { allow = [], deny = [], ask = [] } = canonical.permissions;
  if (allow.length === 0 && deny.length === 0 && ask.length === 0) return [];
  return [
    createWarning(
      '.agentsmesh/permissions.yaml',
      'copilot',
      'Copilot permissions are embedded via hooks permissionRequest and pre-tool allow/deny/ask decisions; standalone permissions config is not generated separately.',
    ),
  ];
}

export function lintCommands(canonical: CanonicalFiles): LintDiagnostic[] {
  return canonical.commands
    .filter((command) => command.allowedTools.length > 0)
    .map((command) =>
      createWarning(
        command.source,
        'copilot',
        'Copilot prompt files do not enforce canonical allowed-tools natively.',
      ),
    );
}

export function lintHooks(canonical: CanonicalFiles): LintDiagnostic[] {
  if (!canonical.hooks || Object.keys(canonical.hooks).length === 0) return [];
  const supported = [...CANONICAL_TO_COPILOT.keys()];
  const diagnostics: LintDiagnostic[] = unsupportedHookEventNames(canonical.hooks, supported).map(
    (event) =>
      createUnsupportedHookWarning(event, 'copilot', supported, {
        unsupportedBy: 'Copilot hooks',
      }),
  );
  const hasEntries = Object.values(canonical.hooks).some(
    (entries) => Array.isArray(entries) && entries.length > 0,
  );
  if (hasEntries) {
    diagnostics.push(
      createWarning(
        '.agentsmesh/hooks.yaml',
        'copilot',
        'copilot hooks are emitted as .github/hooks/scripts/*.sh wrapper scripts with a `#!/usr/bin/env bash` header; they require a POSIX shell (git-bash or WSL) to execute on Windows.',
      ),
    );
  }
  return diagnostics;
}

/** Server name -> its settings, or undefined for one that is switched off or not usable. */
function readServers(root: string, file: string): Map<string, McpServer | undefined> {
  let text: string;
  try {
    text = readFileSync(join(root, file), 'utf8');
  } catch {
    return new Map();
  }
  const raw = parseJsoncObject(text)?.mcpServers;
  if (!isRecord(raw)) return new Map();
  const usable = importCopilotMcpEntries(raw);
  return new Map(Object.keys(raw).map((name) => [name, usable[name]]));
}

/**
 * Copilot CLI lets root `.mcp.json` win over `.github/mcp.json` (docs.github.com,
 * "Adding MCP servers for GitHub Copilot CLI"). Other targets write the same
 * servers to the root file, so only different settings are worth a warning.
 */
export function lintShadowedMcpServers(projectRoot: string): LintDiagnostic[] {
  const winning = readServers(projectRoot, COPILOT_ROOT_MCP);
  const shadowed = [...readServers(projectRoot, COPILOT_PROJECT_CLI_MCP)]
    .filter(([name, server]) => winning.has(name) && !isDeepStrictEqual(winning.get(name), server))
    .map(([name]) => name);
  if (shadowed.length === 0) return [];
  return [
    createWarning(
      COPILOT_ROOT_MCP,
      COPILOT_TARGET,
      `These MCP servers are also in ${COPILOT_PROJECT_CLI_MCP}, with other settings: ${shadowed.join(', ')}. Copilot CLI uses the ones in ${COPILOT_ROOT_MCP}. Remove them there, or make both the same.`,
    ),
  ];
}
