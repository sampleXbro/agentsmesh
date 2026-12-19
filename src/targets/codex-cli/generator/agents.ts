import type { CanonicalAgent, CanonicalFiles } from '../../../core/types.js';
import { CODEX_AGENTS_DIR } from '../constants.js';
import type { RulesOutput } from './types.js';

export function generateAgents(canonical: CanonicalFiles): RulesOutput[] {
  return canonical.agents.map((agent) => ({
    path: `${CODEX_AGENTS_DIR}/${agent.name}.toml`,
    content: serializeAgentToCodexToml(agent),
  }));
}

function serializeAgentToCodexToml(agent: CanonicalAgent): string {
  const lines: string[] = [];
  lines.push(`name = ${JSON.stringify(agent.name)}`);
  // The documented standalone format requires a description, even when the
  // canonical source omitted it. Sandbox, permissions and MCP are inherited.
  lines.push(`description = ${JSON.stringify(agent.description.trim() || agent.name)}`);
  if (agent.model) {
    lines.push(`model = ${JSON.stringify(agent.model)}`);
  }
  const body = agent.body.trim() || '';
  if (body.includes("'''")) {
    const escaped = body.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    lines.push(`developer_instructions = """\n${escaped}\n"""`);
  } else {
    lines.push(`developer_instructions = '''\n${body}\n'''`);
  }
  if (agent.disallowedTools.some((tool) => tool === 'Bash')) {
    lines.push('', '[features]', 'shell_tool = false');
  }
  return lines.join('\n') + '\n';
}
