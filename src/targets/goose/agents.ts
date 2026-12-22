import type { FeatureGeneratorOutput } from '../catalog/target.interface.js';
/** Native Goose custom agents, discovered from .goose/agents in both scopes. */
import { basename, join } from 'node:path';
import { findWindowsPathIssues } from '../../utils/filesystem/windows-path-safety.js';
import type { CanonicalFiles, ImportResult, LintDiagnostic } from '../../core/types.js';
import { AB_AGENTS } from '../../core/canonical-paths.js';
import { createWarning } from '../../core/lint/shared/helpers.js';
import { parseFrontmatter, serializeFrontmatter } from '../../utils/text/markdown.js';
import { importFileDirectory } from '../import/import-orchestrator.js';
import { serializeImportedAgentWithFallback } from '../import/import-metadata.js';
import type { ContentNormalizer } from '../catalog/import-descriptor.js';
import type { TargetLayoutScope } from '../catalog/target-descriptor.js';
import {
  GOOSE_AGENTS_DIR,
  GOOSE_GLOBAL_DISCOVERED_AGENTS_DIR,
  GOOSE_SHARED_AGENTS_DIR,
  GOOSE_TARGET,
} from './constants.js';

export function generateGooseAgents(canonical: CanonicalFiles): FeatureGeneratorOutput[] {
  return canonical.agents
    .filter((agent) => agent.body.trim().length > 0)
    .map((agent) => ({
      path: `${GOOSE_AGENTS_DIR}/${agent.name}.md`,
      content: serializeFrontmatter(
        {
          name: agent.name,
          ...(agent.description && { description: agent.description }),
          ...(agent.model && { model: agent.model }),
        },
        agent.body,
      ),
    }));
}

export function gooseAgentMarkdownName(file: string, frontmatterName: unknown): string {
  if (
    typeof frontmatterName === 'string' &&
    /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(frontmatterName) &&
    findWindowsPathIssues(frontmatterName).length === 0
  ) {
    return frontmatterName + '.md';
  }
  return basename(file);
}

export async function importGooseAgents(
  root: string,
  scope: TargetLayoutScope,
  results: ImportResult[],
  normalize: ContentNormalizer,
): Promise<void> {
  // Highest priority first, as in Goose's source loader: .goose wins in both
  // scopes, .claude beats shared in a project, and the reverse at home.
  const sources =
    scope === 'global'
      ? [
          GOOSE_AGENTS_DIR,
          GOOSE_SHARED_AGENTS_DIR,
          GOOSE_GLOBAL_DISCOVERED_AGENTS_DIR,
          '.claude/agents',
        ]
      : [GOOSE_AGENTS_DIR, '.claude/agents', GOOSE_SHARED_AGENTS_DIR];
  const destDir = join(root, AB_AGENTS);
  const taken = new Set<string>();
  for (const dir of sources) {
    const imported = await importFileDirectory({
      srcDir: join(root, dir),
      destDir,
      fromTool: GOOSE_TARGET,
      extensions: ['.md'],
      normalize,
      mapEntry: async ({ relativePath, normalizeTo }) => {
        if (relativePath.includes('/') || relativePath.includes('\\')) return null;
        const preliminary = parseFrontmatter(normalizeTo(join(destDir, relativePath)));
        if (typeof preliminary.frontmatter.name !== 'string' || !preliminary.body.trim())
          return null;
        const filename = gooseAgentMarkdownName(relativePath, preliminary.frontmatter.name);
        if (taken.has(filename.toLowerCase())) return null;
        const destPath = join(destDir, filename);
        const { frontmatter, body } = parseFrontmatter(normalizeTo(destPath));
        return {
          destPath,
          toPath: `${AB_AGENTS}/${filename}`,
          feature: 'agents',
          content: await serializeImportedAgentWithFallback(destPath, frontmatter, body),
        };
      },
    });
    for (const { toPath } of imported) taken.add(basename(toPath).toLowerCase());
    results.push(...imported);
  }
}

export function lintGooseAgents(canonical: CanonicalFiles): LintDiagnostic[] {
  return canonical.agents.flatMap((agent) => {
    if (!agent.body.trim()) {
      return [
        createWarning(
          agent.source,
          GOOSE_TARGET,
          'Goose does not load an agent with an empty prompt.',
        ),
      ];
    }
    const unsupported =
      agent.tools.length ||
      agent.disallowedTools.length ||
      agent.permissionMode ||
      agent.maxTurns ||
      agent.mcpServers.length ||
      Object.keys(agent.hooks).length ||
      agent.skills.length ||
      agent.memory;
    return unsupported
      ? [
          createWarning(
            agent.source,
            GOOSE_TARGET,
            'Goose native agents configure name, description, model and prompt only. They use session tools and approvals; canonical per-agent restrictions are not enforced by the agent file.',
          ),
        ]
      : [];
  });
}
