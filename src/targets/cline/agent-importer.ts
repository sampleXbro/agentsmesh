/** Import current per-agent YAML and the earlier combined or Markdown formats. */

import { AB_AGENTS } from '../../core/canonical-paths.js';
import { basename, extname, join } from 'node:path';
import { parse as yamlParse } from 'yaml';
import type { ImportResult } from '../../core/types.js';
import { readFileSafe, writeFileAtomic, mkdirp } from '../../utils/filesystem/fs.js';
import { parseFrontmatter } from '../../utils/text/markdown.js';
import { serializeImportedAgentWithFallback } from '../import/import-metadata.js';
import { CLINE_TARGET, CLINE_AGENTS_DIR, CLINE_AGENTS_FILE } from './constants.js';
import { importFileDirectory } from '../import/import-orchestrator.js';
import { assertAllowsSomeTool } from '../import/shared-import-helpers.js';
import { toCanonicalTools, toClineTools } from './tool-names.js';

type Normalize = (content: string, sourceFile: string, destinationFile: string) => string;

const EXTENSION_KEYS: Record<string, string> = {
  'x-agentsmesh-model': 'model',
  'x-agentsmesh-disallowed-tools': 'disallowedTools',
  'x-agentsmesh-permission-mode': 'permissionMode',
  'x-agentsmesh-max-turns': 'maxTurns',
  'x-agentsmesh-mcp-servers': 'mcpServers',
  'x-agentsmesh-hooks': 'hooks',
  'x-agentsmesh-skills': 'skills',
  'x-agentsmesh-memory': 'memory',
};

/** Cline takes a list or a comma-separated string. */
function readList(value: unknown): string[] | undefined {
  if (typeof value !== 'string' && !Array.isArray(value)) return undefined;
  const items: unknown[] = typeof value === 'string' ? value.split(',') : value;
  return items
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean);
}

/** The stored canonical list counts only while the native list still matches it. */
function readTools(entry: Record<string, unknown>): string[] | undefined {
  const native = readList(entry.tools);
  const stored = readList(entry['x-agentsmesh-tools']);
  if (native && stored && toClineTools(stored).join() === native.join()) return stored;
  return native && toCanonicalTools(native);
}

/** Generation writes the name when there is no description, because Cline needs one. */
function readDescription({ name, description }: Record<string, unknown>): string | undefined {
  if (typeof description !== 'string') return undefined;
  return typeof name === 'string' && description.trim() === name.trim() ? undefined : description;
}

function toCanonicalFrontmatter(entry: Record<string, unknown>): Record<string, unknown> {
  const canonicalFrontmatter: Record<string, unknown> = {
    name: entry.name,
    description: readDescription(entry),
    model: typeof entry.modelId === 'string' ? entry.modelId : entry.model,
    skills: readList(entry.skills),
    tools: readTools(entry),
  };
  for (const [extensionKey, canonicalKey] of Object.entries(EXTENSION_KEYS)) {
    if (Object.prototype.hasOwnProperty.call(entry, extensionKey)) {
      canonicalFrontmatter[canonicalKey] = entry[extensionKey];
    }
  }
  if (entry.maxIterations !== undefined) canonicalFrontmatter.maxTurns = entry.maxIterations;
  Object.keys(canonicalFrontmatter).forEach((key) => {
    if (canonicalFrontmatter[key] === undefined) delete canonicalFrontmatter[key];
  });
  return canonicalFrontmatter;
}

/**
 * Import the combined `.cline/agents.yaml` of earlier versions.
 *
 * @returns true if the file existed and contained agents; false otherwise
 */
async function importClineAgentsYaml(
  projectRoot: string,
  results: ImportResult[],
  normalize: Normalize,
): Promise<boolean> {
  const srcPath = join(projectRoot, CLINE_AGENTS_FILE);
  const content = await readFileSafe(srcPath);
  if (content === null) return false;

  let parsed: unknown;
  try {
    parsed = yamlParse(content);
  } catch {
    return false;
  }
  const list = (parsed as { agents?: unknown } | null)?.agents;
  if (!Array.isArray(list) || list.length === 0) return false;

  const destDir = join(projectRoot, AB_AGENTS);
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const name = typeof record.name === 'string' && record.name ? record.name : null;
    if (!name || name.includes('/') || name.includes('\\') || name === '.' || name === '..')
      continue;

    const destPath = join(destDir, `${name}.md`);
    const body = typeof record.prompt === 'string' ? record.prompt : '';
    const fileContent = await serializeImportedAgentWithFallback(
      destPath,
      toCanonicalFrontmatter(record),
      normalize(body, srcPath, destPath),
    );
    await mkdirp(destDir);
    await writeFileAtomic(destPath, fileContent);
    results.push({
      fromTool: CLINE_TARGET,
      fromPath: srcPath,
      toPath: `${AB_AGENTS}/${name}.md`,
      feature: 'agents',
    });
  }
  return true;
}

/** Import `.cline/agents/`: native YAML files, or the `.md` files of older versions. */
async function importClineAgentsDirectory(
  projectRoot: string,
  results: ImportResult[],
  normalize: Normalize,
  native: boolean,
): Promise<void> {
  const srcDir = join(projectRoot, CLINE_AGENTS_DIR);
  const destDir = join(projectRoot, AB_AGENTS);
  const imported = await importFileDirectory({
    srcDir,
    destDir,
    extensions: native ? ['.yaml', '.yml'] : ['.md'],
    fromTool: CLINE_TARGET,
    normalize,
    mapEntry: async ({ relativePath, normalizeTo }) => {
      const name = `${basename(relativePath, extname(relativePath))}.md`;
      const destPath = join(destDir, name);
      const { frontmatter, body } = parseFrontmatter(normalizeTo(destPath));
      if (
        native &&
        (!body.trim() ||
          typeof frontmatter.name !== 'string' ||
          !frontmatter.name.trim() ||
          typeof frontmatter.description !== 'string' ||
          !frontmatter.description.trim())
      )
        return null;
      if (native) assertAllowsSomeTool(readTools(frontmatter));
      return {
        destPath,
        toPath: `${AB_AGENTS}/${name}`,
        feature: 'agents',
        content: await serializeImportedAgentWithFallback(
          destPath,
          native ? toCanonicalFrontmatter(frontmatter) : frontmatter,
          body,
        ),
      };
    },
  });
  results.push(...imported);
}

/**
 * Import Cline agents: older formats first (`.cline/agents.yaml`, else `.md` files),
 * then the native YAML files, so the native one wins.
 *
 * @param projectRoot - Project root directory
 * @param results - Import results accumulator
 * @param normalize - Reference normalizer for cross-file link rewriting
 */
export async function importClineAgents(
  projectRoot: string,
  results: ImportResult[],
  normalize: Normalize,
): Promise<void> {
  const found = await importClineAgentsYaml(projectRoot, results, normalize);
  if (!found) {
    await importClineAgentsDirectory(projectRoot, results, normalize, false);
  }
  await importClineAgentsDirectory(projectRoot, results, normalize, true);
}
