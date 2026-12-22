/** Crush output layouts: project files, and the same files under `~/.config/crush/`. */

import type { TargetLayout } from '../catalog/target-descriptor.js';
import { mirrorSkillsToAgents } from '../catalog/skill-mirror.js';
import { projectedAgentSkillDirName } from '../projection/projected-agent-skill.js';
import {
  CRUSH_ROOT_FILE,
  CRUSH_SKILLS_DIR,
  CRUSH_COMMANDS_DIR,
  CRUSH_GLOBAL_COMMANDS_DIR,
  CRUSH_CONFIG_FILE,
  CRUSH_IGNORE,
  CRUSH_GLOBAL_ROOT_FILE,
  CRUSH_GLOBAL_SKILLS_DIR,
  CRUSH_GLOBAL_CONFIG_FILE,
  CRUSH_GLOBAL_IGNORE,
} from './constants.js';

export const project: TargetLayout = {
  rootInstructionPath: CRUSH_ROOT_FILE,
  skillDir: CRUSH_SKILLS_DIR,
  managedOutputs: {
    dirs: [CRUSH_SKILLS_DIR, CRUSH_COMMANDS_DIR],
    files: [CRUSH_ROOT_FILE, CRUSH_IGNORE],
    // Crush's own config file: providers, models and LSP settings the user
    // owns sit beside the keys agentsmesh writes.
    coOwnedFiles: [CRUSH_CONFIG_FILE],
  },
  paths: {
    rulePath(_slug) {
      return CRUSH_ROOT_FILE;
    },
    commandPath(name) {
      return `${CRUSH_COMMANDS_DIR}/${name}.md`;
    },
    agentPath(name) {
      return `${CRUSH_SKILLS_DIR}/${projectedAgentSkillDirName(name)}/SKILL.md`;
    },
  },
};

export const globalLayout: TargetLayout = {
  rootInstructionPath: CRUSH_GLOBAL_ROOT_FILE,
  skillDir: CRUSH_GLOBAL_SKILLS_DIR,
  managedOutputs: {
    dirs: [CRUSH_GLOBAL_SKILLS_DIR, CRUSH_GLOBAL_COMMANDS_DIR],
    files: [CRUSH_GLOBAL_ROOT_FILE, CRUSH_GLOBAL_IGNORE],
    coOwnedFiles: [CRUSH_GLOBAL_CONFIG_FILE],
  },
  rewriteGeneratedPath(path) {
    if (path === CRUSH_ROOT_FILE) return CRUSH_GLOBAL_ROOT_FILE;
    if (path === CRUSH_CONFIG_FILE) return CRUSH_GLOBAL_CONFIG_FILE;
    if (path === CRUSH_IGNORE) return CRUSH_GLOBAL_IGNORE;
    if (path.startsWith(`${CRUSH_COMMANDS_DIR}/`)) {
      return CRUSH_GLOBAL_COMMANDS_DIR + path.slice(CRUSH_COMMANDS_DIR.length);
    }
    if (path.startsWith(`${CRUSH_SKILLS_DIR}/`)) {
      return path.replace(`${CRUSH_SKILLS_DIR}/`, `${CRUSH_GLOBAL_SKILLS_DIR}/`);
    }
    return path;
  },
  mirrorGlobalPath(path, activeTargets) {
    return mirrorSkillsToAgents(path, CRUSH_GLOBAL_SKILLS_DIR, activeTargets);
  },
  paths: {
    rulePath(_slug) {
      return CRUSH_GLOBAL_ROOT_FILE;
    },
    commandPath(name) {
      return `${CRUSH_GLOBAL_COMMANDS_DIR}/${name}.md`;
    },
    agentPath(name) {
      return `${CRUSH_GLOBAL_SKILLS_DIR}/${projectedAgentSkillDirName(name)}/SKILL.md`;
    },
  },
};
