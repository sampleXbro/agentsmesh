/**
 * Factory Droid target descriptor.
 *
 * Generation emits:
 *   - `AGENTS.md`            — root rule + embedded additional rules
 *   - `.factory/commands/`   — native slash commands
 *   - `.factory/skills/`     — skill bundles
 *   - `.factory/droids/`     — native droid definitions from canonical agents
 *   - `.factory/mcp.json`    — MCP servers
 *   - `.factory/hooks.json`  — command hooks (primary surface per Factory Droid docs)
 *   - `.factory/settings.json` — permissions (commandAllowlist / commandDenylist)
 *
 * Import reads `AGENTS.md`, `.factory/commands/`, `.factory/droids/`,
 * `.factory/skills/`, `.factory/mcp.json`, `.factory/hooks.json`, and
 * `.factory/settings.json`.
 *
 * Factory Droid has native support for commands, agents (droids), skills, MCP,
 * hooks, and permissions. Ignore has no file-based config — a lint warning is
 * emitted when ignore patterns are present.
 */

import { AB_AGENTS, AB_COMMANDS, AB_RULES } from '../../core/canonical-paths.js';
import type { TargetCapabilities, TargetGenerators } from '../catalog/target.interface.js';
import type { TargetDescriptor } from '../catalog/target-descriptor.js';
import {
  generateRules,
  generateCommands,
  generateAgents,
  generateSkills,
  generateMcp,
  generatePermissions,
  generateIgnore,
} from './generator.js';
import {
  FACTORY_DROID_TARGET,
  FACTORY_DROID_ROOT_FILE,
  FACTORY_DROID_COMMANDS_DIR,
  FACTORY_DROID_DROIDS_DIR,
  FACTORY_DROID_MCP_FILE,
  FACTORY_DROID_HOOKS_FILE,
  FACTORY_DROID_GLOBAL_ROOT_FILE,
  FACTORY_DROID_GLOBAL_COMMANDS_DIR,
  FACTORY_DROID_GLOBAL_DROIDS_DIR,
  FACTORY_DROID_GLOBAL_MCP_FILE,
  FACTORY_DROID_GLOBAL_HOOKS_FILE,
} from './constants.js';
import { importFromFactoryDroid } from './importer.js';
import { globalLayout, project } from './layout.js';
import { mergeFactoryDroidOutput } from './merge.js';
import { lintRules } from './linter.js';
import { lintHooks, lintIgnore } from './lint.js';
import { emitFactoryNativeHooks } from './hooks.js';
import { buildFactoryDroidImportPaths } from '../../core/reference/import-map-builders.js';

export const target: TargetGenerators = {
  name: FACTORY_DROID_TARGET,
  primaryRootInstructionPath: FACTORY_DROID_ROOT_FILE,
  generateRules,
  generateCommands,
  generateAgents,
  generateSkills,
  generateMcp,
  generatePermissions,
  generateIgnore,
  importFrom: importFromFactoryDroid,
};

const capabilities: TargetCapabilities = {
  rules: 'native',
  additionalRules: 'embedded',
  commands: 'native',
  agents: 'native',
  skills: 'native',
  mcp: 'native',
  hooks: 'native',
  ignore: 'partial',
  permissions: 'native',
};

export const descriptor = {
  mergeGeneratedOutputContent: mergeFactoryDroidOutput,
  id: FACTORY_DROID_TARGET,
  metadata: {
    displayName: 'Factory Droid',
    category: 'agent-platform',
    officialUrl: 'https://www.factory.ai',
    shortDescription: "Factory.ai's coding droid",
  },
  generators: target,
  capabilities,
  emptyImportMessage:
    'No Factory Droid config found (AGENTS.md, .factory/skills, or .factory/mcp.json).',
  lintRules,
  lint: {
    ignore: lintIgnore,
    hooks: lintHooks,
  },
  project,
  projectScopeExtras: emitFactoryNativeHooks,
  globalSupport: {
    scopeExtras: emitFactoryNativeHooks,
    capabilities,
    detectionPaths: [
      FACTORY_DROID_GLOBAL_ROOT_FILE,
      FACTORY_DROID_GLOBAL_MCP_FILE,
      FACTORY_DROID_GLOBAL_DROIDS_DIR,
      FACTORY_DROID_GLOBAL_HOOKS_FILE,
    ],
    layout: globalLayout,
  },
  importer: {
    rules: {
      feature: 'rules',
      mode: 'singleFile',
      source: {
        project: [FACTORY_DROID_ROOT_FILE],
        global: [FACTORY_DROID_GLOBAL_ROOT_FILE],
      },
      canonicalDir: AB_RULES,
      canonicalRootFilename: '_root.md',
      markAsRoot: true,
    },
    commands: {
      feature: 'commands',
      mode: 'directory',
      source: {
        project: [FACTORY_DROID_COMMANDS_DIR],
        global: [FACTORY_DROID_GLOBAL_COMMANDS_DIR],
      },
      canonicalDir: AB_COMMANDS,
      extensions: ['.md'],
      preset: 'command',
    },
    agents: {
      feature: 'agents',
      mode: 'directory',
      source: {
        project: [FACTORY_DROID_DROIDS_DIR],
        global: [FACTORY_DROID_GLOBAL_DROIDS_DIR],
      },
      canonicalDir: AB_AGENTS,
      extensions: ['.md'],
      preset: 'agent',
    },
  },
  buildImportPaths: buildFactoryDroidImportPaths,
  detectionPaths: [
    FACTORY_DROID_ROOT_FILE,
    FACTORY_DROID_MCP_FILE,
    FACTORY_DROID_DROIDS_DIR,
    FACTORY_DROID_HOOKS_FILE,
  ],
} satisfies TargetDescriptor;
