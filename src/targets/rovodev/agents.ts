/** Markdown subagents as documented by Atlassian for `.rovodev/subagents/`. */

import type { CanonicalAgent, CanonicalFiles, LintDiagnostic } from '../../core/types.js';
import { createWarning } from '../../core/lint/shared/helpers.js';
import { serializeFrontmatter } from '../../utils/text/markdown.js';
import type { FeatureGeneratorOutput } from '../catalog/target.interface.js';
import { subagentTools } from './agent-tools.js';
import { ROVODEV_AGENTS_DIR, ROVODEV_TARGET } from './constants.js';
import { ROVO_SUBAGENT_TOOLS } from './tool-names.js';

export function generateAgents(canonical: CanonicalFiles): FeatureGeneratorOutput[] {
  return canonical.agents.flatMap((agent) => {
    const tools = subagentTools(agent);
    if (tools?.length === 0) return [];
    const frontmatter = {
      name: agent.name,
      description: agent.description.trim() || agent.name,
      ...(tools && { tools }),
    };
    return [
      {
        path: `${ROVODEV_AGENTS_DIR}/${agent.name}.md`,
        content: serializeFrontmatter(frontmatter, agent.body.trim()),
      },
    ];
  });
}

/** Canonical settings a Rovo Dev subagent file has no field for. */
function hasUnmappedSettings(agent: CanonicalAgent): boolean {
  return Boolean(
    agent.model ||
    agent.permissionMode ||
    agent.maxTurns ||
    agent.mcpServers.length ||
    Object.keys(agent.hooks).length ||
    agent.skills.length ||
    agent.memory ||
    agent.disallowedTools.length,
  );
}

function agentWarning(agent: CanonicalAgent): string | null {
  if (subagentTools(agent)?.length === 0) {
    const names = agent.tools.length > 0 ? ` (${agent.tools.join(', ')})` : '';
    return `Rovo Dev subagent "${agent.name}" is not written, because it can get none of its tools${names}. Without a tools list it could use every tool.`;
  }
  const dropped = agent.tools.filter((tool) => !ROVO_SUBAGENT_TOOLS.has(tool));
  if (dropped.length === 0 && !hasUnmappedSettings(agent)) return null;
  return (
    'Rovo Dev subagents receive a native tools list, not canonical per-agent settings or restrictions.' +
    (dropped.length > 0 ? ` Unmapped tools: ${dropped.join(', ')}.` : '')
  );
}

export function lintAgents(canonical: CanonicalFiles): LintDiagnostic[] {
  return canonical.agents.flatMap((agent) => {
    const message = agentWarning(agent);
    return message === null ? [] : [createWarning(agent.source, ROVODEV_TARGET, message)];
  });
}
