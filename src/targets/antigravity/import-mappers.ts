import { toCommaSeparatedGlobs } from '../import/shared-import-helpers.js';
/**
 * Antigravity-specific entry mappers for the descriptor-driven import runner.
 *
 * Lives in its own file so the descriptor in `index.ts` can reference the
 * mappers without forming a circular import chain through `importer.ts`
 * (importer → index → importer would leave these bindings as `undefined`
 * during the descriptor literal's evaluation).
 */

import { AB_AGENTS, AB_COMMANDS, AB_RULES } from '../../core/canonical-paths.js';
import { basename, join } from 'node:path';
import { parseFrontmatter } from '../../utils/text/markdown.js';
import {
  serializeImportedAgentWithFallback,
  serializeImportedCommandWithFallback,
  serializeImportedRuleWithFallback,
} from '../import/import-metadata.js';
import type { ImportEntryMapper } from '../catalog/import-descriptor.js';
import { canonicalAgentFileName } from './agents-format.js';

function mapRule(projectRules: boolean): ImportEntryMapper {
  return async ({ relativePath, normalizeTo, destDir }) => {
    if (basename(relativePath) === '_root.md') return null;
    if (projectRules && basename(relativePath) === 'general.md') return null;
    const destPath = join(destDir, relativePath);
    const { frontmatter, body } = parseFrontmatter(normalizeTo(destPath));
    const rawGlobs = frontmatter.globs ?? frontmatter.glob;
    const globs = rawGlobs === undefined ? undefined : toCommaSeparatedGlobs(rawGlobs);
    const trigger = ['always_on', 'model_decision', 'manual', 'glob'].includes(
      String(frontmatter.trigger),
    )
      ? frontmatter.trigger
      : undefined;
    return {
      destPath,
      toPath: `${AB_RULES}/${relativePath}`,
      content: await serializeImportedRuleWithFallback(
        destPath,
        {
          root: false,
          description:
            typeof frontmatter.description === 'string' ? frontmatter.description : undefined,
          globs,
          trigger,
        },
        body,
      ),
    };
  };
}

export const nonRootRuleMapper = mapRule(true);
export const globalRuleMapper = mapRule(false);

/**
 * Flattens the global `<name>/agent.md` shape to a canonical `<name>.md` and
 * skips anything else nested in an agent directory. `serializeImportedAgentWithFallback`
 * keeps the canonical fields Antigravity's frontmatter cannot express, so the
 * lossy generate projection never erases them on re-import.
 */
export const agentMapper: ImportEntryMapper = async ({ relativePath, normalizeTo, destDir }) => {
  const fileName = canonicalAgentFileName(relativePath);
  if (fileName === null) return null;
  const destPath = join(destDir, fileName);
  const { frontmatter, body } = parseFrontmatter(normalizeTo(destPath));
  return {
    destPath,
    toPath: `${AB_AGENTS}/${fileName}`,
    content: await serializeImportedAgentWithFallback(destPath, frontmatter, body),
  };
};

/** Antigravity workflows carry only `description` — no `allowed-tools` field, unlike normal commands. */
export const workflowMapper: ImportEntryMapper = async ({ relativePath, normalizeTo, destDir }) => {
  const destPath = join(destDir, relativePath);
  const { frontmatter, body } = parseFrontmatter(normalizeTo(destPath));
  return {
    destPath,
    toPath: `${AB_COMMANDS}/${relativePath}`,
    content: await serializeImportedCommandWithFallback(
      destPath,
      {
        hasDescription: typeof frontmatter.description === 'string',
        description:
          typeof frontmatter.description === 'string' ? frontmatter.description : undefined,
        hasAllowedTools: false,
        allowedTools: [],
      },
      body,
    ),
  };
};
