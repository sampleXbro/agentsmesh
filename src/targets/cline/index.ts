import type { TargetCapabilities, TargetGenerators } from '../catalog/target.interface.js';
import type { TargetDescriptor } from '../catalog/target-descriptor.js';
import {
  generateRules,
  generateCommands,
  generateAgents,
  generateSkills,
  generateMcp,
  generateIgnore,
  generateHooks,
  generatePermissions,
} from './generator.js';
import { cap } from '../catalog/capabilities.js';
import {
  CLINE_AGENTS_MD,
  CLINE_WORKFLOWS_DIR,
  CLINE_HOOKS_DIR,
  CLINE_SKILLS_DIR,
  CLINE_GLOBAL_SKILLS_DIR,
  CLINE_AGENTS_DIR,
  CLINE_GLOBAL_RULES_DIR,
  CLINE_GLOBAL_RULES_DIR_LEGACY,
  CLINE_GLOBAL_SKILLS_DIR_LEGACY,
  CLINE_GLOBAL_MCP_SETTINGS,
  CLINE_GLOBAL_AGENTS_MD,
  CLINE_GLOBAL_WORKFLOWS_DIR,
} from './constants.js';
import { importFromCline } from './importer.js';
import { mergeClineOutput } from './merge.js';
import { protectNativeClineHooks } from './hook-generator.js';
import { lintRules } from './linter.js';
import { lintAgents, lintCommands, lintHooks, lintMcp, lintPermissions } from './lint.js';
import { globalLayout, project } from './layout.js';
import { buildClineImportPaths } from '../../core/reference/import-map-builders.js';

export const target: TargetGenerators = {
  name: 'cline',
  primaryRootInstructionPath: CLINE_AGENTS_MD,
  generateRules,
  generateCommands,
  generateAgents,
  generateSkills,
  generateMcp,
  generateHooks,
  generateIgnore,
  generatePermissions,
  importFrom: importFromCline,
  lint: lintAgents,
};

const globalCapabilities: TargetCapabilities = {
  rules: 'native',
  additionalRules: 'native',
  commands: cap('native', 'workflows'),
  agents: 'native',
  skills: 'native',
  mcp: 'native',
  hooks: 'native',
  ignore: 'none',
  permissions: 'partial',
};

export const descriptor = {
  id: 'cline',
  metadata: {
    displayName: 'Cline',
    category: 'ide',
    officialUrl: 'https://cline.bot',
    shortDescription: 'Autonomous coding agent for VS Code',
  },
  generators: target,
  capabilities: {
    rules: 'native',
    additionalRules: 'native',
    commands: cap('native', 'workflows'),
    agents: 'native',
    skills: 'native',
    // Cline reads MCP servers only from its global settings file.
    mcp: 'none',
    hooks: 'native',
    ignore: 'native',
    permissions: 'partial',
  },
  emptyImportMessage:
    'No Cline config found (.cline/rules, .clineignore, .cline/mcp.json, .cline/agents.yaml, or .cline/skills).',
  lintRules,
  lint: {
    commands: lintCommands,
    mcp: lintMcp,
    hooks: lintHooks,
    permissions: lintPermissions,
  },
  project,
  globalSupport: {
    capabilities: globalCapabilities,
    detectionPaths: [
      CLINE_GLOBAL_AGENTS_MD,
      CLINE_GLOBAL_MCP_SETTINGS,
      CLINE_AGENTS_DIR,
      CLINE_GLOBAL_RULES_DIR_LEGACY,
      CLINE_GLOBAL_SKILLS_DIR_LEGACY,
      CLINE_GLOBAL_RULES_DIR,
      CLINE_GLOBAL_WORKFLOWS_DIR,
      CLINE_HOOKS_DIR,
      CLINE_GLOBAL_SKILLS_DIR,
    ],
    layout: globalLayout,
  },
  buildImportPaths: buildClineImportPaths,
  detectionPaths: ['.clinerules', '.cline'],
  nativeInstall: {
    pickPaths: [
      { prefix: CLINE_SKILLS_DIR, feature: 'skills', strategy: { kind: 'skillDir' } },
      {
        prefix: CLINE_WORKFLOWS_DIR,
        feature: 'commands',
        strategy: { kind: 'basename', suffix: '.md' },
      },
    ],
  },
  // Current native agents in both scopes never convert to skills.
  conversionDefaults: { agentsToSkills: false },
  postProcessHookOutputs: protectNativeClineHooks,
  copiesHookScripts: false,
  mergeGeneratedOutputContent: mergeClineOutput,
} satisfies TargetDescriptor;
