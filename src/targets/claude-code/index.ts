import { importClaudeMcpEntries } from './mcp-format.js';
import { AB_AGENTS, AB_COMMANDS, AB_IGNORE, AB_MCP, AB_RULES } from '../../core/canonical-paths.js';
import type { TargetCapabilities, TargetGenerators } from '../catalog/target.interface.js';
import type { TargetDescriptor } from '../catalog/target-descriptor.js';
import {
  generateRules,
  generateCommands,
  generateAgents,
  generateSkills,
  generateMcp,
  generatePermissions,
  generateHooks,
  generateIgnore,
} from './generator.js';
import {
  CLAUDE_AGENTS_DIR,
  CLAUDE_COMMANDS_DIR,
  CLAUDE_GLOBAL_MCP_JSON,
  CLAUDE_IGNORE,
  CLAUDE_MCP_JSON,
  CLAUDE_NESTED_ROOT,
  CLAUDE_ROOT,
  CLAUDE_RULES_DIR,
} from './constants.js';
import { globalLayout, project } from './layout.js';
import { generateClaudeGlobalExtras } from './global-extras.js';
import { importFromClaudeCode } from './importer.js';
import { claudeAgentMapper, claudeCommandMapper, claudeRuleMapper } from './import-mappers.js';
import { lintRules } from './linter.js';
import { buildClaudeCodeImportPaths } from '../../core/reference/import-map-builders.js';
import { mergeClaudeMcpJson } from './mcp-merge.js';

export const target: TargetGenerators = {
  name: 'claude-code',
  primaryRootInstructionPath: CLAUDE_ROOT,
  generateRules,
  generateCommands,
  generateAgents,
  generateSkills,
  generateMcp,
  generatePermissions,
  generateHooks,
  generateIgnore,
  importFrom: importFromClaudeCode,
};

const globalCapabilities: TargetCapabilities = {
  rules: 'native',
  additionalRules: 'native',
  commands: 'native',
  agents: 'native',
  skills: 'native',
  mcp: 'native',
  hooks: 'native',
  ignore: 'native',
  permissions: 'native',
};

export const descriptor = {
  id: 'claude-code',
  minimalInitDefault: true,
  metadata: {
    displayName: 'Claude Code',
    category: 'cli',
    officialUrl: 'https://www.anthropic.com/claude-code',
    shortDescription: "Anthropic's terminal coding agent",
  },
  generators: target,
  capabilities: {
    rules: 'native',
    additionalRules: 'native',
    commands: 'native',
    agents: 'native',
    skills: 'native',
    mcp: 'native',
    hooks: 'native',
    ignore: 'native',
    permissions: 'native',
  },
  emptyImportMessage: 'No Claude Code config found (CLAUDE.md or .claude/rules/*.md).',
  lintRules,
  mergeGeneratedOutputContent: mergeClaudeMcpJson,
  project,
  globalSupport: {
    capabilities: globalCapabilities,
    detectionPaths: [
      '.claude/CLAUDE.md',
      '.claude/rules',
      '.claude/commands',
      '.claude/agents',
      '.claude/skills',
      '.claude/settings.json',
      '.claude/hooks.json',
      '.claude/output-styles',
      '.claudeignore',
      '.claude.json',
      '.agents/skills',
    ],
    layout: globalLayout,
    scopeExtras: generateClaudeGlobalExtras,
  },
  importer: {
    rules: [
      {
        // Root rule: project prefers root CLAUDE.md, falls back to nested .claude/CLAUDE.md;
        // global reads the nested .claude/CLAUDE.md.
        feature: 'rules',
        mode: 'singleFile',
        source: { project: [CLAUDE_ROOT, CLAUDE_NESTED_ROOT], global: [CLAUDE_NESTED_ROOT] },
        canonicalDir: AB_RULES,
        canonicalRootFilename: '_root.md',
        markAsRoot: true,
      },
      {
        feature: 'rules',
        mode: 'directory',
        source: { project: [CLAUDE_RULES_DIR], global: [CLAUDE_RULES_DIR] },
        canonicalDir: AB_RULES,
        extensions: ['.md'],
        map: claudeRuleMapper,
      },
    ],
    commands: {
      feature: 'commands',
      mode: 'directory',
      source: { project: [CLAUDE_COMMANDS_DIR], global: [CLAUDE_COMMANDS_DIR] },
      canonicalDir: AB_COMMANDS,
      extensions: ['.md'],
      map: claudeCommandMapper,
    },
    agents: {
      feature: 'agents',
      mode: 'directory',
      source: { project: [CLAUDE_AGENTS_DIR], global: [CLAUDE_AGENTS_DIR] },
      canonicalDir: AB_AGENTS,
      extensions: ['.md'],
      map: claudeAgentMapper,
    },
    mcp: {
      feature: 'mcp',
      mode: 'mcpJson',
      decodeMcpServers: importClaudeMcpEntries,
      source: { project: [CLAUDE_MCP_JSON], global: [CLAUDE_GLOBAL_MCP_JSON] },
      canonicalDir: '.agentsmesh',
      canonicalFilename: AB_MCP,
    },
    ignore: {
      feature: 'ignore',
      mode: 'flatFile',
      source: { project: [CLAUDE_IGNORE], global: [CLAUDE_IGNORE] },
      canonicalDir: '.agentsmesh',
      canonicalFilename: AB_IGNORE,
    },
  },
  buildImportPaths: buildClaudeCodeImportPaths,
  detectionPaths: [CLAUDE_ROOT, CLAUDE_NESTED_ROOT, '.claude/rules', '.claude/commands'],
  nativeInstall: {
    pickPaths: [
      {
        prefix: '.claude/commands',
        feature: 'commands',
        strategy: { kind: 'basename', suffix: '.md' },
      },
      { prefix: '.claude/rules', feature: 'rules', strategy: { kind: 'basename', suffix: '.md' } },
      {
        prefix: '.claude/agents',
        feature: 'agents',
        strategy: { kind: 'basename', suffix: '.md' },
      },
      { prefix: '.claude/skills/', feature: 'skills', strategy: { kind: 'firstSegment' } },
    ],
  },
} satisfies TargetDescriptor;
