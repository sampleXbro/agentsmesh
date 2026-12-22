/** Where Copilot files live in project and in global scope. */

import { basename } from 'node:path';
import type { TargetLayout } from '../catalog/target-descriptor.js';
import { commandPromptPath } from './command-prompt.js';
import {
  COPILOT_INSTRUCTIONS,
  COPILOT_INSTRUCTIONS_DIR,
  COPILOT_AGENTS_DIR,
  COPILOT_PROMPTS_DIR,
  COPILOT_SKILLS_DIR,
  COPILOT_HOOKS_DIR,
  COPILOT_MCP_JSON,
  COPILOT_GLOBAL_INSTRUCTIONS,
  COPILOT_GLOBAL_AGENTS_DIR,
  COPILOT_GLOBAL_SKILLS_DIR,
  COPILOT_GLOBAL_AGENTS_SKILLS_DIR,
  COPILOT_GLOBAL_AGENTS_MD,
  COPILOT_GLOBAL_CLAUDE_SKILLS_DIR,
  COPILOT_GLOBAL_MCP,
  COPILOT_GLOBAL_INSTRUCTIONS_DIR,
  COPILOT_PROJECT_CLI_MCP,
  COPILOT_GLOBAL_HOOKS_DIR,
} from './constants.js';

export const project: TargetLayout = {
  rootInstructionPath: COPILOT_INSTRUCTIONS,
  outputFamilies: [{ id: 'instructions', kind: 'additional', pathPrefix: '.github/instructions/' }],
  extraRuleOutputPaths(rule) {
    if (rule.root || rule.globs.length === 0) return [];
    const slug = basename(rule.source, '.md');
    return [`${COPILOT_INSTRUCTIONS_DIR}/${slug}.instructions.md`];
  },
  skillDir: '.github/skills',
  managedOutputs: {
    dirs: [
      '.github/agents',
      '.github/instructions',
      '.github/prompts',
      '.github/skills',
      '.github/hooks/scripts',
    ],
    files: ['.github/copilot-instructions.md', '.github/hooks/agentsmesh.json'],
    // VS Code writes `.vscode/mcp.json` itself and the user's secret-prompt
    // `inputs` live there; agentsmesh owns only `servers`.
    coOwnedFiles: [COPILOT_MCP_JSON, COPILOT_PROJECT_CLI_MCP],
  },
  paths: {
    rulePath(slug, _rule) {
      return `${COPILOT_INSTRUCTIONS_DIR}/${slug}.instructions.md`;
    },
    commandPath(name, _config) {
      return commandPromptPath(name);
    },
    agentPath(name, _config) {
      return `${COPILOT_AGENTS_DIR}/${name}.agent.md`;
    },
  },
};

export const globalLayout: TargetLayout = {
  rootInstructionPath: COPILOT_GLOBAL_INSTRUCTIONS,
  outputFamilies: [
    { id: 'compat-agents', kind: 'additional', explicitPaths: [COPILOT_GLOBAL_AGENTS_MD] },
  ],
  skillDir: COPILOT_GLOBAL_SKILLS_DIR,
  managedOutputs: {
    dirs: [
      COPILOT_GLOBAL_AGENTS_DIR,
      COPILOT_GLOBAL_INSTRUCTIONS_DIR,
      COPILOT_GLOBAL_SKILLS_DIR,
      COPILOT_GLOBAL_AGENTS_SKILLS_DIR,
      COPILOT_GLOBAL_CLAUDE_SKILLS_DIR,
      COPILOT_GLOBAL_HOOKS_DIR,
    ],
    files: [COPILOT_GLOBAL_INSTRUCTIONS, COPILOT_GLOBAL_AGENTS_MD],
    // `copilot mcp add` writes this file; agentsmesh owns only the server set.
    coOwnedFiles: [COPILOT_GLOBAL_MCP],
  },
  rewriteGeneratedPath(path) {
    // Transform project-level .github/ paths to global ~/.copilot/ paths
    if (path === COPILOT_INSTRUCTIONS) {
      return COPILOT_GLOBAL_INSTRUCTIONS;
    }
    if (path.startsWith(`${COPILOT_INSTRUCTIONS_DIR}/`)) {
      return COPILOT_GLOBAL_INSTRUCTIONS_DIR + path.slice(COPILOT_INSTRUCTIONS_DIR.length);
    }
    // Copilot CLI has no prompt-file/slash-command mechanism (no `prompts/`
    // entry in the official ~/.copilot config-dir reference; github/copilot-cli#618
    // confirms prompt files are not planned) — commands are not projected in global mode.
    if (path.startsWith(`${COPILOT_PROMPTS_DIR}/`)) {
      return null;
    }
    if (path.startsWith(`${COPILOT_AGENTS_DIR}/`)) {
      return path.replace(`${COPILOT_AGENTS_DIR}/`, `${COPILOT_GLOBAL_AGENTS_DIR}/`);
    }
    if (path.startsWith(`${COPILOT_SKILLS_DIR}/`)) {
      return path.replace(`${COPILOT_SKILLS_DIR}/`, `${COPILOT_GLOBAL_SKILLS_DIR}/`);
    }
    // Hooks and MCP are emitted for global scope via globalSupport.scopeExtras
    // (different schema/key than project scope), not through this plain
    // project-shaped generator path — skip here so the project-shaped output
    // doesn't leak into global mode at the wrong path.
    if (path.startsWith(`${COPILOT_HOOKS_DIR}/`)) {
      return null;
    }
    if (path === COPILOT_MCP_JSON) {
      return null;
    }
    return path;
  },
  mirrorGlobalPath(path, activeTargets) {
    // Mirror ~/.copilot/skills/ to ~/.agents/skills/ and ~/.claude/skills/ unless codex-cli owns it
    if (path.startsWith(`${COPILOT_GLOBAL_SKILLS_DIR}/`) && !activeTargets.includes('codex-cli')) {
      const rel = path.slice(COPILOT_GLOBAL_SKILLS_DIR.length + 1);
      return [`.agents/skills/${rel}`, `${COPILOT_GLOBAL_CLAUDE_SKILLS_DIR}/${rel}`];
    }
    return null;
  },
  paths: {
    rulePath(slug, rule) {
      return rule.root
        ? COPILOT_GLOBAL_INSTRUCTIONS
        : `${COPILOT_GLOBAL_INSTRUCTIONS_DIR}/${slug}.instructions.md`;
    },
    commandPath(_name, _config) {
      // No global commands surface (see globalCapabilities.commands = 'none').
      return null;
    },
    agentPath(name, _config) {
      return `${COPILOT_GLOBAL_AGENTS_DIR}/${name}.agent.md`;
    },
  },
};
