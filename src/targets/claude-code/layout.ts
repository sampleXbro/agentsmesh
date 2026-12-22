/** Claude Code output layouts for project and global scope. */

import type { TargetLayout } from '../catalog/target-descriptor.js';
import { mirrorSkillsToAgents } from '../catalog/skill-mirror.js';
import { renderClaudeGlobalPrimaryInstructions } from './global-instructions.js';
import {
  CLAUDE_GLOBAL_MCP_JSON,
  CLAUDE_HOOKS_JSON,
  CLAUDE_MCP_JSON,
  CLAUDE_NESTED_ROOT,
  CLAUDE_ROOT,
} from './constants.js';

export const project: TargetLayout = {
  rootInstructionPath: CLAUDE_ROOT,
  skillDir: '.claude/skills',
  managedOutputs: {
    dirs: ['.claude/agents', '.claude/commands', '.claude/rules', '.claude/skills'],
    files: [CLAUDE_ROOT, '.claudeignore'],
    // CLAUDE_NESTED_ROOT is the pre-migration project location: evicted once a run
    // writes the root `CLAUDE.md`, so Claude Code never concatenates both into context.
    supersededFiles: [CLAUDE_NESTED_ROOT],
    // `.mcp.json` is the shared project MCP file teams hand-commit and
    // deepagents-cli writes too; agentsmesh owns only `mcpServers` in it.
    // `.claude/settings.json` is co-owned through the `SETTINGS_JSON_PATHS`
    // fallback rather than a descriptor hook: it holds the user's model, env
    // and hook config, and agentsmesh overlays only its own keys.
    coOwnedFiles: [CLAUDE_MCP_JSON, '.claude/settings.json'],
  },
  paths: {
    rulePath(slug, _rule) {
      return `.claude/rules/${slug}.md`;
    },
    commandPath(name, _config) {
      return `.claude/commands/${name}.md`;
    },
    agentPath(name, _config) {
      return `.claude/agents/${name}.md`;
    },
  },
};

export const globalLayout: TargetLayout = {
  rootInstructionPath: CLAUDE_NESTED_ROOT,
  skillDir: '.claude/skills',
  renderPrimaryRootInstruction: renderClaudeGlobalPrimaryInstructions,
  managedOutputs: {
    dirs: [
      '.claude/agents',
      '.claude/commands',
      '.claude/rules',
      '.claude/skills',
      '.claude/output-styles',
      '.agents/skills',
    ],
    files: [CLAUDE_NESTED_ROOT, CLAUDE_HOOKS_JSON, '.claudeignore'],
    // `~/.claude.json` holds the account and every project's history; deleting
    // it logs the user out. `~/.claude/settings.json` carries the user's model,
    // env and hook config and is co-owned via the `SETTINGS_JSON_PATHS` fallback.
    coOwnedFiles: [CLAUDE_GLOBAL_MCP_JSON, '.claude/settings.json'],
  },
  rewriteGeneratedPath(path) {
    // Generator emits the root file at CLAUDE_ROOT (`CLAUDE.md`); global scope keeps it nested.
    if (path === CLAUDE_ROOT) return CLAUDE_NESTED_ROOT;
    if (path === CLAUDE_MCP_JSON) return CLAUDE_GLOBAL_MCP_JSON;
    return path;
  },
  mirrorGlobalPath(path, activeTargets) {
    return mirrorSkillsToAgents(path, '.claude/skills', activeTargets);
  },
  paths: project.paths,
};
