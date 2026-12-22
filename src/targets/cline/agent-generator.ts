/** One YAML-frontmatter + Markdown system-prompt file per current Cline SDK agent. */
import { serializeFrontmatter } from '../../utils/text/markdown.js';
import type { CanonicalFiles } from '../../core/types.js';
import { CLINE_AGENTS_DIR } from './constants.js';
import type { RulesOutput } from './generator.js';
import { toCanonicalTools, toClineTools } from './tool-names.js';

function isSameList(a: readonly string[], b: readonly string[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** `tools: []` stays: without the key Cline gives the agent every tool. */
function toolFields(tools: readonly string[]): Record<string, unknown> {
  if (tools.length === 0) return {};
  const native = toClineTools(tools);
  return isSameList(toCanonicalTools(native), tools)
    ? { tools: native }
    : { tools: native, 'x-agentsmesh-tools': tools };
}

function buildAgentEntry(agent: CanonicalFiles['agents'][number]): Record<string, unknown> {
  const entry: Record<string, unknown> = { name: agent.name };
  entry.description = agent.description.trim() || agent.name;
  if (agent.model) entry['x-agentsmesh-model'] = agent.model;
  Object.assign(entry, toolFields(agent.tools));
  if (agent.maxTurns > 0) entry.maxIterations = agent.maxTurns;

  // Extension keys — round-trippable via agent-importer's EXTENSION_KEYS map
  if (agent.disallowedTools.length > 0) {
    entry['x-agentsmesh-disallowed-tools'] = agent.disallowedTools;
  }
  if (agent.permissionMode) entry['x-agentsmesh-permission-mode'] = agent.permissionMode;
  if (agent.mcpServers.length > 0) entry['x-agentsmesh-mcp-servers'] = agent.mcpServers;
  if (Object.keys(agent.hooks).length > 0) entry['x-agentsmesh-hooks'] = agent.hooks;
  if (agent.skills.length > 0) entry.skills = agent.skills;
  if (agent.memory) entry['x-agentsmesh-memory'] = agent.memory;

  return entry;
}

export function generateAgents(canonical: CanonicalFiles): RulesOutput[] {
  return canonical.agents
    .filter((agent) => agent.body.trim())
    .map((agent) => ({
      path: `${CLINE_AGENTS_DIR}/${agent.name}.yaml`,
      content: serializeFrontmatter(buildAgentEntry(agent), agent.body.trim()),
    }));
}
