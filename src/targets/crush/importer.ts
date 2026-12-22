/**
 * Import Crush config into canonical `.agentsmesh/`.
 *
 * Reads:
 *   - `CRUSH.md`         — root rule
 *   - `.crush/skills/`   — skill bundles
 *   - `crush.json`       — MCP servers (`mcp` key), hooks (`hooks` key),
 *                          permissions (`permissions` key)
 *   - `.crushignore`     — ignore patterns
 */

import { AB_COMMANDS, AB_MCP } from '../../core/canonical-paths.js';
import { dirname, join } from 'node:path';
import { stringify as stringifyYaml } from 'yaml';
import type { ImportResult } from '../../core/types.js';
import type { TargetLayoutScope } from '../catalog/target-descriptor.js';
import { importEmbeddedSkills } from '../import/embedded-skill.js';
import { importFileDirectory } from '../import/import-orchestrator.js';
import { serializeImportedCommandWithFallback } from '../import/import-metadata.js';
import { beginImport } from '../import/descriptor-import-runner.js';
import { mkdirp, readFileSafe, writeFileAtomic } from '../../utils/filesystem/fs.js';
import {
  parseCrushHooks,
  parseCrushMcpServers,
  parseCrushPermissions,
  serializeHooksYaml,
} from './config-parsers.js';
import { descriptor } from './index.js';
import {
  CRUSH_TARGET,
  CRUSH_COMMANDS_DIR,
  CRUSH_GLOBAL_COMMANDS_DIR,
  CRUSH_SKILLS_DIR,
  CRUSH_GLOBAL_SKILLS_DIR,
  CRUSH_CONFIG_FILE,
  CRUSH_GLOBAL_CONFIG_FILE,
} from './constants.js';

export async function importFromCrush(
  projectRoot: string,
  options: { scope?: TargetLayoutScope } = {},
): Promise<ImportResult[]> {
  const { scope, results, normalize } = await beginImport(descriptor, projectRoot, options);

  const skillsDir = scope === 'global' ? CRUSH_GLOBAL_SKILLS_DIR : CRUSH_SKILLS_DIR;
  await importEmbeddedSkills(projectRoot, skillsDir, CRUSH_TARGET, results, normalize);

  const commandsDir = scope === 'global' ? CRUSH_GLOBAL_COMMANDS_DIR : CRUSH_COMMANDS_DIR;
  const destDir = join(projectRoot, AB_COMMANDS);
  // Current native command bodies override any legacy projected skills.
  results.push(
    ...(await importFileDirectory({
      srcDir: join(projectRoot, commandsDir),
      destDir,
      extensions: ['.md'],
      fromTool: CRUSH_TARGET,
      normalize,
      mapEntry: async ({ relativePath, normalizeTo }) => {
        const destPath = join(destDir, relativePath);
        return {
          destPath,
          toPath: `${AB_COMMANDS}/${relativePath}`,
          feature: 'commands',
          content: await serializeImportedCommandWithFallback(
            destPath,
            { hasDescription: false, hasAllowedTools: false, allowedTools: [] },
            normalizeTo(destPath),
          ),
        };
      },
    })),
  );
  await importCrushConfigJson(projectRoot, scope, results);

  return results;
}

/**
 * Parse crush.json and import MCP servers, hooks, and permissions into canonical files.
 * Crush stores MCP under `mcp` key (not `mcpServers`), hooks under `hooks`, and
 * permissions under `permissions`.
 */
async function importCrushConfigJson(
  projectRoot: string,
  scope: TargetLayoutScope,
  results: ImportResult[],
): Promise<void> {
  // Crush's global config lives at ~/.config/crush/crush.json (projectRoot = homedir in global scope).
  const configRel = scope === 'global' ? CRUSH_GLOBAL_CONFIG_FILE : CRUSH_CONFIG_FILE;
  const configPath = join(projectRoot, configRel);
  const content = await readFileSafe(configPath);
  if (content === null) return;

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
  const config = parsed as Record<string, unknown>;

  // Import MCP servers from `mcp` key
  const mcpServers = parseCrushMcpServers(config['mcp']);
  if (Object.keys(mcpServers).length > 0) {
    const canonicalPath = AB_MCP;
    const destPath = join(projectRoot, canonicalPath);
    await mkdirp(dirname(destPath));
    await writeFileAtomic(destPath, JSON.stringify({ mcpServers }, null, 2));
    results.push({
      fromTool: CRUSH_TARGET,
      fromPath: configPath,
      toPath: canonicalPath,
      feature: 'mcp',
    });
  }

  // Import hooks from `hooks` key
  const hooks = parseCrushHooks(config['hooks']);
  if (hooks !== null && Object.keys(hooks).length > 0) {
    const canonicalPath = '.agentsmesh/hooks.yaml';
    const destPath = join(projectRoot, canonicalPath);
    await mkdirp(dirname(destPath));
    const hooksContent = serializeHooksYaml(hooks);
    await writeFileAtomic(destPath, hooksContent);
    results.push({
      fromTool: CRUSH_TARGET,
      fromPath: configPath,
      toPath: canonicalPath,
      feature: 'hooks',
    });
  }

  // Import permissions from `permissions.allowed_tools` (allow) and `options.disabled_tools` (deny)
  const permissions = parseCrushPermissions(config['permissions'], config['options']);
  if (permissions !== null) {
    const canonicalPath = '.agentsmesh/permissions.yaml';
    const destPath = join(projectRoot, canonicalPath);
    await mkdirp(dirname(destPath));
    await writeFileAtomic(destPath, stringifyYaml(permissions));
    results.push({
      fromTool: CRUSH_TARGET,
      fromPath: configPath,
      toPath: canonicalPath,
      feature: 'permissions',
    });
  }
}
