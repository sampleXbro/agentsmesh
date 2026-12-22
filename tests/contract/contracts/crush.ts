import type { TargetPathContract } from './types.js';

export const crushContract: TargetPathContract = {
  generated: [
    '.crush/commands/review.md',
    '.crush/skills/am-agent-code-reviewer/SKILL.md',
    '.crush/skills/am-agent-researcher/SKILL.md',
    '.crush/skills/api-generator/SKILL.md',
    '.crush/skills/api-generator/references/route-checklist.md',
    '.crush/skills/api-generator/template.ts',
    '.crushignore',
    'CRUSH.md',
    'crush.json',
  ],
  imported: [
    '.agentsmesh/agents/code-reviewer.md',
    '.agentsmesh/agents/researcher.md',
    '.agentsmesh/commands/review.md',
    '.agentsmesh/hooks.yaml',
    '.agentsmesh/ignore',
    '.agentsmesh/mcp.json',
    '.agentsmesh/permissions.yaml',
    '.agentsmesh/rules/_root.md',
    '.agentsmesh/skills/api-generator/SKILL.md',
    '.agentsmesh/skills/api-generator/references/route-checklist.md',
    '.agentsmesh/skills/api-generator/template.ts',
  ],
};
