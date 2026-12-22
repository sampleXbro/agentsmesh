/** Cline output layouts per scope. */

import type { TargetLayout } from '../catalog/target-descriptor.js';
import {
  CLINE_AGENTS_DIR,
  CLINE_AGENTS_FILE,
  CLINE_AGENTS_MD,
  CLINE_GLOBAL_AGENTS_MD,
  CLINE_GLOBAL_MCP_SETTINGS,
  CLINE_GLOBAL_RULES_DIR,
  CLINE_GLOBAL_SKILLS_DIR,
  CLINE_GLOBAL_WORKFLOWS_DIR,
  CLINE_HOOKS_DIR,
  CLINE_IGNORE,
  CLINE_MCP_SETTINGS,
  CLINE_RULES_DIR,
  CLINE_SKILLS_DIR,
  CLINE_WORKFLOWS_DIR,
} from './constants.js';

export const project: TargetLayout = {
  rootInstructionPath: CLINE_AGENTS_MD,
  skillDir: CLINE_SKILLS_DIR,
  managedOutputs: {
    dirs: [
      CLINE_SKILLS_DIR,
      CLINE_RULES_DIR,
      CLINE_HOOKS_DIR,
      CLINE_WORKFLOWS_DIR,
      CLINE_AGENTS_DIR,
    ],
    files: ['AGENTS.md', CLINE_IGNORE, `${CLINE_RULES_DIR}/typescript.md`],
    // Not written any more. They stay here so cleanup never deletes a user's
    // file and merge.ts can take back what an earlier version wrote.
    coOwnedFiles: [CLINE_MCP_SETTINGS, CLINE_AGENTS_FILE],
  },
  paths: {
    rulePath(slug, _rule) {
      return `${CLINE_RULES_DIR}/${slug}.md`;
    },
    commandPath(name, _config) {
      return `${CLINE_WORKFLOWS_DIR}/${name}.md`;
    },
    agentPath(name) {
      return `${CLINE_AGENTS_DIR}/${name}.yaml`;
    },
  },
};

export const globalLayout: TargetLayout = {
  rootInstructionPath: CLINE_GLOBAL_AGENTS_MD,
  skillDir: CLINE_GLOBAL_SKILLS_DIR,
  managedOutputs: {
    dirs: [
      CLINE_GLOBAL_RULES_DIR,
      CLINE_GLOBAL_WORKFLOWS_DIR,
      CLINE_HOOKS_DIR,
      CLINE_GLOBAL_SKILLS_DIR,
      '.agents/skills',
      CLINE_AGENTS_DIR,
    ],
    files: [CLINE_GLOBAL_AGENTS_MD],
    coOwnedFiles: [CLINE_GLOBAL_MCP_SETTINGS],
  },
  // Hooks and agents have the same relative path in both scopes.
  rewriteGeneratedPath(path) {
    if (path === CLINE_AGENTS_MD) return CLINE_GLOBAL_AGENTS_MD;
    if (path.startsWith(`${CLINE_WORKFLOWS_DIR}/`)) {
      return `${CLINE_GLOBAL_WORKFLOWS_DIR}/${path.slice(CLINE_WORKFLOWS_DIR.length + 1)}`;
    }
    if (path.startsWith(`${CLINE_RULES_DIR}/`)) {
      return `${CLINE_GLOBAL_RULES_DIR}/${path.slice(CLINE_RULES_DIR.length + 1)}`;
    }
    if (path.startsWith(`${CLINE_SKILLS_DIR}/`)) {
      return `${CLINE_GLOBAL_SKILLS_DIR}/${path.slice(CLINE_SKILLS_DIR.length + 1)}`;
    }
    return path;
  },
  mirrorGlobalPath(path, _activeTargets) {
    if (path.startsWith(`${CLINE_GLOBAL_SKILLS_DIR}/`)) {
      return `.agents/skills/${path.slice(CLINE_GLOBAL_SKILLS_DIR.length + 1)}`;
    }
    return null;
  },
  paths: {
    rulePath(slug, rule) {
      return rule.root ? CLINE_GLOBAL_AGENTS_MD : `${CLINE_GLOBAL_RULES_DIR}/${slug}.md`;
    },
    commandPath(name, _config) {
      return `${CLINE_GLOBAL_WORKFLOWS_DIR}/${name}.md`;
    },
    agentPath(name) {
      return `${CLINE_AGENTS_DIR}/${name}.yaml`;
    },
  },
};
