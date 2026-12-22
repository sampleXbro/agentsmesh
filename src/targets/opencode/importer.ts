/**
 * Import OpenCode config into canonical `.agentsmesh/`.
 *
 * Reads:
 *   - `AGENTS.md`                    — root rule
 *   - `.opencode/rules/*.md`         — additional rules
 *   - `.opencode/commands/*.md`      — slash commands
 *   - `.opencode/agents/*.md`        — custom agents
 *   - `.opencode/skills/`            — skill bundles
 *   - `opencode.json`               — MCP servers from `mcp` key
 *
 * MCP import is custom because OpenCode uses `mcp` (not `mcpServers`)
 * and a different server format (array `command`, `environment` key).
 */

import type { ImportResult } from '../../core/types.js';
import type { TargetLayoutScope } from '../catalog/target-descriptor.js';
import { importEmbeddedSkills } from '../import/embedded-skill.js';
import { beginImport } from '../import/descriptor-import-runner.js';
import { OPENCODE_TARGET, OPENCODE_SKILLS_DIR, OPENCODE_GLOBAL_SKILLS_DIR } from './constants.js';
import { descriptor } from './index.js';
import { importOpenCodeConfig } from './importer-config.js';

export async function importFromOpenCode(
  projectRoot: string,
  options: { scope?: TargetLayoutScope } = {},
): Promise<ImportResult[]> {
  const { scope, results, normalize } = await beginImport(descriptor, projectRoot, options);

  const skillDir = scope === 'global' ? OPENCODE_GLOBAL_SKILLS_DIR : OPENCODE_SKILLS_DIR;
  const beforeSkills = results.length;
  await importEmbeddedSkills(projectRoot, skillDir, OPENCODE_TARGET, results, normalize);
  if (scope === 'global' && results.length === beforeSkills) {
    await importEmbeddedSkills(
      projectRoot,
      OPENCODE_SKILLS_DIR,
      OPENCODE_TARGET,
      results,
      normalize,
    );
  }

  await importOpenCodeConfig(projectRoot, scope, results);
  return results;
}
