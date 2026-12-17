import type { FeatureGeneratorOutput } from '../catalog/target.interface.js';
/** Markdown subagents as documented by Atlassian for .rovodev/subagents/. */
import type { CanonicalFiles, ImportResult, LintDiagnostic } from '../../core/types.js';
import { join } from 'node:path';
import type { ContentNormalizer } from '../catalog/import-descriptor.js';
import { AB_AGENTS } from '../../core/canonical-paths.js';
import { createWarning } from '../../core/lint/shared/helpers.js';
import { serializeFrontmatter, parseFrontmatter } from '../../utils/text/markdown.js';
import { importFileDirectory } from '../import/import-orchestrator.js';
import { serializeImportedAgentWithFallback } from '../import/import-metadata.js';
import { ROVODEV_AGENTS_DIR, ROVODEV_TARGET } from './constants.js';

// Known one-to-one mappings only. E.g. Bash(git status) must never be expanded
// into the unrestricted bash tool.
const NATIVE_TOOLS = new Map([
  ['Read', 'open_files'],
  ['Grep', 'grep'],
  ['Bash', 'bash'],
  ['open_files', 'open_files'],
  ['expand_code_chunks', 'expand_code_chunks'],
  ['grep', 'grep'],
  ['bash', 'bash'],
]);

function mappedTools(agent: CanonicalFiles['agents'][number]): string[] {
  const denied = new Set(agent.disallowedTools.map((tool) => NATIVE_TOOLS.get(tool)));
  // A scoped shell deny cannot be expressed inside this allowlist.
  if (agent.disallowedTools.some((tool) => /^Bash\(/i.test(tool))) denied.add('bash');
  return [...new Set(agent.tools.map((tool) => NATIVE_TOOLS.get(tool)))].filter(
    (tool): tool is string => tool !== undefined && !denied.has(tool),
  );
}

export function generateAgents(canonical: CanonicalFiles): FeatureGeneratorOutput[] {
  return canonical.agents.map((agent) => ({
    path: `${ROVODEV_AGENTS_DIR}/${agent.name}.md`,
    content: serializeFrontmatter(
      {
        name: agent.name,
        description: agent.description.trim() || agent.name,
        tools: mappedTools(agent),
      },
      agent.body.trim(),
    ),
  }));
}

export function lintAgents(canonical: CanonicalFiles): LintDiagnostic[] {
  return canonical.agents.flatMap((agent) => {
    const dropped = agent.tools.filter((tool) => !NATIVE_TOOLS.has(tool));
    const extra = Boolean(
      agent.model ||
      agent.permissionMode ||
      agent.maxTurns ||
      agent.mcpServers.length ||
      Object.keys(agent.hooks).length ||
      agent.skills.length ||
      agent.memory ||
      agent.disallowedTools.length,
    );
    return dropped.length || extra
      ? [
          createWarning(
            agent.source,
            ROVODEV_TARGET,
            'Rovo Dev subagents receive a native tools list, not canonical per-agent settings or restrictions.' +
              (dropped.length ? ` Unmapped tools: ${dropped.join(', ')}.` : ''),
          ),
        ]
      : [];
  });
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
        if (typeof frontmatter.name !== 'string' || typeof frontmatter.description !== 'string')
          return null;
        return {
          destPath,
          toPath: `${AB_AGENTS}/${relativePath}`,
          feature: 'agents',
          content: await serializeImportedAgentWithFallback(destPath, frontmatter, body),
        };
      },
    })),
  );
}
