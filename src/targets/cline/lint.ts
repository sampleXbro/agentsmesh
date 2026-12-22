/**
 * Cline-specific lint hooks.
 */

import { isBestEffortHookEvent } from '../../core/hook-types.js';
import { toWholeSeconds } from '../../core/hook-command.js';
import type { CanonicalFiles, LintDiagnostic } from '../../core/types.js';
import { createWarning } from '../../core/lint/shared/helpers.js';
import type { TargetLayoutScope } from '../catalog/target-descriptor.js';
import { CLINE_GLOBAL_MCP_SETTINGS } from './constants.js';
import { acceptsClineHook } from './hook-generator.js';
import { toolsStillAllowed, toolsWithoutClineId } from './tool-names.js';

/** Cline kills a hook file after this time, and one file runs all hooks of an event. */
const HOOK_FILE_SECONDS = 120;
/** Other events run in the background, without a limit. */
const LIMITED_EVENTS = ['PreToolUse', 'PostToolUse'];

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

function lintHookTimeouts(canonical: CanonicalFiles): LintDiagnostic[] {
  return LIMITED_EVENTS.flatMap((event) => {
    const entries = canonical.hooks?.[event];
    if (!Array.isArray(entries)) return [];
    const total = entries
      .filter((entry) => acceptsClineHook(event, entry))
      .reduce((sum, entry) => sum + (toWholeSeconds(entry.timeout) ?? 0), 0);
    if (total <= HOOK_FILE_SECONDS) return [];
    return [
      createWarning(
        '.agentsmesh/hooks.yaml',
        'cline',
        `Cline stops a hook file after ${HOOK_FILE_SECONDS} seconds, but the ${event} timeouts add up to ${total} seconds. ` +
          'The tool call then goes on as if no hook had run.',
      ),
    ];
  });
}

export function lintHooks(canonical: CanonicalFiles): LintDiagnostic[] {
  const skipped = Object.entries(canonical.hooks ?? {}).filter(
    ([event, entries]) =>
      Array.isArray(entries) &&
      !isBestEffortHookEvent(event, entries) &&
      entries.some((entry) => !acceptsClineHook(event, entry)),
  );
  const unsupported =
    skipped.length === 0
      ? []
      : [
          createWarning(
            '.agentsmesh/hooks.yaml',
            'cline',
            `Cline hook dispatchers cannot project unsupported events, prompt hooks, or invalid/unsupported matchers: ${skipped.map(([event]) => event).join(', ')}.`,
          ),
        ];
  return [...unsupported, ...lintHookTimeouts(canonical)];
}

export function lintMcp(canonical: CanonicalFiles, options?: unknown): LintDiagnostic[] {
  const scope = (options as { scope?: TargetLayoutScope } | undefined)?.scope;
  if (scope === 'global') return [];
  if (!canonical.mcp || Object.keys(canonical.mcp.mcpServers).length === 0) return [];
  return [
    createWarning(
      '.agentsmesh/mcp.json',
      'cline',
      `Cline reads MCP servers only from its global settings file, ~/${CLINE_GLOBAL_MCP_SETTINGS}. ` +
        'Project servers are not written; add them to the global canonical config and run `agentsmesh generate --global`.',
    ),
  ];
}

export function lintAgents(canonical: CanonicalFiles): LintDiagnostic[] {
  return canonical.agents.flatMap((agent) => {
    if (!agent.body.trim()) {
      return [
        createWarning(
          agent.source,
          'cline',
          'Cline does not load an agent with an empty prompt, so it is not written.',
        ),
      ];
    }
    const unknown = toolsWithoutClineId(agent.tools);
    const allowed = toolsStillAllowed(agent.tools, agent.disallowedTools);
    return [
      ...(unknown.length > 0
        ? [`Cline has no tool for ${unknown.join(', ')}; the agent runs without them.`]
        : []),
      ...(allowed.length > 0
        ? [
            `Cline cannot block single tools, so disallowedTools (${allowed.join(', ')}) has no effect. ` +
              'List only the tools the agent may use in `tools`.',
          ]
        : []),
    ].map((message) => createWarning(agent.source, 'cline', message));
  });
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
