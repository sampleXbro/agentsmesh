/** Import `.rovodev/subagents/*.md` without losing what the native file cannot hold. */

import { join } from 'node:path';
import { AB_AGENTS } from '../../core/canonical-paths.js';
import type { ImportResult } from '../../core/types.js';
import { readFileSafe } from '../../utils/filesystem/fs.js';
import { parseFrontmatter } from '../../utils/text/markdown.js';
import type { ContentNormalizer } from '../catalog/import-descriptor.js';
import { importFileDirectory } from '../import/import-orchestrator.js';
import { serializeImportedAgentWithFallback, toStringArray } from '../import/import-metadata.js';
import { assertAllowsSomeTool } from '../import/shared-import-helpers.js';
import { subagentTools, type AgentToolLimits } from './agent-tools.js';
import { ROVODEV_AGENTS_DIR, ROVODEV_TARGET } from './constants.js';
import { canonicalToolName, ROVO_SUBAGENT_TOOLS } from './tool-names.js';

type Frontmatter = Record<string, unknown>;

function limitsOf(existing: Frontmatter): AgentToolLimits {
  const disallowed = toStringArray(existing.disallowedTools);
  return {
    tools: toStringArray(existing.tools),
    disallowedTools:
      disallowed.length > 0 ? disallowed : toStringArray(existing['disallowed-tools']),
  };
}

/**
 * The canonical list after a native edit. A canonical tool stays when the native list
 * has it, and also when that list could never show it: no Rovo Dev name, or held back
 * by `disallowedTools`.
 */
function mergeTools(listed: readonly string[], canonical: AgentToolLimits): string[] {
  const generated = subagentTools(canonical);
  const isUnedited =
    generated?.length === listed.length && listed.every((tool) => generated.includes(tool));
  if (listed.length === 0 || isUnedited) return [...canonical.tools];
  const kept = canonical.tools.filter((tool) => {
    const native = ROVO_SUBAGENT_TOOLS.get(tool);
    return native === undefined || listed.includes(native) || !generated?.includes(native);
  });
  const covered = new Set(kept.map((tool) => ROVO_SUBAGENT_TOOLS.get(tool)));
  const added = listed.filter((tool) => !covered.has(tool)).map(canonicalToolName);
  return [...new Set([...kept, ...added])];
}

/** Null when the file is not a subagent Rovo Dev would load. */
function mergeAgent(native: Frontmatter, existing: Frontmatter | null): Frontmatter | null {
  const { name, description } = native;
  if (typeof name !== 'string' || typeof description !== 'string') return null;
  if (Array.isArray(native.tools)) assertAllowsSomeTool(toStringArray(native.tools));
  const limits = limitsOf(existing ?? {});
  // Generation writes the name when canonical has no description.
  const isDefaulted = existing !== null && !existing.description && description === name;
  return {
    ...native,
    description: isDefaulted ? '' : description,
    tools: mergeTools(toStringArray(native.tools), limits),
    ...(limits.disallowedTools.length > 0 && { disallowedTools: limits.disallowedTools }),
  };
}

export async function importRovodevAgents(
  root: string,
  results: ImportResult[],
  normalize: ContentNormalizer,
): Promise<void> {
  const destDir = join(root, AB_AGENTS);
  results.push(
    ...(await importFileDirectory({
      srcDir: join(root, ROVODEV_AGENTS_DIR),
      destDir,
      extensions: ['.md'],
      fromTool: ROVODEV_TARGET,
      normalize,
      mapEntry: async ({ relativePath, normalizeTo }) => {
        if (relativePath.includes('/') || relativePath.includes('\\')) return null;
        const destPath = join(destDir, relativePath);
        const { frontmatter, body } = parseFrontmatter(normalizeTo(destPath));
        const current = await readFileSafe(destPath);
        const existing = current === null ? null : parseFrontmatter(current).frontmatter;
        const merged = mergeAgent(frontmatter, existing);
        if (merged === null) return null;
        return {
          destPath,
          toPath: `${AB_AGENTS}/${relativePath}`,
          feature: 'agents',
          content: await serializeImportedAgentWithFallback(destPath, merged, body),
        };
      },
    })),
  );
}
