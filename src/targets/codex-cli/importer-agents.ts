import { AB_AGENTS } from '../../core/canonical-paths.js';
import { basename, join } from 'node:path';
import type { ImportResult } from '../../core/types.js';
import {
  readFileSafe,
  readDirRecursiveNoSymlinks,
  writeFileAtomic,
  mkdirp,
} from '../../utils/filesystem/fs.js';
import { parseFrontmatter } from '../../utils/text/markdown.js';
import { serializeImportedAgentWithFallback, toStringArray } from '../import/import-metadata.js';
import { isRecord } from '../../utils/types/guards.js';
import { findWindowsPathIssues } from '../../utils/filesystem/windows-path-safety.js';
import { CODEX_TARGET, CODEX_AGENTS_DIR } from './constants.js';
import { parse as parseToml } from 'smol-toml';

/**
 * Codex can only switch the whole shell off, so the rest of the canonical list stays.
 * A file without `shell_tool` proves nothing: versions before it was generated never
 * wrote it, so only an explicit `true` takes the Bash deny away.
 */
function mergeDisallowedTools(shellTool: unknown, existing: Record<string, unknown>): string[] {
  const camel = toStringArray(existing.disallowedTools);
  const denied = camel.length > 0 ? camel : toStringArray(existing['disallowed-tools']);
  if (shellTool === false) return denied.includes('Bash') ? denied : ['Bash', ...denied];
  return shellTool === true ? denied.filter((tool) => tool !== 'Bash') : denied;
}

export async function importCodexAgentsFromToml(
  projectRoot: string,
  results: ImportResult[],
  normalize: (content: string, sourceFile: string, destinationFile: string) => string,
): Promise<void> {
  const agentsPath = join(projectRoot, CODEX_AGENTS_DIR);
  const agentsDestDir = join(projectRoot, AB_AGENTS);
  const agentFiles = await readDirRecursiveNoSymlinks(agentsPath);
  const tomlFiles = agentFiles.filter((f) => f.endsWith('.toml'));
  for (const srcPath of tomlFiles) {
    const content = await readFileSafe(srcPath);
    if (!content) continue;
    let parsed: unknown;
    try {
      parsed = parseToml(content);
    } catch {
      continue;
    }
    if (!isRecord(parsed)) continue;
    const candidate = typeof parsed.name === 'string' ? parsed.name.trim() : '';
    const name =
      candidate &&
      !candidate.startsWith('.') &&
      !/[\\/]/.test(candidate) &&
      findWindowsPathIssues(candidate).length === 0
        ? candidate
        : basename(srcPath, '.toml');
    const body =
      typeof parsed.developer_instructions === 'string' ? parsed.developer_instructions.trim() : '';
    const destPath = join(agentsDestDir, `${name}.md`);
    const current = await readFileSafe(destPath);
    const existing = current === null ? null : parseFrontmatter(current).frontmatter;
    // Generation writes the name when canonical has no description.
    const isDefaulted = existing !== null && !existing.description && parsed.description === name;
    const features = isRecord(parsed.features) ? parsed.features : {};
    const frontmatter: Record<string, unknown> = {
      name,
      ...(typeof parsed.description === 'string' && !isDefaulted
        ? { description: parsed.description }
        : {}),
      ...(typeof parsed.model === 'string' ? { model: parsed.model } : {}),
      disallowedTools: mergeDisallowedTools(features.shell_tool, existing ?? {}),
    };
    await mkdirp(agentsDestDir);
    const normalizedBody = normalize(body, srcPath, destPath);
    const outContent = await serializeImportedAgentWithFallback(
      destPath,
      frontmatter,
      normalizedBody,
    );
    await writeFileAtomic(destPath, outContent);
    results.push({
      fromTool: CODEX_TARGET,
      fromPath: srcPath,
      toPath: `${AB_AGENTS}/${name}.md`,
      feature: 'agents',
    });
  }
}
