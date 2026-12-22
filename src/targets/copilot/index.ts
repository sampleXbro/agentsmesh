import type { TargetGenerators } from '../catalog/target.interface.js';
import type { TargetDescriptor } from '../catalog/target-descriptor.js';
import {
  generateRules,
  generateCommands,
  generateAgents,
  generateSkills,
  generateHooks,
  generateMcp,
} from './generator.js';
import {
  COPILOT_INSTRUCTIONS,
  COPILOT_GLOBAL_INSTRUCTIONS,
  COPILOT_GLOBAL_AGENTS_DIR,
  COPILOT_GLOBAL_SKILLS_DIR,
  COPILOT_GLOBAL_AGENTS_SKILLS_DIR,
  COPILOT_GLOBAL_AGENTS_MD,
  COPILOT_GLOBAL_MCP,
  COPILOT_GLOBAL_INSTRUCTIONS_DIR,
  COPILOT_GLOBAL_HOOKS_DIR,
} from './constants.js';
import { importFromCopilot } from './importer.js';
import { inferCopilotPickFromPath } from '../../install/native/native-path-pick-infer-copilot.js';
import { lintRules } from './linter.js';
import { buildCopilotImportPaths } from '../../core/reference/import-map-builders.js';
import { lintCommands, lintHooks, lintPermissions } from './lint.js';
import { addHookScriptAssets } from './hook-assets.js';
import { COPILOT_HOOK_CONTEXT_EVENTS } from './hook-format.js';
import { generateCopilotGlobalExtras } from './scope-extras.js';
import { copilotImporterSpec } from './importer-spec.js';
import { projectCapabilities, globalCapabilities } from './capabilities.js';
import { project, globalLayout } from './layout.js';
import { mergeCopilotMcpJson } from './mcp-merge.js';

export const target: TargetGenerators = {
  name: 'copilot',
  primaryRootInstructionPath: COPILOT_INSTRUCTIONS,
  generateRules,
  generateCommands,
  generateAgents,
  generateSkills,
  generateHooks,
  generateMcp,
  importFrom: importFromCopilot,
};

export const descriptor = {
  id: 'copilot',
  minimalInitDefault: true,
  metadata: {
    displayName: 'GitHub Copilot',
    category: 'ide',
    officialUrl: 'https://github.com/features/copilot',
    shortDescription: "GitHub's AI pair programmer",
  },
  generators: target,
  capabilities: projectCapabilities,
  emptyImportMessage:
    'No Copilot config found (.github/copilot-instructions.md, .github/copilot or .github/instructions, .github/prompts, .github/skills, .github/agents, or .github/hooks).',
  lintRules,
  lint: {
    commands: lintCommands,
    hooks: lintHooks,
    permissions: lintPermissions,
  },
  postProcessHookOutputs: async (projectRoot, canonical, outputs) =>
    addHookScriptAssets(projectRoot, canonical, [...outputs]),
  // Not kept, but linter.ts says exactly what happens to a manual rule per scope.
  preservesManualActivation: true,
  hookContextEvents: COPILOT_HOOK_CONTEXT_EVENTS,
  mergeGeneratedOutputContent: mergeCopilotMcpJson,
  project,
  globalSupport: {
    capabilities: globalCapabilities,
    detectionPaths: [
      COPILOT_GLOBAL_INSTRUCTIONS,
      COPILOT_GLOBAL_INSTRUCTIONS_DIR,
      COPILOT_GLOBAL_AGENTS_MD,
      COPILOT_GLOBAL_AGENTS_DIR,
      COPILOT_GLOBAL_SKILLS_DIR,
      COPILOT_GLOBAL_AGENTS_SKILLS_DIR,
      COPILOT_GLOBAL_MCP,
      COPILOT_GLOBAL_HOOKS_DIR,
    ],
    layout: globalLayout,
    scopeExtras: generateCopilotGlobalExtras,
  },
  importer: copilotImporterSpec,
  buildImportPaths: buildCopilotImportPaths,
  detectionPaths: [
    '.github/copilot-instructions.md',
    '.github/copilot',
    '.github/instructions',
    '.github/prompts',
    '.github/skills',
    '.github/agents',
    '.github/hooks',
  ],
  nativeInstall: { inferPick: inferCopilotPickFromPath },
} satisfies TargetDescriptor;
