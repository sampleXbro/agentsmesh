/** Factory Droid output layouts: project files, and the same files under `~/.factory/`. */

import type { TargetLayout } from '../catalog/target-descriptor.js';
import {
  FACTORY_DROID_COMMANDS_DIR,
  FACTORY_DROID_DROIDS_DIR,
  FACTORY_DROID_GLOBAL_COMMANDS_DIR,
  FACTORY_DROID_GLOBAL_DROIDS_DIR,
  FACTORY_DROID_GLOBAL_HOOKS_FILE,
  FACTORY_DROID_GLOBAL_MCP_FILE,
  FACTORY_DROID_GLOBAL_ROOT_FILE,
  FACTORY_DROID_GLOBAL_SETTINGS_FILE,
  FACTORY_DROID_GLOBAL_SKILLS_DIR,
  FACTORY_DROID_HOOKS_FILE,
  FACTORY_DROID_HOOK_OWNERSHIP,
  FACTORY_DROID_MCP_FILE,
  FACTORY_DROID_ROOT_FILE,
  FACTORY_DROID_SETTINGS_FILE,
  FACTORY_DROID_SKILLS_DIR,
} from './constants.js';

export const project: TargetLayout = {
  rootInstructionPath: FACTORY_DROID_ROOT_FILE,
  skillDir: FACTORY_DROID_SKILLS_DIR,
  managedOutputs: {
    dirs: [FACTORY_DROID_SKILLS_DIR, FACTORY_DROID_COMMANDS_DIR, FACTORY_DROID_DROIDS_DIR],
    files: [FACTORY_DROID_ROOT_FILE, FACTORY_DROID_HOOK_OWNERSHIP],
    // `droid` creates settings.json with defaults on first run and the `/hooks`
    // manager saves hooks.json; `droid mcp add` writes mcp.json. agentsmesh
    // owns only its keys inside each (see merge.ts).
    coOwnedFiles: [FACTORY_DROID_HOOKS_FILE, FACTORY_DROID_SETTINGS_FILE, FACTORY_DROID_MCP_FILE],
  },
  paths: {
    rulePath(_slug) {
      return FACTORY_DROID_ROOT_FILE;
    },
    commandPath(name) {
      return `${FACTORY_DROID_COMMANDS_DIR}/${name}.md`;
    },
    agentPath(name) {
      return `${FACTORY_DROID_DROIDS_DIR}/${name}.md`;
    },
  },
};

export const globalLayout: TargetLayout = {
  rootInstructionPath: FACTORY_DROID_GLOBAL_ROOT_FILE,
  skillDir: FACTORY_DROID_GLOBAL_SKILLS_DIR,
  managedOutputs: {
    dirs: [
      FACTORY_DROID_GLOBAL_SKILLS_DIR,
      FACTORY_DROID_GLOBAL_COMMANDS_DIR,
      FACTORY_DROID_GLOBAL_DROIDS_DIR,
    ],
    files: [FACTORY_DROID_GLOBAL_ROOT_FILE, FACTORY_DROID_HOOK_OWNERSHIP],
    coOwnedFiles: [
      FACTORY_DROID_GLOBAL_HOOKS_FILE,
      FACTORY_DROID_GLOBAL_SETTINGS_FILE,
      FACTORY_DROID_GLOBAL_MCP_FILE,
    ],
  },
  rewriteGeneratedPath(path) {
    if (path === FACTORY_DROID_ROOT_FILE) return FACTORY_DROID_GLOBAL_ROOT_FILE;
    if (path === FACTORY_DROID_MCP_FILE) return FACTORY_DROID_GLOBAL_MCP_FILE;
    if (path.startsWith(`${FACTORY_DROID_SKILLS_DIR}/`)) {
      return path.replace(`${FACTORY_DROID_SKILLS_DIR}/`, `${FACTORY_DROID_GLOBAL_SKILLS_DIR}/`);
    }
    if (path.startsWith(`${FACTORY_DROID_DROIDS_DIR}/`)) {
      return path.replace(`${FACTORY_DROID_DROIDS_DIR}/`, `${FACTORY_DROID_GLOBAL_DROIDS_DIR}/`);
    }
    return path;
  },
  paths: {
    rulePath(_slug) {
      return FACTORY_DROID_GLOBAL_ROOT_FILE;
    },
    commandPath(name) {
      return `${FACTORY_DROID_GLOBAL_COMMANDS_DIR}/${name}.md`;
    },
    agentPath(name) {
      return `${FACTORY_DROID_GLOBAL_DROIDS_DIR}/${name}.md`;
    },
  },
};
